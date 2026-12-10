// AI Job Discovery Centre — the rules, with no database and no network.
//
// Everything here is pure so it can be unit-tested (tests/discovery-rules.test.mjs)
// and so the guarantees the owner asked for live in one checked place:
//
//   - never invent details     → sanitizeAiItem keeps a city/area only if the
//                                text actually mentions it, and a date only if
//                                the search result showed one
//   - duplicates               → urlKey (same page) and contentHash (same post,
//                                different page)
//   - adverts / discussions    → the AI's `kind`; anything but REQUEST is
//                                REJECTED, never shown as an opportunity
//   - expired                  → older than maxAgeDays by a date we can see
//
// Pilot scope (approved 2026-12-10): gig requests only, no employment vacancies.

// ── What we search for ─────────────────────────────────────────────────────

/** Trades to search, each mapped to an existing Category slug. */
export const TRADES = [
  { slug: "plumbing", words: ["plumber"] },
  { slug: "electrical", words: ["electrician"] },
  { slug: "carpentry", words: ["carpenter"] },
  { slug: "painting", words: ["painter"] },
  { slug: "ac-refrigeration", words: ["AC repair technician", "AC technician"] },
  { slug: "welding", words: ["welder"] },
  { slug: "auto-mechanic", words: ["mechanic"] },
  { slug: "tiling", words: ["tiler"] },
  { slug: "cleaning", words: ["cleaner", "cleaning service"] },
  { slug: "masonry", words: ["bricklayer", "mason"] },
  { slug: "pop-ceiling", words: ["POP installer", "POP ceiling"] },
  { slug: "carpentry", words: ["furniture maker"] },
  { slug: "solar-inverter", words: ["solar installer", "inverter technician"] },
  { slug: "generator-repair", words: ["generator repairer"] },
  { slug: "tailoring", words: ["tailor"] },
];

/** Cities to search, busiest first (where artisans already are, Dec 2026). */
export const DISCOVERY_CITIES = [
  "Lagos", "Abuja", "Port Harcourt", "Ibadan", "Benin City", "Enugu", "Kano",
  "Abeokuta", "Uyo", "Asaba", "Owerri", "Kaduna",
];

/** City → state, for the cities above. Deriving the state from a city the
 *  text names is not inventing it; guessing a city is. */
export const CITY_STATE = {
  lagos: "Lagos", abuja: "FCT", "port harcourt": "Rivers", ibadan: "Oyo",
  "benin city": "Edo", benin: "Edo", enugu: "Enugu", kano: "Kano",
  abeokuta: "Ogun", uyo: "Akwa Ibom", asaba: "Delta", owerri: "Imo",
  kaduna: "Kaduna", warri: "Delta", jos: "Plateau", ilorin: "Kwara",
  onitsha: "Anambra", akure: "Ondo", osogbo: "Osun", calabar: "Cross River",
};

const TEMPLATES = [
  (w, c) => `"need a ${w}" ${c}`,
  (w, c) => `"looking for a ${w}" ${c}`,
];

/** Every search phrase, in a fixed order so the rotation cursor is stable. */
export function buildQueries(trades = TRADES, cities = DISCOVERY_CITIES) {
  const out = [];
  for (const c of cities) {
    for (const t of trades) {
      for (const w of t.words) {
        for (const tpl of TEMPLATES) out.push({ q: tpl(w, c), slug: t.slug, city: c });
      }
    }
  }
  return out;
}

/** The next `n` queries from `cursor`, wrapping around. */
export function pickBatch(all, cursor, n) {
  if (!all.length || n <= 0) return { batch: [], next: 0 };
  const start = ((Number(cursor) || 0) % all.length + all.length) % all.length;
  const batch = [];
  for (let i = 0; i < Math.min(n, all.length); i += 1) batch.push(all[(start + i) % all.length]);
  return { batch, next: (start + batch.length) % all.length };
}

// ── Cheap filters before any AI is spent ───────────────────────────────────

/** Sites that list businesses, sell things or advertise employment: never a
 *  person asking for a gig. Matched on the registrable host. */
