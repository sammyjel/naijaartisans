"use client";

// Per-opportunity buttons. "Invite" never contacts anyone: it shows a reply the
// owner copies and posts under the original post themselves.

import { useState } from "react";
import { useRouter } from "next/navigation";

export default function DiscoveryRowActions({ id, status }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [invite, setInvite] = useState(null);
  const [copied, setCopied] = useState(false);
  const [err, setErr] = useState("");

  async function call(body) {
    setBusy(true);
    setErr("");
    try {
      const res = await fetch("/api/admin/discovery", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, ...body }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErr(data.error || "Failed.");
        return null;
      }
      return data;
    } finally {
      setBusy(false);
    }
  }

  async function doInvite() {
    const data = await call({ action: "invite" });
    if (data) setInvite(data);
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(invite.message);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  async function setStatus(s) {
    if (await call({ action: "status", status: s })) router.refresh();
  }

  if (status === "CONFIRMED") return null;

  return (
    <div className="mt-2 flex flex-col items-end gap-1.5">
      {status !== "DUPLICATE" && status !== "PENDING" && (
        <button className="btn-primary text-sm" disabled={busy} onClick={doInvite}>
          {status === "INVITED" ? "Show invite again" : "Invite"}
        </button>
      )}
      {status === "NEW" || status === "INVITED" ? (
        <div className="flex gap-1.5">
          <button className="btn-ghost text-xs" disabled={busy} onClick={() => setStatus("REJECTED")}>Not a request</button>
          <button className="btn-ghost text-xs" disabled={busy} onClick={() => setStatus("EXPIRED")}>Expired</button>
        </div>
      ) : status === "REJECTED" || status === "EXPIRED" ? (
        <button className="btn-ghost text-xs" disabled={busy} onClick={() => setStatus("NEW")}>Restore as new</button>
      ) : null}
      {err && <p className="text-xs text-red-600">{err}</p>}
      {invite && (
        <div className="mt-1 w-72 rounded-lg border border-gray-200 bg-white p-3 text-left text-sm shadow">
          <p className="text-xs text-gray-500">Post this reply yourself, under the original post:</p>
          <p className="mt-1 whitespace-pre-line text-gray-800">{invite.message}</p>
          <div className="mt-2 flex gap-2">
            <button className="btn-primary text-xs" onClick={copy}>{copied ? "Copied ✓" : "Copy reply"}</button>
            <button className="btn-ghost text-xs" onClick={() => { setInvite(null); router.refresh(); }}>Close</button>
          </div>
        </div>
      )}
    </div>
  );
}
