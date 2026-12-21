"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import ProductionHeader from "./ProductionHeader";
import styles from "./Owner.module.css";
import type { OwnerBroadcastSnapshot } from "@/lib/live/types";

type ResponseBody = { snapshot?: OwnerBroadcastSnapshot; state?: OwnerBroadcastSnapshot["state"]; message?: string; error?: string; blocked?: boolean };

function OwnerChat() {
  const [messages, setMessages] = useState<{ id: number; author: string; body: string; hidden: boolean }[]>([]);
  const inFlightRef = useRef(false);
  const load = useCallback(async () => {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    const controller = new AbortController();
    const abortTimer = window.setTimeout(() => controller.abort(), 5_000);
    try {
      const response = await fetch("/api/owner/chat", { credentials: "include", cache: "no-store", signal: controller.signal });
      if (response.ok) setMessages(((await response.json()) as { messages?: { id: number; author: string; body: string; hidden: boolean }[] }).messages ?? []);
    } catch {
      // Keep the serialized poll alive after a transient owner-chat failure.
    } finally {
      window.clearTimeout(abortTimer);
      inFlightRef.current = false;
    }
  }, []);
  useEffect(() => {
    let cancelled = false;
    let timer: number | undefined;
    const poll = async () => { await load(); if (!cancelled) timer = window.setTimeout(() => void poll(), 5000); };
    void poll();
    return () => { cancelled = true; if (timer !== undefined) window.clearTimeout(timer); };
  }, [load]);
  const moderate = async (id: number, hidden: boolean) => { await fetch("/api/owner/chat", { method: "PATCH", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, hidden }) }); void load(); };
  return <section className={styles.panel}><span className={styles.eyebrow}>Chat moderation</span>{messages.length ? <ul className={styles.checks}>{messages.slice(0, 12).map((message) => <li className={styles.check} key={message.id}><span><strong>{message.author}</strong><br /><span className={styles.muted}>{message.body}</span></span><button className={styles.button} onClick={() => void moderate(message.id, !message.hidden)}>{message.hidden ? "Restore" : "Hide"}</button></li>)}</ul> : <p className={styles.muted}>No chat messages have been persisted.</p>}</section>;
}

function checkClass(status: string) { return status === "pass" ? styles.good : status === "warn" ? styles.warn : styles.bad; }

