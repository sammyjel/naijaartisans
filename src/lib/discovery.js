// AI Job Discovery Centre — the engine (stage 1 pilot, 2026-12-10).
//
// One run: take the next slice of search phrases → Serper (Google results,
// Nigeria, past week) → drop blocked sites and pages already seen → store the
// rest as PENDING → Claude sorts them (request / advert / discussion /
// irrelevant, trade, city) → each lands NEW, REJECTED, EXPIRED or DUPLICATE.
//
// Nothing here publishes a job or contacts anyone. An opportunity only becomes
// a job when its poster posts it themselves through an invite link (see
// confirmOpportunity, called from /api/jobs).
//
// Safety rails the owner asked for: pause/resume, a monthly budget that stops
// runs, a log per run, retries on temporary errors, and a wall-clock limit so a
// run never overruns Vercel's function timeout — whatever is left PENDING is
// sorted first by the next run.

import Anthropic from "@anthropic-ai/sdk";
import { randomBytes } from "node:crypto";
import { prisma } from "./prisma";
import {
  TRADES,
  buildQueries,
  pickBatch,
  normalizeUrl,
  siteOf,
  isBlockedSite,
  isSearchRedirect,
  contentHash,
  parseResultDate,
  AI_SCHEMA,
  sanitizeAiItem,
  decideStatus,
  estimateCostUsd,
  SEARCH_COST_USD,
  MODEL_PRICES,
} from "./discovery-rules";

export const DEFAULTS = {
  paused: "true", // starts paused: nothing runs until the owner presses Resume
  queriesPerRun: "25",
  maxAgeDays: "14",
  monthlyBudgetUsd: "10",
  model: "claude-opus-5-5",
  cursor: "0",
};

const TIME_LIMIT_MS = 45000; // Vercel allows 60s; leave room to write the log
const AI_CHUNK = 15;
const SEARCH_CONCURRENCY = 5;
const AI_CONCURRENCY = 2;
// Models that take server-side refusal fallbacks (Haiku does not).
const FALLBACK_MODELS = new Set(["claude-opus-5-5", "claude-sonnet-5-5"]);

// ── settings ───────────────────────────────────────────────────────────────

export async function getSettings() {
  const rows = await prisma.discoverySetting.findMany();
  const s = { ...DEFAULTS };
  for (const r of rows) s[r.key] = r.value;
  return {
    paused: s.paused === "true",
    queriesPerRun: Math.max(1, Math.min(60, Number(s.queriesPerRun) || 25)),
    maxAgeDays: Math.max(1, Math.min(90, Number(s.maxAgeDays) || 14)),
    monthlyBudgetUsd: Math.max(0, Number(s.monthlyBudgetUsd) || 0),
    model: MODEL_PRICES[s.model] ? s.model : DEFAULTS.model,
    cursor: Number(s.cursor) || 0,
  };
}

export async function setSetting(key, value) {
  if (!(key in DEFAULTS)) throw new Error("Unknown setting " + key);
  await prisma.discoverySetting.upsert({
    where: { key },
    create: { key, value: String(value) },
    update: { value: String(value) },
  });
}

export async function monthSpendUsd(now = new Date()) {
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const agg = await prisma.discoveryRun.aggregate({ _sum: { costUsd: true }, where: { startedAt: { gte: start } } });
  return agg._sum.costUsd || 0;
}

// ── helpers ────────────────────────────────────────────────────────────────

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let i = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) {
      const k = i++;
      out[k] = await fn(items[k], k);
    }
  });
  await Promise.all(workers);
  return out;
}

/** Follows one Google redirect hop to the real page. Keeps the original on failure. */
async function resolveLink(url) {
  try {
    const res = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(5000) });
    const loc = res.headers.get("location");
    if (res.status >= 300 && res.status < 400 && loc && /^https?:\/\//i.test(loc)) return loc;
  } catch {
    /* keep the original */
  }
  return url;
}

/** Serper search with two retries on 429/5xx. Returns organic results. */
async function search(q, key) {
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    const res = await fetch("https://google.serper.dev/search", {
      method: "POST",
      headers: { "X-API-KEY": key, "Content-Type": "application/json" },
      body: JSON.stringify({ q, gl: "ng", hl: "en", num: 10, tbs: "qdr:w" }),
      signal: AbortSignal.timeout(12000),
    }).catch((e) => ({ ok: false, status: 0, error: e }));
    if (res.ok) {
      const data = await res.json().catch(() => ({}));
      return Array.isArray(data.organic) ? data.organic : [];
    }
    if (res.status === 401 || res.status === 403) throw new Error("Search API key rejected (" + res.status + ")");
    if (attempt < 3 && (res.status === 0 || res.status === 429 || res.status >= 500)) {
      await sleep(800 * attempt);
      continue;
    }
    throw new Error("Search failed (" + (res.status || "network") + ")");
  }
  return [];
}

