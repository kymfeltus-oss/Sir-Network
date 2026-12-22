"use client";

import { useEffect, useState } from "react";
import styles from "./VirtualBackground.module.css";

const labels: Record<number, string> = {
  0: "Public Live: All Visitors and Registrants",
  1: "Socialite and above (saved setting)",
  2: "Members only: Premier & Founding Socialite",
  3: "Founding Socialite only",
};

type Props = { requestRank?: number; requestKey?: number };

export default function SocietyLiveGateSelector({ requestRank, requestKey = 0 }: Props) {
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
    void fetch("/api/society/live", { credentials: "include", cache: "no-store" })
      .then((response) => response.json().catch(() => ({})))
      .then((body: { minTierRank?: unknown }) => {
        if (!cancelled && Number.isInteger(Number(body.minTierRank))) setRank(Number(body.minTierRank));
      })
      .catch(() => { if (!cancelled) setMessage("Current audience access could not be loaded."); });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (requestKey > 0 && requestRank !== undefined) void save(requestRank);
    // requestKey changes only when the streamer explicitly selects a Society background.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requestKey]);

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
      <p id="society-live-gate-status" className={styles.gateStatus} role="status">{saving ? "Saving audience access…" : message || (rank === null ? "Reading the server-confirmed setting…" : `Saved: ${labels[current]}`)}</p>
    </div>
  );
}