export const BLOCKED_SITES = [
  "naijaartisans.com", "jiji.ng", "jiji.com", "olx.com.ng", "vconnect.com",
  "finelib.com", "businesslist.com.ng", "ngcareers.com", "jobberman.com",
  "myjobmag.com", "hotnigerianjobs.com", "indeed.com", "linkedin.com",
  "glassdoor.com", "youtube.com", "pinterest.com", "amazon.com", "yelp.com",
  "servicemarket.com", "upwork.com", "fiverr.com", "wikipedia.org",
  "jiji.com.gh", "jiji.co.ke", "justdial.com", "yelp.ca", "yelp.co.uk", "apps.apple.com",
  "play.google.com", "checkatrade.com", "bark.com", "nextdoor.com",
];

const TRACKING_PARAMS = /^(utm_.*|fbclid|gclid|igshid|ref|ref_src|s|t|si)$/i;

/** Canonical form of a URL, so the same page is recognised however it is linked. */
export function normalizeUrl(raw) {
  let u;
  try {
    u = new URL(String(raw).trim());
  } catch {
    return null;
  }
  if (!/^https?:$/.test(u.protocol)) return null;
  const host = u.hostname.toLowerCase().replace(/^(www|m|mobile)\./, "");
  const params = [...u.searchParams.entries()]
    .filter(([k]) => !TRACKING_PARAMS.test(k))
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const qs = params.length ? "?" + params.map(([k, v]) => `${k}=${v}`).join("&") : "";
  const path = u.pathname.replace(/\/+$/, "") || "/";
  // twitter.com and x.com are the same posts.
  const h = host === "twitter.com" ? "x.com" : host;
  return `${h}${path}${qs}`.toLowerCase();
}

/** A Google redirect (google.com/goto?url=…, /url?q=…) hiding the real page. */
export function isSearchRedirect(raw) {
  try {
    const u = new URL(String(raw));
    return /(^|\.)google\.[a-z.]+$/i.test(u.hostname) && /^\/(goto|url)$/i.test(u.pathname);
  } catch {
    return false;
  }
}

export function siteOf(raw) {
  try {
    return new URL(String(raw)).hostname.toLowerCase().replace(/^(www|m|mobile)\./, "");
  } catch {
    return "";
  }
}

export function isBlockedSite(site) {
  const s = String(site || "").toLowerCase();
  return BLOCKED_SITES.some((b) => s === b || s.endsWith("." + b));
}

/** FNV-1a over the normalised text: same words in the same order → same hash. */
export function contentHash(text) {
  const norm = String(text || "")
    .toLowerCase()
    .replace(/\.\.\.|…/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .slice(0, 400);
  let h = 0x811c9dc5;
  for (let i = 0; i < norm.length; i += 1) {
    h ^= norm.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

// ── Dates ──────────────────────────────────────────────────────────────────

const UNIT_MS = { minute: 6e4, hour: 36e5, day: 864e5, week: 6048e5, month: 2592e6, year: 31536e6 };

/**
 * Reads the date a search engine showed next to a result: "3 days ago",
 * "Nov 28, 2026", "28 Nov 2026". Returns null when there is nothing to read —
 * an unknown date stays unknown.
 */
export function parseResultDate(text, now = new Date()) {
  const t = String(text || "").trim().toLowerCase();
  if (!t) return null;
  const rel = t.match(/^(\d+|an?|one)\s+(minute|hour|day|week|month|year)s?\s+ago$/);
  if (rel) {
    const n = /^\d+$/.test(rel[1]) ? Number(rel[1]) : 1;
    return new Date(now.getTime() - n * UNIT_MS[rel[2]]);
  }
  if (t === "yesterday") return new Date(now.getTime() - UNIT_MS.day);
  if (t === "today") return new Date(now.getTime());
  const abs = Date.parse(text);
  if (!Number.isNaN(abs)) {
    // A bare date ("Nov 28, 2026") parses as local midnight, which can fall on
    // the previous day in UTC; pin it to midday UTC of the date as written.
    const local = new Date(abs);
    const d = /\d{1,2}:\d{2}/.test(text) ? local : new Date(Date.UTC(local.getFullYear(), local.getMonth(), local.getDate(), 12));
    // Reject nonsense (future, or before the web): treat as unknown.
    if (d.getTime() > now.getTime() + UNIT_MS.day || d.getFullYear() < 2000) return null;
    return d;
  }
  return null;
}

// ── What the AI returns, and what we believe of it ─────────────────────────

export const KINDS = ["REQUEST", "ADVERT", "DISCUSSION", "IRRELEVANT"];

/** JSON schema for the AI's answer (structured outputs: every object closed). */
export const AI_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["items"],
  properties: {
    items: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["index", "kind", "confidence", "title", "description", "trade_slug", "city", "area", "reason"],
        properties: {
          index: { type: "integer" },
          kind: { type: "string", enum: KINDS },
          confidence: { type: "number" },
          title: { type: "string" },
          description: { type: "string" },
          trade_slug: { type: "string" },
          city: { type: "string" },
          area: { type: "string" },
          reason: { type: "string" },
        },
      },
    },
  },
};

