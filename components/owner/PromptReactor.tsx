"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangle, Plus, RefreshCw, X } from "lucide-react";
import GraphicsRenderer from "@/components/graphics/GraphicsRenderer";
import { createGraphicsPreviewModel, PROMPT_CARD_METADATA } from "@/lib/owner/graphics-data-plane";
import { REACTOR_ANSWER_MAX, REACTOR_LIMITS, REACTOR_QUESTION_MAX, REACTOR_SECONDS, REACTOR_SPONSOR_MAX, type ReactorItem, type ReactorState } from "@/lib/owner/prompt-reactor-types";
import styles from "./PromptReactor.module.css";

const ENDPOINT = "/api/owner/graphics/ai-reactor";
const STYLE_LABELS = { warm: "Warm", sharp: "Sharp", culture: "Culture" };
const clock = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
const dollars = (value: number) => `$${value.toFixed(2)}`;

function PreviewCard({ item, answer, sponsor }: { item: ReactorItem; answer: string; sponsor: string }) {
  const graphic = {
    ...createGraphicsPreviewModel({ ...PROMPT_CARD_METADATA, type: "SCRIPTURE", primaryText: answer || "Your answer appears here", secondaryText: item.author ? `${item.author}: ${item.question}` : item.question }),
    sponsorText: sponsor.trim() || null,
  };
  return <div className={styles.preview} aria-label="Preview of the on-screen card"><GraphicsRenderer graphics={[graphic]} phoneCompact className={styles.previewCard} /></div>;
}

function QueueItem({ item, connected, busy, sponsor, onDraft, onAir, onRemove }: {
  item: ReactorItem; connected: boolean; busy: boolean; sponsor: string;
  onDraft: () => void; onAir: (answer: string, seconds: number) => void; onRemove: () => void;
}) {
  const [answer, setAnswer] = useState("");
  const [seconds, setSeconds] = useState(30);
  const flag = item.draft?.flag ?? "none";
  const over = answer.length > REACTOR_ANSWER_MAX;
  return (
    <li className={styles.item}>
      <div className={styles.question}>
        <p>{item.author ? <b>{item.author}</b> : null}{item.question}</p>
        <button type="button" className={styles.icon} disabled={busy} onClick={onRemove} aria-label={`Remove question: ${item.question}`}><X aria-hidden="true" /></button>
      </div>

      {flag !== "none" ? <p className={styles.flag} data-level={flag}><AlertTriangle aria-hidden="true" /><span><b>{flag === "stop" ? "Keep this off screen." : "Use with care."}</b> {item.draft?.note}</span></p> : null}
      {item.drafting ? <p className={styles.hint} role="status">Writing three answers…</p> : null}
      {item.draftError && !item.drafting ? <p className={styles.problem} role="alert">{item.draftError}</p> : null}

      {item.draft?.answers.length ? (
        <div className={styles.answers} role="group" aria-label="Suggested answers">
          {item.draft.answers.map(({ style, text }) => (
            <button key={style} type="button" aria-pressed={answer === text} onClick={() => setAnswer(text)}><b>{STYLE_LABELS[style]}</b>{text}</button>
          ))}
        </div>
      ) : null}

      <label className={styles.field}>
        <span>Answer on screen <em data-over={over}>{answer.length}/{REACTOR_ANSWER_MAX}</em></span>
        <textarea rows={2} value={answer} onChange={(event) => setAnswer(event.target.value)} placeholder={item.draft?.answers.length ? "Pick one above, or write your own" : "Write your answer"} />
      </label>
      {answer.trim() ? <PreviewCard item={item} answer={answer} sponsor={sponsor} /> : null}

      <div className={styles.actions}>
        <label className={styles.time}>
          <span>Show for</span>
          <select value={seconds} onChange={(event) => setSeconds(Number(event.target.value))}>
            {REACTOR_SECONDS.map((value) => <option key={value} value={value}>{value ? `${value} seconds` : "Until I remove it"}</option>)}
          </select>
        </label>
        {connected && !item.fromChat ? <button type="button" className={styles.secondary} disabled={busy || item.drafting} onClick={onDraft}><RefreshCw aria-hidden="true" />{item.draft || item.draftError ? "Try Again" : "Write Answers"}</button> : null}
        <button type="button" className={styles.primary} disabled={busy || !answer.trim() || over} onClick={() => onAir(answer, seconds)}>{flag === "none" ? "Put On Air" : "Put On Air Anyway"}</button>
      </div>
    </li>
  );
}

