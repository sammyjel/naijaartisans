// AI Job Discovery Centre — owner actions (admin only).
//
//   POST { action: "pause" | "resume" }
//   POST { action: "run" }                                  run now (works while paused)
//   POST { action: "settings", queriesPerRun?, maxAgeDays?, monthlyBudgetUsd?, model? }
//   POST { action: "status", id, status: "NEW" | "REJECTED" | "EXPIRED" }
//   POST { action: "invite", id }                           → { link, message }

import { NextResponse } from "next/server";
import { isAdmin } from "@/lib/admin";
import { prisma } from "@/lib/prisma";
import { runDiscovery, setSetting, inviteOpportunity, setOpportunityStatus } from "@/lib/discovery";
import { inviteLink, inviteMessage, MODEL_PRICES, TRADES } from "@/lib/discovery-rules";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(request) {
  if (!isAdmin()) return NextResponse.json({ error: "Not authorized." }, { status: 401 });
  const body = await request.json().catch(() => ({}));

  try {
    switch (body.action) {
      case "pause":
      case "resume":
        await setSetting("paused", body.action === "pause" ? "true" : "false");
        return NextResponse.json({ ok: true });

      case "run": {
        const run = await runDiscovery({ trigger: "manual" });
        return NextResponse.json({ ok: true, run });
      }

      case "settings": {
        const n = (v, lo, hi) => Math.max(lo, Math.min(hi, Number(v)));
        if (body.queriesPerRun != null) await setSetting("queriesPerRun", n(body.queriesPerRun, 1, 60) || 25);
        if (body.maxAgeDays != null) await setSetting("maxAgeDays", n(body.maxAgeDays, 1, 90) || 14);
        if (body.monthlyBudgetUsd != null) await setSetting("monthlyBudgetUsd", n(body.monthlyBudgetUsd, 0, 500) || 0);
        if (body.model != null) {
          if (!MODEL_PRICES[body.model]) return NextResponse.json({ error: "Unknown model." }, { status: 400 });
          await setSetting("model", body.model);
        }
        return NextResponse.json({ ok: true });
      }

      case "status":
        await setOpportunityStatus(String(body.id), String(body.status));
        return NextResponse.json({ ok: true });

      case "invite": {
        const opp = await inviteOpportunity(String(body.id));
        if (!opp) return NextResponse.json({ error: "Not found." }, { status: 404 });
        const cat = opp.categoryId
          ? await prisma.category.findUnique({ where: { id: opp.categoryId }, select: { slug: true, name: true } })
          : null;
        const link = inviteLink({ token: opp.inviteToken, site: opp.sourceSite });
        return NextResponse.json({ ok: true, link, message: inviteMessage({ trade: TRADES.find((t) => t.slug === cat?.slug)?.words[0] || cat?.name, city: opp.city, link }) });
      }

      default:
        return NextResponse.json({ error: "Unknown action." }, { status: 400 });
    }
  } catch (err) {
    console.error("[discovery] admin action failed:", err);
    return NextResponse.json({ error: "That did not work. Try again." }, { status: 500 });
  }
}
