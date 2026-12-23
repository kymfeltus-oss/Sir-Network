"use client";

import { useEffect, useState } from "react";
import styles from "./VirtualBackground.module.css";

const labels: Record<number, string> = {
  0: "Public Live: All Visitors and Registrants",
  1: "Socialite and above (saved setting)",
  2: "Members only: Premier & Founding Socialite",
  3: "Founding Socialite only",
};

/* The only control in the camera tools that changes who can watch: it reads and saves society_live_gate through
   /api/society/live. Choosing a background never changes it. */
export default function SocietyLiveGateSelector() {
  const [rank, setRank] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");

  const save = async (next: number) => {
    if (rank === next) return;
    setSaving(true);
    setMessage("");
    try {
      const response = await fetch("/api/society/live", {
        method: "PUT",
        credentials: "include",
        cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ minTierRank: next }),
      });
      const body = await response.json().catch(() => ({})) as { minTierRank?: unknown; error?: string; detail?: string };
      if (!response.ok || !Number.isInteger(Number(body.minTierRank))) {
        if (next === 2 && (rank === 0 || rank === null)) setMessage("Society access could not be enabled. The stream is still public.");
        else setMessage(body.error || body.detail || "Audience access could not be saved.");
        return;
      }
      setRank(Number(body.minTierRank));
      setMessage("Audience access saved.");
    } catch {
      if (next === 2 && (rank === 0 || rank === null)) setMessage("Society access could not be enabled. The stream is still public.");
      else setMessage("Audience access could not be saved.");
    } finally {
      setSaving(false);
    }
  };

  useEffect(() => {
    let cancelled = false;
    const read = () => void fetch("/api/society/live", { credentials: "include", cache: "no-store" })
      .then((response) => response.json().catch(() => ({})))
      .then((body: { minTierRank?: unknown }) => {
        if (!cancelled && Number.isInteger(Number(body.minTierRank))) setRank(Number(body.minTierRank));
      })
      .catch(() => { if (!cancelled) setMessage("Current audience access could not be loaded."); });
    read();
    // It goes back to public after a broadcast, which may have ended since this page was opened.
    window.addEventListener("focus", read);
    return () => { cancelled = true; window.removeEventListener("focus", read); };
  }, []);

  const current = rank ?? 0;
  return (
    <div className={styles.audienceGate}>
      <label>
        <span>Audience access</span>
        <select value={rank ?? ""} disabled={saving || rank === null} onChange={(event) => void save(Number(event.target.value))} aria-describedby="society-live-gate-status">
          {rank === null ? <option value="">Loading saved setting…</option> : null}
          {[0, 2, 3, current].filter((value, index, values) => values.indexOf(value) === index).map((value) => <option key={value} value={value}>{labels[value]}</option>)}
        </select>
      </label>
      <p id="society-live-gate-status" className={styles.gateStatus} role="status">{saving ? "Saving audience access…" : message || (rank === null ? "Reading the server-confirmed setting…" : current > 0 ? `Saved: ${labels[current]}. This broadcast only; it returns to public when the broadcast ends.` : `Saved: ${labels[current]}`)}</p>
    </div>
  );
}