export default function OwnerHub({ compact = false }: { compact?: boolean }) {
  const [snapshot, setSnapshot] = useState<OwnerBroadcastSnapshot | null>(null); const [message, setMessage] = useState(""); const [pending, setPending] = useState(false);
  const inFlightRef = useRef(false);
  const load = useCallback(async () => {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    const controller = new AbortController();
    const abortTimer = window.setTimeout(() => controller.abort(), 5_000);
    try {
      const response = await fetch("/api/owner/broadcast", { credentials: "include", cache: "no-store", signal: controller.signal });
      if (response.ok) { const body = await response.json() as ResponseBody; setSnapshot(body.snapshot ?? null); setMessage(""); }
      else setMessage(await response.json().then((body: { error?: string }) => body.error || "Production state unavailable.").catch(() => "Production state unavailable."));
    } catch {
      // Keep the serialized broadcast poll alive after a transient failure.
    } finally {
      window.clearTimeout(abortTimer);
      inFlightRef.current = false;
    }
  }, []);
  useEffect(() => {
    let cancelled = false;
    let timer: number | undefined;
    const poll = async () => { await load(); if (!cancelled) timer = window.setTimeout(() => void poll(), 10000); };
    void poll();
    return () => { cancelled = true; if (timer !== undefined) window.clearTimeout(timer); };
  }, [load]);
  const post = async (path: string, body: Record<string, unknown> = {}) => { setPending(true); setMessage(""); try { const response = await fetch(path, { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }); const data = await response.json().catch(() => ({})) as ResponseBody; if (!response.ok) throw new Error(data.error || data.message || `Request failed (${response.status}).`); setMessage(data.message || "Production state updated."); await load(); } catch (error) { setMessage(error instanceof Error ? error.message : "Production request failed."); } finally { setPending(false); } };
  const state = snapshot?.state;
  const live = Boolean(state?.is_live);
  return <div className={styles.page}><ProductionHeader /><main className={styles.main} id="main" tabIndex={-1}><div className={styles.hero}><div><span className={styles.eyebrow}>Authorized production surface</span><h1 className={styles.heading}>{compact ? "Control room." : "Production Hub."}</h1><p className={styles.copy}>Every control below reports the persisted SIR production state and provider response. An absent provider is shown as unavailable; no local or simulated broadcast state is used.</p></div><span className={`${styles.pill} ${live ? styles.onAir : ""}`}>{live ? "ON AIR" : "OFF AIR"}</span></div>{message ? <p className={styles.notice} role="status">{message}</p> : null}<div className={styles.grid}><section className={`${styles.panel} ${styles.wide}`}><span className={styles.eyebrow}>Broadcast state</span><h2>{live ? "Live" : "Offline"}</h2><p className={styles.muted}>{state ? `${state.publish_mode} · ${state.playback_status} · source ${state.active_source}` : "Loading SIR state…"}</p><div className={styles.actions}><button className={`${styles.button} ${styles.primary}`} disabled={pending} onClick={() => void post("/api/owner/broadcast/preflight", { mode: "external_hls" })}>Preflight HLS</button><button className={styles.button} disabled={pending} onClick={() => void post("/api/owner/broadcast/preflight", { mode: "browser_camera" })}>Preflight camera</button><button className={`${styles.button} ${styles.primary}`} disabled={pending || live} onClick={() => void post("/api/owner/broadcast/go-live", { mode: "external_hls" })}>Start HLS</button><button className={styles.button} disabled={pending || live} onClick={() => void post("/api/owner/broadcast/go-live", { mode: "rtmp_encoder" })}>Start encoder</button><button className={styles.button} disabled={pending || live} onClick={() => void post("/api/owner/broadcast/go-live", { mode: "browser_camera" })}>Start camera</button><button className={`${styles.button} ${styles.danger}`} disabled={pending || !live} onClick={() => void post("/api/owner/broadcast/end")}>Stop broadcast</button></div></section><section className={styles.panel}><span className={styles.eyebrow}>Provider</span><div className={styles.metric}>{snapshot?.playback.manifestReachable ? "Ready" : "Unavailable"}</div><p className={styles.muted}>{snapshot?.playback.errorMessage || snapshot?.feed.primary.detail || "Checking provider reachability…"}</p></section><section className={styles.panel}><span className={styles.eyebrow}>Publisher</span><div className={styles.metric}>{state?.publisher_session_id ? "Connected" : "None"}</div><p className={styles.muted}>{state?.publisher_channel || "Create a camera session when ready."}</p></section><section className={`${styles.panel} ${styles.wide}`}><span className={styles.eyebrow}>Preflight checks</span>{snapshot ? <ul className={styles.checks}>{snapshot.preflight.map((check) => <li className={styles.check} key={check.id}><span>{check.label}</span><span className={checkClass(check.status)}>{check.status.toUpperCase()} · {check.detail}</span></li>)}</ul> : <p className={styles.muted}>Loading checks…</p>}<div className={styles.actions}><button className={styles.button} disabled={pending || !live} onClick={() => void post("/api/owner/broadcast/switch-feed", { source: "primary" })}>Use primary</button><button className={styles.button} disabled={pending || !live} onClick={() => void post("/api/owner/broadcast/switch-feed", { source: "backup" })}>Use backup</button></div></section><section className={styles.panel}><span className={styles.eyebrow}>Stream metadata</span><form className={styles.form} onSubmit={async (event) => { event.preventDefault(); const form = new FormData(event.currentTarget); const response = await fetch("/api/owner/broadcast", { method: "PATCH", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ title: form.get("title"), headliner: form.get("headliner") }) }); setMessage(response.ok ? "Stream metadata saved." : "Stream metadata could not be saved."); void load(); }}><label className={styles.field}>Title<input className={styles.input} name="title" defaultValue={state?.concert_title || ""} required /></label><label className={styles.field}>Headliner<input className={styles.input} name="headliner" defaultValue={state?.headliner_name || ""} required /></label><button className={styles.button} type="submit">Save metadata</button></form></section><section className={styles.panel}><span className={styles.eyebrow}>Production tools</span><div className={styles.actions}><Link className={styles.link} href="/owner/publish/camera">Camera publisher</Link><Link className={styles.link} href="/owner/graphics">Graphics</Link><Link className={styles.link} href="/owner/countdown">Countdown</Link></div></section><OwnerChat /></div><p className={styles.footer}>Snapshot: {snapshot?.capturedAt ? new Date(snapshot.capturedAt).toLocaleString() : "not loaded"}. SIR session authorization is enforced server-side.</p></main></div>;
}
