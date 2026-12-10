"use client";

// Pause / resume, run now, and the few settings that matter for the pilot.

import { useState } from "react";
import { useRouter } from "next/navigation";

const MODEL_LABEL = {
  "claude-opus-5-5": "Claude Opus 5.5 (best judgement)",
  "claude-sonnet-5-5": "Claude Sonnet 5.5 (middle)",
  "claude-haiku-5-5": "Claude Haiku 5.5 (cheapest)",
};

export default function DiscoveryControls({ paused, settings, models, spent, totalPhrases, lastRun }) {
  const router = useRouter();
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState("");
  const [form, setForm] = useState(settings);

  async function act(action, extra = {}) {
    setBusy(action);
    setMsg("");
    try {
      const res = await fetch("/api/admin/discovery", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, ...extra }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) setMsg(data.error || "That did not work.");
      else if (action === "run") {
        const r = data.run || {};
        setMsg(
          r.status === "FAILED"
            ? `Run failed: ${r.error || "see the log below"}`
            : r.status === "SKIPPED"
            ? `Skipped: ${r.log}`
            : `Done: ${r.searchCalls} searches, ${r.results} results, ${r.newCount} new opportunities, ${r.rejectedCount} not requests.`
        );
      } else if (action === "settings") setMsg("Settings saved.");
      router.refresh();
    } catch {
      setMsg("Network error.");
    } finally {
      setBusy("");
    }
  }

  const days = Math.ceil(totalPhrases / Math.max(1, form.queriesPerRun));

  return (
    <section className="card mt-6 p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="font-semibold">
            Discovery is{" "}
            {paused ? <span className="text-amber-700">paused</span> : <span className="text-green-700">running daily</span>}
          </p>
          <p className="text-xs text-gray-500">
            {lastRun ? `Last run ${new Date(lastRun.startedAt).toLocaleString("en-GB")}: ${lastRun.status}` : "No runs yet."}
            {lastRun?.error ? ` (${lastRun.error})` : ""}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {paused ? (
            <button className="btn-primary" disabled={!!busy} onClick={() => act("resume")}>Resume</button>
          ) : (
            <button className="btn-outline" disabled={!!busy} onClick={() => act("pause")}>Pause</button>
          )}
          <button className="btn-outline" disabled={!!busy} onClick={() => act("run")}>
            {busy === "run" ? "Searching… (up to a minute)" : "Run now"}
          </button>
        </div>
      </div>

      <details className="mt-3">
        <summary className="cursor-pointer text-sm font-medium text-brand-700">Settings</summary>
        <div className="mt-3 grid gap-3 sm:grid-cols-4">
          <div>
            <label className="label">Searches per run</label>
            <input type="number" min="1" max="60" className="input" value={form.queriesPerRun}
              onChange={(e) => setForm({ ...form, queriesPerRun: Number(e.target.value) })} />
            <p className="mt-1 text-xs text-gray-500">{totalPhrases} phrases in total: a full cycle every ~{days} runs.</p>
          </div>
          <div>
            <label className="label">Expire after (days)</label>
            <input type="number" min="1" max="90" className="input" value={form.maxAgeDays}
              onChange={(e) => setForm({ ...form, maxAgeDays: Number(e.target.value) })} />
          </div>
          <div>
            <label className="label">Monthly budget ($)</label>
            <input type="number" min="0" max="500" step="1" className="input" value={form.monthlyBudgetUsd}
              onChange={(e) => setForm({ ...form, monthlyBudgetUsd: Number(e.target.value) })} />
            <p className="mt-1 text-xs text-gray-500">Spent this month: ${spent.toFixed(2)}. Runs stop at the limit.</p>
          </div>
          <div>
            <label className="label">AI model</label>
            <select className="input" value={form.model} onChange={(e) => setForm({ ...form, model: e.target.value })}>
              {models.map((m) => (
                <option key={m} value={m}>{MODEL_LABEL[m] || m}</option>
              ))}
            </select>
          </div>
        </div>
        <button className="btn-primary mt-3" disabled={!!busy} onClick={() => act("settings", form)}>Save settings</button>
      </details>

      {msg && <p className="mt-3 rounded bg-gray-50 px-3 py-2 text-sm text-gray-700">{msg}</p>}
    </section>
  );
}
