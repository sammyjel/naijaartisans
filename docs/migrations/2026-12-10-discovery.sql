-- AI Job Discovery Centre, stage 1 (pilot). ADDITIVE ONLY: three new tables,
-- no existing table is altered. Discoveries are kept apart from JobRequest on
-- purpose: a public post is not permission to publish someone's job.
--
-- Rollback (nothing else depends on these):
--   DROP TABLE "DiscoveryOpportunity"; DROP TABLE "DiscoveryRun"; DROP TABLE "DiscoverySetting";

BEGIN;

CREATE TABLE IF NOT EXISTS "DiscoveryOpportunity" (
  "id"            TEXT PRIMARY KEY,
  "sourceUrl"     TEXT NOT NULL,
  "urlKey"        TEXT NOT NULL,
  "sourceSite"    TEXT NOT NULL,
  "searchTitle"   TEXT NOT NULL,
  "snippet"       TEXT NOT NULL,
  "contentHash"   TEXT NOT NULL,
  "query"         TEXT NOT NULL,
  "kind"          TEXT NOT NULL DEFAULT 'UNREVIEWED',
  "status"        TEXT NOT NULL DEFAULT 'NEW',
  "title"         TEXT,
  "description"   TEXT,
  "categoryId"    TEXT,
  "state"         TEXT,
  "city"          TEXT,
  "area"          TEXT,
  "postedAt"      TIMESTAMP(3),
  "postedAtText"  TEXT,
  "confidence"    DOUBLE PRECISION,
  "aiReason"      TEXT,
  "aiModel"       TEXT,
  "duplicateOfId" TEXT,
  "inviteToken"   TEXT,
  "invitedAt"     TIMESTAMP(3),
  "confirmedAt"   TIMESTAMP(3),
  "jobRequestId"  TEXT,
  "runId"         TEXT,
  "discoveredAt"  TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"     TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE UNIQUE INDEX IF NOT EXISTS "DiscoveryOpportunity_urlKey_key" ON "DiscoveryOpportunity"("urlKey");
CREATE UNIQUE INDEX IF NOT EXISTS "DiscoveryOpportunity_inviteToken_key" ON "DiscoveryOpportunity"("inviteToken");
CREATE INDEX IF NOT EXISTS "DiscoveryOpportunity_status_idx" ON "DiscoveryOpportunity"("status");
CREATE INDEX IF NOT EXISTS "DiscoveryOpportunity_kind_idx" ON "DiscoveryOpportunity"("kind");
CREATE INDEX IF NOT EXISTS "DiscoveryOpportunity_discoveredAt_idx" ON "DiscoveryOpportunity"("discoveredAt");
CREATE INDEX IF NOT EXISTS "DiscoveryOpportunity_contentHash_idx" ON "DiscoveryOpportunity"("contentHash");
CREATE INDEX IF NOT EXISTS "DiscoveryOpportunity_city_idx" ON "DiscoveryOpportunity"("city");
CREATE INDEX IF NOT EXISTS "DiscoveryOpportunity_categoryId_idx" ON "DiscoveryOpportunity"("categoryId");

CREATE TABLE IF NOT EXISTS "DiscoveryRun" (
  "id"             TEXT PRIMARY KEY,
  "trigger"        TEXT NOT NULL,
  "status"         TEXT NOT NULL DEFAULT 'RUNNING',
  "startedAt"      TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "finishedAt"     TIMESTAMP(3),
  "queries"        INTEGER NOT NULL DEFAULT 0,
  "searchCalls"    INTEGER NOT NULL DEFAULT 0,
  "results"        INTEGER NOT NULL DEFAULT 0,
  "newCount"       INTEGER NOT NULL DEFAULT 0,
  "duplicateCount" INTEGER NOT NULL DEFAULT 0,
  "rejectedCount"  INTEGER NOT NULL DEFAULT 0,
  "seenAgain"      INTEGER NOT NULL DEFAULT 0,
  "aiCalls"        INTEGER NOT NULL DEFAULT 0,
  "inputTokens"    INTEGER NOT NULL DEFAULT 0,
  "outputTokens"   INTEGER NOT NULL DEFAULT 0,
  "costUsd"        DOUBLE PRECISION NOT NULL DEFAULT 0,
  "log"            TEXT NOT NULL DEFAULT '',
  "error"          TEXT
);

CREATE INDEX IF NOT EXISTS "DiscoveryRun_startedAt_idx" ON "DiscoveryRun"("startedAt");

CREATE TABLE IF NOT EXISTS "DiscoverySetting" (
  "key"       TEXT PRIMARY KEY,
  "value"     TEXT NOT NULL,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

COMMIT;