const clip = (v, n) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, n);

/** True when `needle` appears in `hay` as words (case-insensitive). */
function mentions(hay, needle) {
  const n = String(needle || "").trim().toLowerCase();
  if (n.length < 2) return false;
  const esc = n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(^|[^a-z])${esc}([^a-z]|$)`, "i").test(String(hay || ""));
}

/**
 * Turns one AI item into what we store, dropping anything the source text does
 * not support. `source` is { title, snippet }; `slugs` the valid trade slugs.
 */
export function sanitizeAiItem(item, source, slugs) {
  const text = `${source?.title || ""}\n${source?.snippet || ""}`;
  const kind = KINDS.includes(item?.kind) ? item.kind : "IRRELEVANT";
  const confidence = Math.max(0, Math.min(1, Number(item?.confidence) || 0));
  const city = mentions(text, item?.city) ? clip(item.city, 60) : null;
  const area = mentions(text, item?.area) ? clip(item.area, 80) : null;
  const state = city ? CITY_STATE[city.toLowerCase()] || null : null;
  const slug = slugs.includes(item?.trade_slug) ? item.trade_slug : null;
  return {
    kind,
    confidence,
    title: clip(item?.title, 120) || null,
    description: clip(item?.description, 600) || null,
    slug,
    city,
    area,
    state,
    reason: clip(item?.reason, 300) || null,
  };
}

/** Where an opportunity lands once we know what it is. */
export function decideStatus({ kind, duplicate, postedAt, now = new Date(), maxAgeDays = 14 }) {
  if (duplicate) return "DUPLICATE";
  if (kind !== "REQUEST") return "REJECTED";
  if (postedAt && now.getTime() - new Date(postedAt).getTime() > maxAgeDays * UNIT_MS.day) return "EXPIRED";
  return "NEW";
}

// ── Costs ──────────────────────────────────────────────────────────────────

/** USD per million tokens [input, output] (Anthropic list prices, Dec 2026). */
export const MODEL_PRICES = {
  "claude-opus-5-5": [4, 20],
  "claude-sonnet-5-5": [2, 10],
  "claude-haiku-5-5": [0.1, 0.5],
};

export function estimateCostUsd(model, inputTokens, outputTokens) {
  const [i, o] = MODEL_PRICES[model] || MODEL_PRICES["claude-opus-5-5"];
  return ((Number(inputTokens) || 0) * i + (Number(outputTokens) || 0) * o) / 1e6;
}

/** Serper's entry pack: $50 per 50,000 searches. */
export const SEARCH_COST_USD = 0.001;

// ── Inviting the poster ────────────────────────────────────────────────────

/** The reply the owner posts under the original request. Never sent automatically. */
export function inviteMessage({ trade, city, link }) {
  const what = trade ? `a ${trade.toLowerCase()}` : "an artisan";
  const where = city ? ` in ${city}` : "";
  return (
    `Hi! Saw you're looking for ${what}${where}. On NaijaArtisans you can post the job free and get quotes from ` +
    `local artisans, see their reviews and work photos, and choose who to hire: ${link}\n` +
    `NaijaArtisans never asks you for money.`
  );
}

export function inviteLink({ token, site, base = "https://naijaartisans.com" }) {
  const src = String(site || "web").replace(/[^a-z0-9.-]/gi, "").slice(0, 40) || "web";
  return `${base}/post-job?opp=${encodeURIComponent(token)}&utm_source=${src}&utm_medium=reply&utm_campaign=discovery`;
}
