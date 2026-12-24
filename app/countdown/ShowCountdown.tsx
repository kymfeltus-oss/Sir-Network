"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { computeCountdown } from "@/lib/live/event-lobby";
import type { PublicCountdown } from "@/lib/live/public-countdown";
import styles from "./countdown.module.css";

const POLL_MS = 10_000;
const UNITS = [["days", "Days"], ["hours", "Hours"], ["minutes", "Mins"], ["seconds", "Secs"]] as const;

const startLine = (iso: string) => new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", weekday: "long", month: "long", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" }).format(new Date(iso));

/** The published countdown. As an overlay it draws only the timer, and nothing once the show is live or over. */
export default function ShowCountdown({ initial, overlay = false }: { initial: PublicCountdown | null; overlay?: boolean }) {
  const [data, setData] = useState(initial);
  const [now, setNow] = useState(initial?.now ?? 0);
  const clockOffset = useRef(0);

  useEffect(() => {
    let cancelled = false;
    let timer: number | undefined;
    const read = async () => {
      try {
        const response = await fetch("/api/live/countdown", { cache: "no-store", signal: AbortSignal.timeout(8_000) });
        if (response.ok) {
          const next = await response.json() as PublicCountdown;
          if (cancelled) return;
          clockOffset.current = next.now - Date.now();
          setNow(next.now);
          setData(next);
        }
      } catch { /* The timer keeps running on the last schedule; the next read tries again. */ }
      if (!cancelled) timer = window.setTimeout(() => void read(), POLL_MS);
    };
    if (initial) clockOffset.current = initial.now - Date.now();
    void read();
    const tick = window.setInterval(() => setNow(Date.now() + clockOffset.current), 1_000);
    return () => { cancelled = true; window.clearTimeout(timer); window.clearInterval(tick); };
  }, [initial]);

  const show = data?.show && Date.parse(data.show.endsAt) > now ? data.show : null;
  const parts = show ? computeCountdown(show.startsAt, now) : null;
  const timer = !parts ? null : parts.isComplete
    ? <p className={styles.soon}>Starting shortly</p>
    : <div className={styles.timer} role="timer" aria-label={`${parts.days} days, ${parts.hours} hours, ${parts.minutes} minutes and ${parts.seconds} seconds until the show`}>
        {UNITS.map(([unit, label]) => <div key={unit} className={styles.unit}><strong>{String(parts[unit]).padStart(2, "0")}</strong><span>{label}</span></div>)}
      </div>;

  if (overlay) return data?.isLive ? null : <main className={styles.overlay}>{timer}</main>;

  return (
    <main className={styles.page}>
      <Link href="/" className={styles.brand}>SIR. NETWORK</Link>
      {data?.isLive ? <>
        <h1>{show?.title || "The show is live"}</h1>
        <p className={styles.detail}>On air now.</p>
        <Link href="/live" className="sir-btn sir-btn-lime">Watch live</Link>
      </> : show ? <>
        <h1>{show.title}</h1>
        <p className={styles.detail}>{show.presenter}</p>
        {timer}
        <p className={styles.detail}>{startLine(show.startsAt)}</p>
      </> : <>
        <h1>{data?.ended ? "The show has ended" : data ? "No show is scheduled yet" : "The countdown couldn’t be loaded"}</h1>
        <p className={styles.detail}>{data?.ended ? "Thanks for watching. Check back for the next one." : data ? "Check back soon." : "This page keeps trying."}</p>
      </>}
    </main>
  );
}
