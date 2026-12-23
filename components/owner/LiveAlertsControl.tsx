"use client";

import { useEffect, useState } from "react";
import type { AlertSend } from "@/lib/live/alert-sender";

type Overview = { enabled: boolean; emails: number; phones: number; emailReady: boolean; textReady: boolean; last: AlertSend | null };

function lastLine(last: AlertSend | null) {
  if (!last) return "";
  const when = new Date(last.started * 1000).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  if (last.status === "sending") return ` Last alert: started ${when}.`;
  return ` Last alert (${when}): ${last.emails} emails${last.texts ? `, ${last.texts} texts` : ""}.${last.detail ? ` ${last.detail}` : ""}`;
}

/* Whether going live tells the people who signed up on Join Live. Off is for tests. */
export default function LiveAlertsControl() {
  const [overview, setOverview] = useState<Overview | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    void fetch("/api/owner/live/alerts", { credentials: "include", cache: "no-store" })
      .then(async (response) => { if (!response.ok) throw new Error(); return await response.json() as Overview; })
      .then((body) => { if (!cancelled) setOverview(body); })
      .catch(() => { if (!cancelled) setError("Live alerts could not be loaded."); });
    return () => { cancelled = true; };
  }, []);

  const save = async (enabled: boolean) => {
    setSaving(true); setError("");
    try {
      const response = await fetch("/api/owner/live/alerts", { method: "PUT", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ enabled }) });
      if (!response.ok) throw new Error();
      setOverview(await response.json() as Overview);
    } catch { setError("Live alerts could not be saved."); } finally { setSaving(false); }
  };

  const summary = overview
    ? `${overview.enabled ? "Sent one minute after you go live." : "Nobody is told when you go live."} List: ${overview.emails} emails${overview.emailReady ? "" : " (email not set up)"}, ${overview.phones} mobile numbers${overview.textReady ? "" : " (texting not set up yet)"}.${lastLine(overview.last)}`
    : "Reading the saved setting…";
  return (
    <section className="mb-3 rounded-xl border border-white/10 bg-[#030407] p-3 text-white sm:p-5">
      <label className="flex flex-wrap items-center gap-3">
        <span className="text-sm font-bold">Live alerts</span>
        <select className="min-h-11 max-w-full rounded-lg border border-white/25 bg-[#101114] px-3 text-sm text-white disabled:opacity-60" value={overview ? overview.enabled ? "on" : "off" : ""} disabled={saving || !overview} onChange={(event) => void save(event.target.value === "on")} aria-describedby="live-alerts-status">
          {overview ? null : <option value="">Loading saved setting…</option>}
          <option value="on">On: tell everyone who signed up</option>
          <option value="off">Off: testing, tell nobody</option>
        </select>
      </label>
      <p id="live-alerts-status" className="mt-2 text-xs leading-relaxed text-white/65" role="status">{saving ? "Saving…" : error || summary}</p>
    </section>
  );
}
