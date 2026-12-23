"use client";

import { useEffect, useState } from "react";
import type { AlertSend } from "@/lib/live/alert-sender";
import styles from "./GoLiveConfirm.module.css";

type Overview = { enabled: boolean; emails: number; phones: number; emailReady: boolean; textReady: boolean; last: AlertSend | null };

/** As in lib/live/alert-sender.ts: a show started this soon after the last alert sends no other. */
const COOLDOWN_SECONDS = 4 * 60 * 60;
/** Yes stays off this long at least, so a double click on Go Live cannot answer the question too. */
const ARM_MS = 700;

const count = (total: number, one: string, many: string) => `${total.toLocaleString("en-US")} ${total === 1 ? one : many}`;

function alertLine(overview: Overview | null) {
  if (!overview) return "The alert settings could not be read. People on your alert list may be emailed or texted a minute after you start.";
  if (!overview.enabled) return "Live alerts are off. Nobody will be emailed or texted.";
  if (overview.last && overview.last.status !== "failed" && overview.last.started > Date.now() / 1000 - COOLDOWN_SECONDS) return "An alert already went out in the last 4 hours, so this show will not send another.";
  const people = [
    ...(overview.emailReady && overview.emails ? [count(overview.emails, "email address", "email addresses")] : []),
    ...(overview.textReady && overview.phones ? [count(overview.phones, "phone number", "phone numbers")] : []),
  ];
  if (!people.length) return "Live alerts are on, but there is nobody to send to yet.";
  return `This will alert real people. One minute after you start, a live alert goes to ${people.join(" and ")}. End the show before then and nothing is sent.`;
}

/** Asked before any show starts. It says who the live alerts will really reach. */
export default function GoLiveConfirm({ camera, onConfirm, onCancel }: { camera: boolean; onConfirm: () => void; onCancel: () => void }) {
  const [overview, setOverview] = useState<Overview | null>(null);
  const [checked, setChecked] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const read = fetch("/api/owner/live/alerts", { credentials: "include", cache: "no-store", signal: AbortSignal.timeout(5_000) })
      .then(async (response) => { if (response.ok) { const body = await response.json() as Overview; if (!cancelled) setOverview(body); } })
      .catch(() => undefined);
    void Promise.all([read, new Promise((resolve) => window.setTimeout(resolve, ARM_MS))]).then(() => { if (!cancelled) setChecked(true); });
    return () => { cancelled = true; };
  }, []);

  return (
    <div className={styles.box} role="group" aria-labelledby="go-live-question">
      <h4 id="go-live-question">Start the show now?</h4>
      <p role="status">{checked ? alertLine(overview) : "Checking who will be alerted…"}</p>
      {camera ? <p>Keep the camera page open in its own tab. Closing or reloading it ends the show.</p> : null}
      <div className={styles.actions}>
        <button type="button" onClick={onCancel}>NOT YET</button>
        <button type="button" className={styles.yes} disabled={!checked} onClick={onConfirm}>YES, GO LIVE</button>
      </div>
    </div>
  );
}