export default function PromptReactor({ active }: { active: boolean }) {
  const [state, setState] = useState<ReactorState | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [question, setQuestion] = useState("");
  const [sponsor, setSponsor] = useState("");
  /** Counts changes made here, so a refresh that started before one cannot put the old state back. */
  const version = useRef(0);

  const refresh = useCallback(async () => {
    const started = version.current;
    try {
      const response = await fetch(ENDPOINT, { cache: "no-store" });
      const body = await response.json() as ReactorState & { error?: string };
      if (started !== version.current) return;
      if (!response.ok) throw new Error(body.error);
      setState(body);
      setError("");
    } catch (failure) {
      if (started === version.current) setError(failure instanceof Error && failure.message ? failure.message : "The Prompt Reactor could not load.");
    }
  }, []);

  useEffect(() => {
    if (!active) return;
    const first = window.setTimeout(() => void refresh(), 0);
    const timer = window.setInterval(() => { if (document.visibilityState === "visible") void refresh(); }, 4_000);
    return () => { window.clearTimeout(first); window.clearInterval(timer); };
  }, [active, refresh]);

  const send = useCallback(async (body: Record<string, unknown>) => {
    version.current += 1;
    try {
      const response = await fetch(ENDPOINT, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const result = await response.json() as { id?: string; state?: ReactorState; error?: string };
      version.current += 1;
      if (!response.ok || !result.state) throw new Error(result.error || "That did not save. Try again.");
      setState(result.state);
      setError("");
      return { id: result.id, state: result.state };
    } catch (failure) {
      version.current += 1;
      setError(failure instanceof Error ? failure.message : "That did not save. Try again.");
      return null;
    }
  }, []);

  /** Runs beside everything else: the owner can keep working while the AI writes. */
  const draft = useCallback((id: string) => {
    setState((current) => current && { ...current, items: current.items.map((item) => item.id === id ? { ...item, drafting: true, draftError: null } : item) });
    void send({ action: "draft", id });
  }, [send]);

  const act = async (body: Record<string, unknown>) => {
    if (busy) return null;
    setBusy(true);
    const result = await send(body);
    setBusy(false);
    return result;
  };

  const add = async (body: Record<string, unknown>) => {
    const result = await act(body);
    // A question that was removed and added back still has its answers.
    const added = result?.state.items.find((item) => item.id === result.id);
    if (added && !added.fromChat && !added.draft && result?.state.connected) draft(added.id);
    return Boolean(result);
  };

  if (!state) return <section className={styles.root}><p className={styles.empty} role="status">{error || "Loading the Prompt Reactor…"}</p></section>;

  return (
    <section className={styles.root} aria-labelledby="prompt-reactor-title">
      <header className={styles.head}>
        <div>
          <h2 id="prompt-reactor-title" className="font-headline">Prompt Reactor</h2>
          <p>Pick a question from chat and write the answer, or type your own question for the AI to help with. Members&apos; messages are never sent to the AI. Nothing airs until you press Put On Air.</p>
        </div>
        <div className={styles.status}>
          <p data-on={state.connected}>{state.connected ? "AI connected" : "AI not connected. You can still write answers yourself."}</p>
          {state.connected ? (
            <label>{dollars(state.spentDollars)} used {state.live ? "this show" : "today"}, limit
              <select value={state.limitDollars} disabled={busy} onChange={(event) => void act({ action: "limit", dollars: Number(event.target.value) })} aria-label="AI spending limit per show">
                {REACTOR_LIMITS.map((value) => <option key={value} value={value}>${value}</option>)}
              </select>
            </label>
          ) : null}
        </div>
      </header>

      {error ? <p className={styles.problem} role="alert">{error}</p> : null}

      {state.onAir ? (
        <div className={styles.onAir}>
          <div><b>On air now{state.onAir.until ? `, until ${new Date(state.onAir.until).toLocaleTimeString([], { hour: "numeric", minute: "2-digit", second: "2-digit" })}` : ""}</b><p>{state.onAir.answer}</p></div>
          <button type="button" disabled={busy} onClick={() => void act({ action: "clear" })}>Take Off Air</button>
        </div>
      ) : null}

      <div className={styles.columns}>
        <div className={styles.panel}>
          <h3>Live chat</h3>
          {state.messages.length ? (
            <ul className={styles.chat}>
              {state.messages.map((message) => (
                <li key={message.id}>
                  <p><b>{message.author}</b><time dateTime={message.createdAt}>{clock(message.createdAt)}</time><span>{message.body}</span></p>
                  <button type="button" disabled={busy} onClick={() => void add({ action: "queue", messageId: message.id })} aria-label={`Add to queue: ${message.body}`}><Plus aria-hidden="true" />Add</button>
                </li>
              ))}
            </ul>
          ) : <p className={styles.empty}>{state.live ? "No new chat messages yet." : "Chat messages appear here when you're live."}</p>}
          <form className={styles.ask} onSubmit={(event) => { event.preventDefault(); if (question.trim()) void add({ action: "ask", question }).then((added) => { if (added) setQuestion(""); }); }}>
            <label className={styles.field}><span>Add your own question</span><input value={question} maxLength={REACTOR_QUESTION_MAX} onChange={(event) => setQuestion(event.target.value)} /></label>
            <button type="submit" className={styles.secondary} disabled={busy || !question.trim()}><Plus aria-hidden="true" />Add</button>
          </form>
        </div>

        <div className={styles.panel}>
          <div className={styles.queueHead}>
            <h3>Queue <small>{state.items.length}</small></h3>
            <label className={styles.field}><span>Presented by (optional)</span><input value={sponsor} maxLength={REACTOR_SPONSOR_MAX} onChange={(event) => setSponsor(event.target.value)} placeholder="Sponsor name" /></label>
          </div>
          {state.items.length ? (
            <ul className={styles.queue}>
              {state.items.map((item) => (
                <QueueItem key={item.id} item={item} connected={state.connected} busy={busy} sponsor={sponsor}
                  onDraft={() => draft(item.id)}
                  onRemove={() => void act({ action: "remove", id: item.id })}
                  onAir={(answer, seconds) => void act({ action: "air", id: item.id, answer, sponsor, seconds })} />
              ))}
            </ul>
          ) : <p className={styles.empty}>No questions yet. Add one from chat.</p>}
        </div>
      </div>

      {state.history.length ? (
        <details className={styles.history}>
          <summary>Approved answers</summary>
          <ul>{state.history.map((entry) => <li key={entry.id}><p><b>{entry.answer}</b><span>{entry.question}</span></p><small>{new Date(entry.at).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}, approved by {entry.actor}{entry.sponsor ? `, presented by ${entry.sponsor}` : ""}</small></li>)}</ul>
        </details>
      ) : null}
    </section>
  );
}
