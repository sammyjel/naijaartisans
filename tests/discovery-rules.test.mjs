// AI Job Discovery Centre rules: duplicates, dates, never-invent, statuses, costs.

import test from "node:test";
import assert from "node:assert/strict";
import {
  buildQueries,
  pickBatch,
  normalizeUrl,
  siteOf,
  isBlockedSite,
  contentHash,
  parseResultDate,
  sanitizeAiItem,
  decideStatus,
  estimateCostUsd,
  inviteLink,
  inviteMessage,
  TRADES,
  AI_SCHEMA,
} from "../src/lib/discovery-rules.js";

const NOW = new Date("2026-12-10T12:00:00Z");
const SLUGS = [...new Set(TRADES.map((t) => t.slug))];

test("queries cover every city and trade, in a stable order", () => {
  const q = buildQueries();
  assert.ok(q.length > 100);
  assert.equal(q[0].city, "Lagos");
  assert.ok(q.some((x) => x.q === '"need a plumber" Lagos'));
  assert.ok(q.some((x) => x.city === "Kano" && x.slug === "electrical"));
  assert.deepEqual(buildQueries(), q);
});

test("rotation wraps around and never repeats inside one batch", () => {
  const all = [1, 2, 3, 4, 5];
  assert.deepEqual(pickBatch(all, 0, 2), { batch: [1, 2], next: 2 });
  assert.deepEqual(pickBatch(all, 4, 3), { batch: [5, 1, 2], next: 2 });
  assert.deepEqual(pickBatch(all, 99, 9).batch.length, 5);
  assert.deepEqual(pickBatch([], 0, 5), { batch: [], next: 0 });
});

test("the same page linked differently is recognised as one", () => {
  const a = normalizeUrl("https://www.nairaland.com/123/need-plumber?utm_source=x&fbclid=abc#top");
  const b = normalizeUrl("https://nairaland.com/123/need-plumber/");
  assert.equal(a, b);
  assert.equal(normalizeUrl("https://twitter.com/ada/status/1"), normalizeUrl("https://x.com/ada/status/1"));
  assert.equal(normalizeUrl("not a url"), null);
  assert.equal(normalizeUrl("ftp://x.com/a"), null);
});

test("directories, job boards and our own site are blocked", () => {
  assert.equal(isBlockedSite(siteOf("https://jiji.ng/lagos/plumbers")), true);
  assert.equal(isBlockedSite("ng.jobberman.com"), true);
  assert.equal(isBlockedSite(siteOf("https://naijaartisans.com/jobs/1")), true);
  assert.equal(isBlockedSite(siteOf("https://www.nairaland.com/1")), false);
  assert.equal(isBlockedSite(siteOf("https://x.com/a/status/1")), false);
});

test("the same post on two pages gets the same hash; different posts don't", () => {
  assert.equal(contentHash("I need a PLUMBER in Lekki!!"), contentHash("i need a plumber in lekki"));
  assert.notEqual(contentHash("I need a plumber in Lekki"), contentHash("I need a plumber in Yaba"));
});

test("dates are read only when the search result shows one", () => {
  assert.equal(parseResultDate("3 days ago", NOW).toISOString(), "2026-12-07T12:00:00.000Z");
  assert.equal(parseResultDate("an hour ago", NOW).toISOString(), "2026-12-10T11:00:00.000Z");
  assert.equal(parseResultDate("Nov 28, 2026", NOW).getUTCDate(), 28);
  assert.equal(parseResultDate("", NOW), null);
  assert.equal(parseResultDate(undefined, NOW), null);
  assert.equal(parseResultDate("whenever", NOW), null);
  assert.equal(parseResultDate("Jan 5, 2031", NOW), null); // future = nonsense
});

test("never invent: a city or area the text doesn't mention is dropped", () => {
  const src = { title: "Need urgent plumber", snippet: "Please who knows a good plumber around Lekki phase 1? Pipe burst" };
  const s = sanitizeAiItem(
    { kind: "REQUEST", confidence: 0.9, title: "Fix burst pipe", description: "Burst pipe", trade_slug: "plumbing", city: "Lagos", area: "Lekki phase 1", reason: "Asking for a plumber" },
    src,
    SLUGS
  );
  assert.equal(s.city, null); // "Lagos" is not in the text
  assert.equal(s.state, null);
  assert.equal(s.area, "Lekki phase 1");
  assert.equal(s.slug, "plumbing");
});

