"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { DESTINATION_TITLE_MAX, STREAM_PLATFORMS, type StreamDestination, type StreamDestinationsState, type StreamPlatform } from "@/lib/live/destination-platforms";
import { RELAY_POLL_LIVE_MS, type RelaySnapshot } from "@/lib/live/relay-types";
import LiveKitDiagnostic from "./LiveKitDiagnostic";
import styles from "./StreamDestinations.module.css";

type Draft = { id: number | null; platform: StreamPlatform; serverUrl: string; streamKey: string; title: string; perShow: boolean };

const IDLE_POLL_MS = 15_000;
const STATUS_TEXT = { standby: "Standby", connecting: "Connecting", live: "Live", error: "Error" };

function noticeFor(relay: RelaySnapshot | null) {
  if (relay?.blocked === "not-configured") return "Setup only for now: LiveKit is not set up on this server, so nothing is sent to these platforms.";
  if (relay?.blocked === "members-only") return "This live is members-only, so it is not sent to other platforms.";
  return "Going live from the camera page sends the show to every platform turned on here. Members-only lives stay on this site.";
}

const platformOf = (id: StreamPlatform) => STREAM_PLATFORMS.find((item) => item.id === id) ?? STREAM_PLATFORMS[0];
const labelOf = (item: StreamDestination) => platformOf(item.platform).label;

function newDraft(id: StreamPlatform): Draft {
  const platform = platformOf(id);
  return { id: null, platform: id, serverUrl: platform.server, streamKey: "", title: "", perShow: platform.perShow };
}

/* The platforms a live is sent to, with their saved stream keys. The same panel is in the Admin Hub, the cockpit and the
   Broadcast Manager. A key goes to the server once, when saved; only its last characters ever come back. */