const SYSTEM = `You sort web search results for NaijaArtisans, a Nigerian marketplace that connects people with local artisans.

For each result decide what it is, using ONLY its title and snippet:
- REQUEST: a person or business actively looking to hire an artisan for a job now ("I need a plumber in Lekki", "who knows a good electrician in Wuse").
- ADVERT: an artisan or company advertising their own services, a directory, a listing, a price list.
- DISCUSSION: talking about a repair or a problem without asking to hire anyone, news, tips, how-to articles.
- IRRELEVANT: anything else, including employment vacancies (salaried jobs) and non-Nigerian posts.

Rules:
- Never invent anything. If the text does not say the city, area or trade, return an empty string for it.
- city and area must be words that appear in the text.
- trade_slug must be one of the given slugs, or "" if none fits.
- title: a short job title in plain English (e.g. "Fix leaking kitchen sink"), or "" if not a REQUEST.
- description: one or two sentences restating only what the poster asked for, or "".
- confidence: 0 to 1, how sure you are of kind.
- reason: one short sentence explaining the kind.
Return one item per result, with the same index.`;

async function classify(chunk, model, slugs) {
  const client = new Anthropic({ timeout: 40000, maxRetries: 1 });
  const payload = {
    trade_slugs: slugs,
    results: chunk.map((o, i) => ({ index: i, site: o.sourceSite, title: o.searchTitle, snippet: o.snippet, date: o.postedAtText || "" })),
  };
  const params = {
    model,
    max_tokens: 8000,
    system: SYSTEM,
    messages: [{ role: "user", content: JSON.stringify(payload) }],
    output_config: { effort: "low", format: { type: "json_schema", schema: AI_SCHEMA } },
  };
  const res = FALLBACK_MODELS.has(model)
    ? await client.beta.messages.create({ ...params, betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" })
    : await client.messages.create(params);
  const usage = { input: res.usage?.input_tokens || 0, output: res.usage?.output_tokens || 0 };
  if (res.stop_reason === "refusal") return { items: [], usage, note: "AI declined this batch" };
  if (res.stop_reason === "max_tokens") return { items: [], usage, note: "AI answer was cut off" };
  const text = (res.content || []).filter((b) => b.type === "text").map((b) => b.text).join("");
  try {
    const parsed = JSON.parse(text);
    return { items: Array.isArray(parsed.items) ? parsed.items : [], usage };
  } catch {
    return { items: [], usage, note: "AI answer was not valid JSON" };
  }
}

// ── the run ────────────────────────────────────────────────────────────────

/**
 * @param {{ trigger: "schedule" | "manual" }} opts
 * Never throws: every outcome, including failure, is a DiscoveryRun row.
 */
export async function runDiscovery({ trigger }) {
  const started = Date.now();
  const lines = [];
  const log = (m) => lines.push(`${Math.round((Date.now() - started) / 1000)}s ${m}`);
  const settings = await getSettings();

  const skip = async (why) =>
    prisma.discoveryRun.create({ data: { trigger, status: "SKIPPED", finishedAt: new Date(), log: why, error: null } });

  if (trigger === "schedule" && settings.paused) return skip("Paused: no search made.");
  const spent = await monthSpendUsd();
  if (settings.monthlyBudgetUsd > 0 && spent >= settings.monthlyBudgetUsd)
    return skip(`Monthly budget reached ($${spent.toFixed(2)} of $${settings.monthlyBudgetUsd}).`);
  const busy = await prisma.discoveryRun.findFirst({
    where: { status: "RUNNING", startedAt: { gte: new Date(Date.now() - 3 * 60000) } },
  });
  if (busy) return skip("Another run is still in progress.");

  const serperKey = (process.env.SERPER_API_KEY || "").trim();
  const missing = [!serperKey && "SERPER_API_KEY", !process.env.ANTHROPIC_API_KEY && "ANTHROPIC_API_KEY"].filter(Boolean);
  if (missing.length)
    return prisma.discoveryRun.create({
      data: { trigger, status: "FAILED", finishedAt: new Date(), error: `Missing on Vercel: ${missing.join(", ")}` },
    });

  const run = await prisma.discoveryRun.create({ data: { trigger } });
  const stat = { queries: 0, searchCalls: 0, results: 0, newCount: 0, duplicateCount: 0, rejectedCount: 0, seenAgain: 0, aiCalls: 0, inputTokens: 0, outputTokens: 0 };
  let error = null;
  const timeLeft = () => TIME_LIMIT_MS - (Date.now() - started);

  try {
    // 1. Search the next slice of phrases.
    const all = buildQueries();
    const { batch, next } = pickBatch(all, settings.cursor, settings.queriesPerRun);
    const found = [];
    await mapLimit(batch, SEARCH_CONCURRENCY, async (qq) => {
      if (timeLeft() < 20000) return;
      try {
        const rows = await search(qq.q, serperKey);
        stat.searchCalls += 1;
        for (const r of rows) found.push({ ...r, _q: qq.q });
      } catch (e) {
        log(`search "${qq.q}": ${e.message}`);
        if (/key rejected/.test(e.message)) throw e;
      }
    });
    stat.queries = batch.length;
    stat.results = found.length;
    await setSetting("cursor", next);
    log(`searched ${stat.searchCalls}/${batch.length} phrases, ${found.length} results`);

    // 2. Most Google results arrive as opaque google.com/goto redirects (seen on
    //    the first live run, 2026-12-10): resolve them to the real page, or the
    //    site reads "google.com" and the same post is never recognised twice.
    await mapLimit(found, 8, async (r) => {
      if (isSearchRedirect(r.link) && timeLeft() > 25000) r.link = await resolveLink(r.link);
    });

    // 3. Drop blocked sites, pages already stored, and repeats within this run.
    const fresh = new Map();
    for (const r of found) {
      const key = normalizeUrl(r.link);
      const site = siteOf(r.link);
      if (!key || isBlockedSite(site) || !String(r.snippet || "").trim()) continue;
      if (!fresh.has(key)) fresh.set(key, { r, key, site });
    }
    const known = new Set(
      (await prisma.discoveryOpportunity.findMany({ where: { urlKey: { in: [...fresh.keys()] } }, select: { urlKey: true } })).map((o) => o.urlKey)
    );
    stat.seenAgain = [...fresh.keys()].filter((k) => known.has(k)).length;

    // 4. Store new pages: same text as something already stored → DUPLICATE.
    for (const { r, key, site } of fresh.values()) {
      if (known.has(key)) continue;
      // The post text only: the same post copied elsewhere usually has a different page title.
      const hash = contentHash(r.snippet);
      const twin = await prisma.discoveryOpportunity.findFirst({ where: { contentHash: hash }, select: { id: true } });
      const postedAt = parseResultDate(r.date);
      await prisma.discoveryOpportunity.create({
        data: {
          sourceUrl: String(r.link).slice(0, 1000),
          urlKey: key,
          sourceSite: site,
          searchTitle: String(r.title || "").slice(0, 300),
          snippet: String(r.snippet || "").slice(0, 1000),
          contentHash: hash,
          query: r._q,
          status: twin ? "DUPLICATE" : "PENDING",
          duplicateOfId: twin?.id || null,
          postedAt,
          postedAtText: r.date ? String(r.date).slice(0, 60) : null,
          runId: run.id,
        },
      });
      if (twin) stat.duplicateCount += 1;
    }

    // 5. Rows stored before redirects were resolved: fix them before sorting.
    const legacy = await prisma.discoveryOpportunity.findMany({
      where: { status: "PENDING", sourceSite: { startsWith: "google." } },
      select: { id: true, sourceUrl: true },
      take: 200,
    });
    await mapLimit(legacy, 8, async (o) => {
      if (!isSearchRedirect(o.sourceUrl) || timeLeft() < 25000) return;
      const real = await resolveLink(o.sourceUrl);
      if (real === o.sourceUrl) return;
      const key = normalizeUrl(real);
      const site = siteOf(real);
      const taken = key && (await prisma.discoveryOpportunity.findUnique({ where: { urlKey: key }, select: { id: true } }));
      await prisma.discoveryOpportunity.update({
        where: { id: o.id },
        data: taken
          ? { sourceUrl: real.slice(0, 1000), sourceSite: site, status: "DUPLICATE", duplicateOfId: taken.id }
          : isBlockedSite(site)
          ? { sourceUrl: real.slice(0, 1000), urlKey: key, sourceSite: site, status: "REJECTED", kind: "IRRELEVANT", aiReason: "Directory, job board or video site." }
          : { sourceUrl: real.slice(0, 1000), urlKey: key, sourceSite: site },
      });
    });

    // 6. Sort everything PENDING (this run's and any left over), oldest first.
    const slugs = [...new Set(TRADES.map((t) => t.slug))];
    const cats = await prisma.category.findMany({ where: { slug: { in: slugs } }, select: { id: true, slug: true } });
    const catBySlug = Object.fromEntries(cats.map((c) => [c.slug, c.id]));
    const pending = await prisma.discoveryOpportunity.findMany({ where: { status: "PENDING" }, orderBy: { discoveredAt: "asc" }, take: 120 });
    const chunks = [];
    for (let i = 0; i < pending.length; i += AI_CHUNK) chunks.push(pending.slice(i, i + AI_CHUNK));

    let aiKeyRejected = false;
    await mapLimit(chunks, AI_CONCURRENCY, async (chunk) => {
      if (timeLeft() < 12000 || aiKeyRejected) return;
      try {
        const { items, usage, note } = await classify(chunk, settings.model, slugs);
        stat.aiCalls += 1;
        stat.inputTokens += usage.input;
        stat.outputTokens += usage.output;
        if (note) log(note);
        for (const item of items) {
          const opp = chunk[item?.index];
          if (!opp) continue;
          const s = sanitizeAiItem(item, { title: opp.searchTitle, snippet: opp.snippet }, slugs);
          const status = decideStatus({ kind: s.kind, duplicate: false, postedAt: opp.postedAt, maxAgeDays: settings.maxAgeDays });
          await prisma.discoveryOpportunity.update({
            where: { id: opp.id },
            data: {
              kind: s.kind,
              status,
              confidence: s.confidence,
              title: s.title,
              description: s.description,
              categoryId: s.slug ? catBySlug[s.slug] || null : null,
              city: s.city,
              area: s.area,
              state: s.state,
              aiReason: s.reason,
              aiModel: settings.model,
            },
          });
          if (status === "NEW") stat.newCount += 1;
          else if (status === "REJECTED") stat.rejectedCount += 1;
        }
      } catch (e) {
        // A bad key fails every batch the same way: say so once, plainly.
        if (e?.status === 401 || e?.status === 403) {
          if (!aiKeyRejected) log(`AI key rejected (${e.status}): check ANTHROPIC_API_KEY on Vercel, then redeploy.`);
          aiKeyRejected = true;
          return;
        }
        log(`AI batch failed: ${e?.status || ""} ${String(e?.message || e).slice(0, 160)}`);
      }
    });
    if (aiKeyRejected) error = "Anthropic rejected the API key (invalid x-api-key). Fix ANTHROPIC_API_KEY on Vercel and redeploy.";
    const left = await prisma.discoveryOpportunity.count({ where: { status: "PENDING" } });
    if (left) log(`${left} result(s) left to sort next run`);
  } catch (e) {
    error = String(e?.message || e).slice(0, 500);
    log(`stopped: ${error}`);
  }

  const costUsd = estimateCostUsd(settings.model, stat.inputTokens, stat.outputTokens) + stat.searchCalls * SEARCH_COST_USD;
  const leftover = await prisma.discoveryOpportunity.count({ where: { status: "PENDING" } }).catch(() => 0);
  return prisma.discoveryRun.update({
    where: { id: run.id },
    data: {
      ...stat,
      costUsd,
      status: error ? "FAILED" : leftover ? "PARTIAL" : "OK",
      finishedAt: new Date(),
      log: lines.join("\n").slice(0, 8000),
      error,
    },
  });
}

// ── the owner's actions ────────────────────────────────────────────────────

/** Makes (or reuses) the invite token; the opportunity awaits the poster. */
export async function inviteOpportunity(id) {
  const opp = await prisma.discoveryOpportunity.findUnique({ where: { id } });
  if (!opp) return null;
  const token = opp.inviteToken || randomBytes(12).toString("base64url");
  return prisma.discoveryOpportunity.update({
    where: { id },
    data: { inviteToken: token, invitedAt: opp.invitedAt || new Date(), status: opp.status === "CONFIRMED" ? "CONFIRMED" : "INVITED" },
  });
}

const OWNER_STATUSES = new Set(["NEW", "REJECTED", "EXPIRED"]);

export async function setOpportunityStatus(id, status) {
  if (!OWNER_STATUSES.has(status)) throw new Error("Bad status");
  return prisma.discoveryOpportunity.update({ where: { id }, data: { status } });
}

/**
 * Called by /api/jobs after a job is saved. The poster posting it themselves
 * through the invite link is the permission to publish. Never throws.
 */
export async function confirmOpportunity(token, jobRequestId) {
  const t = String(token || "").trim();
  if (!t || t.length > 64) return;
  try {
    await prisma.discoveryOpportunity.updateMany({
      where: { inviteToken: t, status: { not: "CONFIRMED" } },
      data: { status: "CONFIRMED", confirmedAt: new Date(), jobRequestId },
    });
  } catch (e) {
    console.error("[discovery] confirm failed", e);
  }
}