test("a city the text names keeps its state; junk values are cleaned", () => {
  const s = sanitizeAiItem(
    { kind: "WHATEVER", confidence: 7, title: "x".repeat(500), trade_slug: "rocket-science", city: "Abuja", area: "", reason: "" },
    { title: "Electrician needed in Abuja", snippet: "Looking for an electrician in Abuja today" },
    SLUGS
  );
  assert.equal(s.kind, "IRRELEVANT");
  assert.equal(s.confidence, 1);
  assert.equal(s.city, "Abuja");
  assert.equal(s.state, "FCT");
  assert.equal(s.slug, null);
  assert.equal(s.title.length, 120);
  assert.equal(s.area, null);
});

test("city matching is by whole word, not inside other words", () => {
  const s = sanitizeAiItem({ kind: "REQUEST", city: "Kano" }, { title: "", snippet: "Need a mechanic at Kanobi street" }, SLUGS);
  assert.equal(s.city, null);
});

test("status: only real, recent, non-duplicate requests are NEW", () => {
  assert.equal(decideStatus({ kind: "REQUEST", now: NOW }), "NEW");
  assert.equal(decideStatus({ kind: "ADVERT", now: NOW }), "REJECTED");
  assert.equal(decideStatus({ kind: "DISCUSSION", now: NOW }), "REJECTED");
  assert.equal(decideStatus({ kind: "REQUEST", duplicate: true, now: NOW }), "DUPLICATE");
  assert.equal(decideStatus({ kind: "REQUEST", postedAt: "2026-11-01", now: NOW, maxAgeDays: 14 }), "EXPIRED");
  assert.equal(decideStatus({ kind: "REQUEST", postedAt: "2026-12-05", now: NOW, maxAgeDays: 14 }), "NEW");
  assert.equal(decideStatus({ kind: "REQUEST", postedAt: null, now: NOW }), "NEW"); // unknown date is not expired
});

test("cost estimate uses list prices", () => {
  assert.equal(estimateCostUsd("claude-opus-5-5", 1e6, 1e6), 24);
  assert.equal(estimateCostUsd("claude-haiku-5-5", 1e6, 0), 0.1);
  assert.equal(estimateCostUsd("unknown-model", 1e6, 0), 4); // priced as Opus, never as free
});

test("invite link is tagged for tracking and the message warns about money", () => {
  const link = inviteLink({ token: "abc_123", site: "nairaland.com" });
  assert.match(link, /^https:\/\/naijaartisans\.com\/post-job\?opp=abc_123&utm_source=nairaland\.com&utm_medium=reply&utm_campaign=discovery$/);
  const msg = inviteMessage({ trade: "plumber", city: "Lagos", link });
  assert.match(msg, /a plumber in Lagos/);
  assert.match(msg, /never asks you for money/);
  assert.match(inviteMessage({ link }), /looking for an artisan\./);
});

test("AI schema is closed (structured outputs need additionalProperties: false)", () => {
  assert.equal(AI_SCHEMA.additionalProperties, false);
  assert.equal(AI_SCHEMA.properties.items.items.additionalProperties, false);
  const req = AI_SCHEMA.properties.items.items.required;
  for (const k of Object.keys(AI_SCHEMA.properties.items.items.properties)) assert.ok(req.includes(k), k);
});

test("Google redirect links are recognised so they can be resolved", async () => {
  const { isSearchRedirect } = await import("../src/lib/discovery-rules.js");
  assert.equal(isSearchRedirect("https://www.google.com/goto?url=CAESgwEB"), true);
  assert.equal(isSearchRedirect("https://www.google.com.ng/url?q=https://x.com"), true);
  assert.equal(isSearchRedirect("https://www.google.com/maps/place/x"), false);
  assert.equal(isSearchRedirect("https://www.facebook.com/groups/1/posts/2"), false);
  assert.equal(isSearchRedirect("nonsense"), false);
});