export default function StreamDestinations() {
  const [state, setState] = useState<StreamDestinationsState | null>(null);
  const [relay, setRelay] = useState<RelaySnapshot | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [removing, setRemoving] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);

  const send = useCallback(async (method: "GET" | "POST" | "PATCH" | "DELETE", body?: object) => {
    const response = await fetch("/api/owner/destinations", {
      method, credentials: "include", cache: "no-store",
      ...(body ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}),
    });
    const data = await response.json().catch(() => null) as (StreamDestinationsState & { error?: string }) | null;
    if (!response.ok || !data?.destinations) throw new Error(data?.error || "Stream destinations are unavailable.");
    setState(data);
  }, []);

  useEffect(() => {
    void send("GET").catch((error: unknown) => setMessage({ text: error instanceof Error ? error.message : "Stream destinations are unavailable.", error: true }));
  }, [send]);

  useEffect(() => {
    let cancelled = false;
    let timer: number | undefined;
    const poll = async () => {
      let next: RelaySnapshot | null = null;
      try {
        const response = await fetch("/api/owner/relay", { credentials: "include", cache: "no-store" });
        if (response.ok) next = await response.json() as RelaySnapshot;
      } catch { /* the last known status stays until the next check */ }
      if (cancelled) return;
      if (next) setRelay(next);
      timer = window.setTimeout(() => void poll(), next?.blocked === "not-live" || next?.blocked === "not-configured" ? IDLE_POLL_MS : RELAY_POLL_LIVE_MS);
    };
    void poll();
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, []);

  const statusOf = (item: StreamDestination) => {
    if (!item.active) return { id: "off", text: "Off", detail: "" };
    const target = relay?.targets.find((entry) => entry.id === item.id);
    const id = target?.status ?? (relay && !relay.blocked && (relay.phase === "starting" || relay.phase === "waiting") ? "connecting" : "standby");
    return { id, text: STATUS_TEXT[id], detail: target?.detail ?? "" };
  };

  const run = async (done: string, method: "POST" | "PATCH" | "DELETE", body: object) => {
    setBusy(true); setMessage(null);
    try {
      await send(method, body);
      setMessage({ text: done, error: false });
      return true;
    } catch (error) {
      setMessage({ text: error instanceof Error ? error.message : "The destination was not saved.", error: true });
      return false;
    } finally { setBusy(false); }
  };

  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (!draft) return;
    const { id, platform, ...fields } = draft;
    const saved = await run(`${platformOf(platform).label} saved.`, id === null ? "POST" : "PATCH", id === null ? { platform, ...fields, active: true } : { id, ...fields });
    if (saved) setDraft(null);
  };

  const copyTitle = async (title: string) => {
    try { await navigator.clipboard.writeText(title); setMessage({ text: "Title copied.", error: false }); }
    catch { setMessage({ text: "The title could not be copied.", error: true }); }
  };

  const edit = (item: StreamDestination) => {
    setMessage(null); setRemoving(null);
    setDraft({ id: item.id, platform: item.platform, serverUrl: item.serverUrl, streamKey: "", title: item.title, perShow: item.perShow });
  };

  const form = draft ? (
    <form className={styles.form} onSubmit={(event) => void save(event)} autoComplete="off" aria-label={draft.id === null ? "Add a destination" : `Edit ${platformOf(draft.platform).label}`}>
      <label>Platform
        <select value={draft.platform} disabled={draft.id !== null} onChange={(event) => setDraft({ ...newDraft(event.target.value as StreamPlatform), title: draft.title })}>
          {STREAM_PLATFORMS.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
        </select>
      </label>
      <p className={styles.hint}>{platformOf(draft.platform).hint}</p>
      <label>Server URL
        <input value={draft.serverUrl} onChange={(event) => setDraft({ ...draft, serverUrl: event.target.value })} placeholder="rtmps://" required maxLength={500} spellCheck={false} autoCapitalize="none" autoComplete="off" />
      </label>
      <label>Stream key
        <input type="password" value={draft.streamKey} onChange={(event) => setDraft({ ...draft, streamKey: event.target.value })} placeholder={draft.id === null ? "Paste the stream key" : "Leave blank to keep the saved key"} required={draft.id === null} maxLength={1000} spellCheck={false} autoComplete="new-password" data-1p-ignore data-lpignore="true" />
      </label>
      <label>Title for this platform (optional)
        <input value={draft.title} onChange={(event) => setDraft({ ...draft, title: event.target.value })} maxLength={DESTINATION_TITLE_MAX} autoComplete="off" />
      </label>
      <p className={styles.hint}>A stream key cannot carry the title. Copy it from here and set it on the platform.</p>
      <label className={styles.check}><input type="checkbox" checked={draft.perShow} onChange={(event) => setDraft({ ...draft, perShow: event.target.checked })} />This platform gives me a new key for each show</label>
      <div className={styles.actions}>
        <button type="submit" className={styles.primary} disabled={busy || !state?.keyStorageReady}>{busy ? "Saving…" : "Save destination"}</button>
        <button type="button" disabled={busy} onClick={() => { setDraft(null); setMessage(null); }}>Cancel</button>
      </div>
    </form>
  ) : null;

  return (
    <section id="stream-destinations" className={styles.panel} aria-labelledby="stream-destinations-heading">
      <header>
        <div>
          <h2 id="stream-destinations-heading">Stream destinations</h2>
          <p>Save each platform once. Stream keys are encrypted and never shown again.</p>
        </div>
        {draft ? null : <button type="button" className={styles.primary} disabled={!state || busy} onClick={() => { setMessage(null); setRemoving(null); setDraft(newDraft("youtube")); }}>Add destination</button>}
      </header>
      <p className={styles.notice}>{noticeFor(relay)}</p>
      {relay?.detail ? <p className={styles.notice} role="alert">{relay.detail}</p> : null}
      {state && !state.keyStorageReady ? <p className={styles.notice} role="alert">Stream keys cannot be saved yet: STREAM_KEY_ENCRYPTION_KEY is not set up on this server.</p> : null}
      {draft?.id === null ? form : null}
      {!state ? <p className={styles.empty}>{message?.error ? "Not loaded." : "Loading destinations…"}</p> : state.destinations.length === 0 && !draft ? <p className={styles.empty}>No destinations yet.</p> : (
        <ul>
          {state.destinations.map((item) => (
            <li key={item.id}>
              {draft?.id === item.id ? form : <>
                <div className={styles.about}>
                  <div className={styles.name}><strong>{labelOf(item)}</strong><span data-status={statusOf(item).id}>{statusOf(item).text}</span></div>
                  {item.title ? <p>{item.title}</p> : null}
                  {statusOf(item).detail ? <p className={styles.problem}>{statusOf(item).detail}</p> : null}
                  <small>{item.serverUrl}</small>
                  <small>Key {item.keyEnding ? `ending ${item.keyEnding}` : "saved"}{item.perShow ? " · replace it before each show" : ""}</small>
                </div>
                {removing === item.id ? (
                  <div className={styles.actions} role="group" aria-label={`Remove ${labelOf(item)}?`}>
                    <span>Remove it and its key?</span>
                    <button type="button" disabled={busy} onClick={() => setRemoving(null)}>Keep</button>
                    <button type="button" className={styles.danger} disabled={busy} onClick={() => void run(`${labelOf(item)} removed.`, "DELETE", { id: item.id }).then(() => setRemoving(null))}>Yes, remove</button>
                  </div>
                ) : (
                  <div className={styles.actions}>
                    <label className={styles.check}><input type="checkbox" role="switch" checked={item.active} disabled={busy} onChange={(event) => void run(`${labelOf(item)} turned ${event.target.checked ? "on" : "off"}.`, "PATCH", { id: item.id, active: event.target.checked })} />Send here</label>
                    {item.title ? <button type="button" onClick={() => void copyTitle(item.title)}>Copy title</button> : null}
                    <button type="button" disabled={busy || draft !== null} onClick={() => edit(item)}>Edit</button>
                    <button type="button" disabled={busy || draft !== null} onClick={() => { setMessage(null); setRemoving(item.id); }}>Remove</button>
                  </div>
                )}
              </>}
            </li>
          ))}
        </ul>
      )}
      <p className={styles.message} data-error={message?.error ?? false} role="status">{message?.text ?? ""}</p>
      {state?.canTestLiveKit ? <LiveKitDiagnostic /> : null}
    </section>
  );
}
