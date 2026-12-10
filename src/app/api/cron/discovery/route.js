// AI Job Discovery Centre — scheduled run (vercel.json, daily).
// Vercel sends "Authorization: Bearer $CRON_SECRET"; without CRON_SECRET the
// route refuses (fails closed). While discovery is paused the run is logged as
// SKIPPED and no search is made.

import { NextResponse } from "next/server";
import { runDiscovery } from "@/lib/discovery";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

function cronAuthorized(request) {
  const expected = (process.env.CRON_SECRET || "").trim();
  if (!expected) return false;
  const presented = (request.headers.get("authorization") || "").replace(/^Bearer\s+/i, "").trim();
  if (presented.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i += 1) diff |= expected.charCodeAt(i) ^ presented.charCodeAt(i);
  return diff === 0;
}

export async function GET(request) {
  if (!cronAuthorized(request)) return NextResponse.json({ error: "Not authorized." }, { status: 401 });
  try {
    const run = await runDiscovery({ trigger: "schedule" });
    const { log, ...summary } = run;
    console.log("[discovery] cron", summary);
    return NextResponse.json(summary);
  } catch (err) {
    console.error("[discovery] cron failed:", err);
    return NextResponse.json({ error: "Discovery run failed." }, { status: 500 });
  }
}
