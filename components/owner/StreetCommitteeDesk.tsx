"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { CONTACT_CATEGORIES, CONTACT_STATUSES, type ContactKind, type ContactStatus, type DeskMessage, type DeskPage } from "@/lib/contact-types";
import PlatformLock, { type PlatformStatus } from "./PlatformLock";
import styles from "./StreetCommitteeDesk.module.css";

type StatusFilter = ContactStatus | "all";
const KINDS: [ContactKind | "all", string][] = [["all", "Everything"], ["lead", "Street Committee Leads"], ["contact", "Contact messages"]];

const received = (message: DeskMessage) => {
  const date = new Date(message.created * 1000);
  // An anonymous lead stores only the day, in UTC.
  return message.anonymous ? `${date.toLocaleDateString(undefined, { dateStyle: "medium", timeZone: "UTC" })} (UTC)` : date.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
};
const size = (bytes: number) => (bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`);

const LOCKS: Record<string, PlatformStatus> = { TWO_STEP_SETUP: "setup", TWO_STEP_REQUIRED: "verify" };

async function call<T>(url: string, init?: RequestInit) {
  const response = await fetch(url, { credentials: "include", cache: "no-store", ...init });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) throw Object.assign(new Error(data?.detail || data?.error || "The desk is unavailable."), { lock: LOCKS[data?.code] });
  return data as T;
}

/* The private inbox for messages and tips sent from /support. Only the Platform Administrator has it, in the Admin Hub and the cockpit. */
export default function StreetCommitteeDesk() {
  const [status, setStatus] = useState<StatusFilter>("new");
  const [kind, setKind] = useState<ContactKind | "all">("all");
  const [page, setPage] = useState<DeskPage | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  const [lock, setLock] = useState<PlatformStatus>();
  const latest = useRef(0);

  const load = useCallback(async (before = 0) => {
    const turn = ++latest.current;
    const params = new URLSearchParams();
    if (status !== "all") params.set("status", status);
    if (kind !== "all") params.set("kind", kind);
    if (before) params.set("before", String(before));
    try {
      const next = await call<DeskPage>(`/api/owner/desk?${params}`);
      if (turn === latest.current) setPage((current) => (before && current ? { ...next, items: [...current.items, ...next.items] } : next));
    } catch (error) {
      if (turn !== latest.current) return;
      setLock((error as { lock?: PlatformStatus }).lock);
      setMessage({ text: error instanceof Error ? error.message : "The desk is unavailable.", error: true });
    }
  }, [status, kind]);

  useEffect(() => { setPage(null); void load(); }, [load]);

  const move = async (item: DeskMessage, next: ContactStatus) => {
    setBusy(true); setMessage(null);
    try {
      await call("/api/owner/desk", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: item.id, status: next }) });
      setPage((current) => current && {
        ...current,
        items: status === "all" ? current.items.map((entry) => (entry.id === item.id ? { ...entry, status: next } : entry)) : current.items.filter((entry) => entry.id !== item.id),
        counts: { ...current.counts, [item.status]: Math.max(0, current.counts[item.status] - 1), [next]: current.counts[next] + 1 },
      });
      setMessage({ text: `“${item.headline}” moved to ${CONTACT_STATUSES[next]}.`, error: false });
    } catch (error) {
      setMessage({ text: error instanceof Error ? error.message : "The message was not moved.", error: true });
    } finally { setBusy(false); }
  };

  const total = page ? Object.values(page.counts).reduce((sum, count) => sum + count, 0) : null;
  const filters: [StatusFilter, string, number | null][] = [...Object.entries(CONTACT_STATUSES).map(([key, label]) => [key, label, page?.counts[key as ContactStatus] ?? null] as [StatusFilter, string, number | null]), ["all", "All", total]];

  if (lock) return <section id="street-committee-desk" className={styles.panel}><h2>Street Committee Desk</h2><PlatformLock status={lock} what="The desk" next="/owner/cockpit" /></section>;

  return (
    <section id="street-committee-desk" className={styles.panel} aria-labelledby="street-committee-heading">
      <header>
        <div>
          <h2 id="street-committee-heading">Street Committee Desk</h2>
          <p>Messages and tips sent from the Support page. Check a story before you use it on air.</p>
        </div>
        <button type="button" onClick={() => { setMessage(null); void load(); }}>Refresh</button>
      </header>
      <div className={styles.filters}>
        <div role="group" aria-label="Status">{filters.map(([key, label, count]) => <button key={key} type="button" aria-pressed={status === key} onClick={() => { setMessage(null); setStatus(key); }}>{label}{count === null ? "" : ` ${count}`}</button>)}</div>
        <label>Show<select value={kind} onChange={(event) => setKind(event.target.value as ContactKind | "all")}>{KINDS.map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
      </div>
      <p className={styles.message} role="status" data-error={message?.error || undefined}>{message?.text}</p>
      {!page ? (message?.error ? null : <p className={styles.empty}>Loading…</p>) : page.items.length ? (
        <ul>
          {page.items.map((item) => (
            <li key={item.id}>
              <div className={styles.tags}>
                <span data-kind={item.kind}>{CONTACT_CATEGORIES[item.category]}</span>
                {item.anonymous ? <span>Anonymous</span> : null}
                {status === "all" ? <span>{CONTACT_STATUSES[item.status]}</span> : null}
                <time>{received(item)}</time>
              </div>
              <h3>{item.headline}</h3>
              <p className={styles.details}>{item.details}</p>
              {item.link ? <p className={styles.line}>Link: <a href={item.link} target="_blank" rel="noopener noreferrer nofollow">{item.link}</a></p> : null}
              {item.file ? <p className={styles.line}><a href={`/api/owner/desk/${item.id}/file`} target="_blank" rel="noopener noreferrer">Open {item.file.mime.startsWith("video/") ? "video" : "photo"} ({size(item.file.bytes)})</a></p> : null}
              {item.anonymous ? null : <p className={styles.line}>From {item.name}, <a href={`mailto:${encodeURIComponent(item.email)}`}>{item.email}</a>{item.handle ? `, says they are @${item.handle}` : ""}{item.member ? `, signed in as @${item.member}` : ", not signed in"}</p>}
              <div className={styles.moves} role="group" aria-label={`Move “${item.headline}”`}>
                {(Object.keys(CONTACT_STATUSES) as ContactStatus[]).filter((key) => key !== item.status).map((key) => <button key={key} type="button" disabled={busy} onClick={() => void move(item, key)}>{key === "archived" ? "Archive" : `Mark ${CONTACT_STATUSES[key].toLowerCase()}`}</button>)}
              </div>
            </li>
          ))}
        </ul>
      ) : <p className={styles.empty}>Nothing here.</p>}
      {page?.next ? <button type="button" className={styles.more} onClick={() => void load(page.next as number)}>Show older</button> : null}
    </section>
  );
}
