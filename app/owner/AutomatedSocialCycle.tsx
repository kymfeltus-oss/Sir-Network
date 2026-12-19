"use client";

import { useState } from "react";
import styles from "./Owner.module.css";

type CycleSummary = { postsCreated: number; storiesCreated: number; commentsCreated: number; likesCreated: number; accounts?: string[] };

/** Owner trigger for /api/social/automated-cycle (POST, owner session; the route checks it server-side). */
export default function AutomatedSocialCycle() {
  const [pending, setPending] = useState(false);
  const [summary, setSummary] = useState<CycleSummary | null>(null);
  const [error, setError] = useState("");

  const run = async () => {
    setPending(true);
    setError("");
    try {
      const response = await fetch("/api/social/automated-cycle", { method: "POST", credentials: "include", cache: "no-store" });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(String(body.error || `Request failed (${response.status}).`));
      setSummary(body as CycleSummary);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Request failed.");
    } finally {
      setPending(false);
    }
  };

  return (
    <section className={`${styles.panel} ${styles.cyclePanel}`} aria-labelledby="automated-social-cycle-title">
      <span className={styles.eyebrow}>Social network</span>
      <h2 id="automated-social-cycle-title">Automated community accounts</h2>
      <p className={styles.muted}>Publishes one to three posts or Stories from the badged automated accounts, then adds one like or comment to a recent public member post.</p>
      <div className={styles.actions}>
        <button type="button" className={`${styles.button} ${styles.cycleButton}`} disabled={pending} onClick={() => void run()}>
          {pending ? "Running…" : "Run Automated Social Cycle"}
        </button>
      </div>
      <p className={styles.muted} role="status" aria-live="polite">
        {error
          ? error
          : summary
            ? `Posts ${summary.postsCreated} · Stories ${summary.storiesCreated} · Comments ${summary.commentsCreated} · Likes ${summary.likesCreated}${summary.accounts?.length ? ` · ${summary.accounts.map((handle) => `@${handle}`).join(", ")}` : ""}`
            : ""}
      </p>
    </section>
  );
}
