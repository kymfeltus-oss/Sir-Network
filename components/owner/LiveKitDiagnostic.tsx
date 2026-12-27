"use client";

import { useEffect, useRef, useState } from "react";
import type { DiagnosticCheckId, DiagnosticStatus, LiveKitDiagnostic as Diagnostic } from "@/lib/live/diagnostic-types";
import styles from "./StreamDestinations.module.css";

const LABELS: Record<DiagnosticCheckId, string> = {
  server: "LiveKit server",
  auth: "API key",
  egress: "Permission to list streams",
  encryption: "Stream key encryption",
};
const STATUS_TEXT: Record<DiagnosticStatus, string> = { connected: "Connected", failed: "Failed", unverified: "Unverified" };
const UNAVAILABLE = "The LiveKit check is unavailable.";

async function ask(method: "GET" | "POST"): Promise<Diagnostic> {
  const response = await fetch("/api/owner/relay/diagnostic", { method, credentials: "include", cache: "no-store" });
  const data = await response.json().catch(() => null) as (Diagnostic & { error?: string }) | null;
  if (!response.ok || !data?.checks) throw new Error(data?.error || UNAVAILABLE);
  return data;
}

/* Tests the LiveKit settings when the owner asks, and never by itself. The server does the checking; only the outcome comes here. */
export default function LiveKitDiagnostic() {
  const [state, setState] = useState<Diagnostic | null>(null);
  const [testing, setTesting] = useState(false);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  const tested = useRef(false);

  useEffect(() => {
    // A slow first answer must not replace the outcome of a test.
    void ask("GET").then((next) => { if (!tested.current) setState(next); })
      .catch(() => { if (!tested.current) setMessage({ text: UNAVAILABLE, error: true }); });
  }, []);

  const test = async () => {
    tested.current = true;
    setTesting(true); setMessage(null);
    try {
      const next = await ask("POST");
      const passed = next.checks.every((check) => check.status === "connected");
      setState(next);
      setMessage({ text: passed ? "Every check passed." : "Not every check passed.", error: !passed });
    } catch (error) {
      // An earlier outcome must not look like this one's.
      setState((old) => old && { ...old, activeEgress: null, checks: old.checks.map((check) => ({ ...check, status: "unverified", detail: "The test did not finish." })) });
      setMessage({ text: error instanceof Error && error.message ? error.message : UNAVAILABLE, error: true });
    } finally { setTesting(false); }
  };

  return (
    <section className={styles.diagnostic} aria-labelledby="livekit-diagnostic-heading" aria-busy={testing}>
      <header>
        <div>
          <h3 id="livekit-diagnostic-heading">LiveKit connection</h3>
          <p>Checks the setup without starting a stream or using any minutes.</p>
        </div>
        <button type="button" disabled={testing} onClick={() => void test()}>{testing ? "Testing…" : "Test Connection"}</button>
      </header>
      {state ? <>
        <ul>
          {state.checks.map((check) => (
            <li key={check.id}>
              <div className={styles.about}>
                <div className={styles.name}><strong>{LABELS[check.id]}</strong><span data-status={check.status}>{STATUS_TEXT[check.status]}</span></div>
                <small>{check.detail}</small>
              </div>
            </li>
          ))}
        </ul>
        <dl>
          <div><dt>Active streams in this LiveKit project</dt><dd>{state.activeEgress ?? "Unverified"}</dd></div>
          <div><dt>Last successful test</dt><dd>{state.lastVerifiedAt ? new Date(state.lastVerifiedAt).toLocaleString([], { dateStyle: "medium", timeStyle: "short" }) : "Never"}</dd></div>
        </dl>
      </> : null}
      <p className={styles.message} data-error={message?.error ?? false} role="status">{message?.text ?? ""}</p>
    </section>
  );
}
