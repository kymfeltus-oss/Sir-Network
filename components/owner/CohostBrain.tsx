"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Loader2, Plus, Sparkles, Square, Trash2, Volume2 } from "lucide-react";
import type { MotionCaption } from "@/lib/owner/broadcast-motion";
import { COHOST_LINE_MAX, COHOST_NOTES_MAX, COHOST_PERSONA_MAX, COHOST_VOICES, SPEED_MAX, SPEED_MIN, type CohostIdea, type CohostLine, type CohostStudio, type CohostVoice } from "@/lib/owner/cohost-types";
import base from "./PromptReactor.module.css";
import motionStyles from "./MotionStudio.module.css";
import styles from "./CohostBrain.module.css";

const ENDPOINT = "/api/owner/graphics/cohost";
const SPEAK = "/api/owner/graphics/cohost-speak";
const tidy = (text: string) => text.replace(/\s+/g, " ").trim();
const dollars = (value: number) => `$${value.toFixed(2)}`;

type Act = (key: string, body: Record<string, unknown>, url?: string) => Promise<CohostStudio | null>;

type LineProps = {
  line: CohostLine; studio: CohostStudio; voice: CohostVoice; speed: number; visible: boolean; talking: boolean; busy: string; playing: boolean;
  act: Act; onPlay: (line: CohostLine) => void; onStop: () => void; onAired: () => void;
};

/** One line waiting for approval. What is in its box is what is spoken. */
function Line({ line, studio, voice, speed, visible, talking, busy, playing, act, onPlay, onStop, onAired }: LineProps) {
  const [text, setText] = useState(line.text);
  const words = tidy(text);
  const ready = line.clip && words === line.text && line.clip.voice === voice && line.clip.speed === speed;
  const body = { id: line.id, text: words, voice, speed };
  const preview = async () => {
    if (ready) return onPlay(line);
    const made = (await act(`speak-${line.id}`, body, SPEAK))?.lines.find((entry) => entry.id === line.id);
    if (made) onPlay(made);
  };
  return (
    <li className={base.item}>
      <div className={base.question}>
        <p><b>{line.airedAt ? "Aired" : "Waiting for you"}</b>{line.about}</p>
        <button type="button" className={base.icon} disabled={Boolean(busy)} onClick={() => { if (playing) onStop(); void act(`remove-${line.id}`, { action: "remove", id: line.id }); }} aria-label={`Remove line: ${line.text}`}><Trash2 aria-hidden="true" /></button>
      </div>
      {line.flag === "caution" ? <p className={base.flag} data-level="caution">{line.note || "Read this one closely before you use it."}</p> : null}
      <label className={base.field}><span>What your co-host says <em>{text.length}/{COHOST_LINE_MAX}</em></span><textarea rows={3} value={text} maxLength={COHOST_LINE_MAX} onChange={(event) => setText(event.target.value)} /></label>
      <div className={base.actions}>
        {playing
          ? <button type="button" className={base.secondary} onClick={onStop}><Square aria-hidden="true" />Stop Preview</button>
          : <button type="button" className={base.secondary} disabled={Boolean(busy) || !studio.voice || !words} onClick={() => void preview()}>{busy === `speak-${line.id}` ? <Loader2 className={styles.spin} aria-hidden="true" /> : <Volume2 aria-hidden="true" />}{busy === `speak-${line.id}` ? "Making the voice…" : "Preview Audio"}</button>}
        <button type="button" className={base.primary} disabled={Boolean(busy) || !visible || talking || !words} onClick={() => { onStop(); void act(`air-${line.id}`, { action: "air", ...body }).then((done) => { if (done) onAired(); }); }}>{busy === `air-${line.id}` ? "Sending…" : line.airedAt ? "Put On Air Again" : "Put On Air"}</button>
      </div>
    </li>
  );
}

/** The co-host's notes, voice, line maker and approval box. `onPreview` shows a line in the studio's preview picture. */
export default function CohostBrain({ active, visible, talking, onPreview, onAired }: { active: boolean; visible: boolean; talking: boolean; onPreview: (caption: MotionCaption | null) => void; onAired: () => void }) {
  const [studio, setStudio] = useState<CohostStudio | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [notes, setNotes] = useState("");
  const [persona, setPersona] = useState("");
  const [voice, setVoice] = useState<CohostVoice>("male");
  const [speed, setSpeed] = useState(1);
  const [own, setOwn] = useState("");
  const [playing, setPlaying] = useState("");
  const loaded = useRef(false);
  /** Counts changes made here, so a refresh that started before one cannot put the old state back. */
  const version = useRef(0);
  const player = useRef<HTMLAudioElement | null>(null);

  const apply = useCallback((next: CohostStudio) => {
    setStudio(next);
    // Only the first read fills the form: a later one must not undo what is being typed.
    if (loaded.current) return;
    loaded.current = true;
    setNotes(next.settings.notes); setPersona(next.settings.persona); setVoice(next.settings.voice); setSpeed(next.settings.speed);
  }, []);

  const refresh = useCallback(async () => {
    const started = version.current;
    try {
      const response = await fetch(ENDPOINT, { cache: "no-store" });
      const reply = await response.json() as CohostStudio & { error?: string };
      if (started !== version.current) return;
      if (!response.ok) throw new Error(reply.error);
      apply(reply);
    } catch (failure) {
      if (started === version.current && !loaded.current) setError(failure instanceof Error && failure.message ? failure.message : "The co-host tools could not load.");
    }
  }, [apply]);

  useEffect(() => {
    if (!active) return;
    const first = window.setTimeout(() => void refresh(), 0);
    const poll = window.setInterval(() => { if (document.visibilityState === "visible") void refresh(); }, 5_000);
    return () => { window.clearTimeout(first); window.clearInterval(poll); };
  }, [active, refresh]);

  const stop = useCallback(() => {
    player.current?.pause();
    setPlaying("");
    onPreview(null);
  }, [onPreview]);
  useEffect(() => () => player.current?.pause(), []);

  const act: Act = async (key, body, url = ENDPOINT) => {
    if (busy) return null;
    setBusy(key);
    setError("");
    version.current += 1;
    try {
      const response = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const reply = await response.json() as CohostStudio & { error?: string };
      if (!response.ok) throw new Error(reply.error || "That did not go through. Try again.");
      apply(reply);
      return reply;
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "That did not go through. Try again.");
      return null;
    } finally {
      version.current += 1;
      setBusy("");
    }
  };

  const play = (line: CohostLine) => {
    if (!line.clip) return;
    const { url, ms } = line.clip;
    const audio = player.current ??= new Audio();
    audio.src = url;
    audio.onended = stop;
    audio.onerror = () => { stop(); setError("The voice clip could not be played. Try Preview Audio again."); };
    audio.onplaying = () => onPreview({ id: line.id, text: line.text, startsAt: Date.now() - audio.currentTime * 1000, audioUrl: url, durationMs: ms });
    setPlaying(line.id);
    audio.play().catch((failure) => {
      if (failure instanceof Error && failure.name === "AbortError") return;
      stop();
      if (failure instanceof Error && failure.name === "NotAllowedError") setError("The voice is ready. Press Preview Audio again to hear it.");
    });
  };

  if (!studio) return <p className={base.empty} role="status">{error || "Loading the co-host…"}</p>;

  const saved = studio.settings;
  const voiceChanged = voice !== saved.voice || speed !== saved.speed;
  const changed = notes.trim() !== saved.notes || persona.trim() !== saved.persona || voiceChanged;
  const ideas: { idea: CohostIdea; label: string; off?: string }[] = [
    { idea: "welcome", label: "Welcome Viewers" },
    { idea: "society", label: "Pitch SIR Society" },
    { idea: "gifter", label: "Thank Gifters", off: studio.topGifter ? undefined : "no gifts yet" },
    { idea: "milestone", label: studio.goalPercent ? `Gift Goal at ${studio.goalPercent}%` : "Gift Goal", off: studio.goalPercent ? undefined : "not started" },
  ];
  const generate = (key: string, body: Record<string, unknown>) => void act(key, { action: "generate", ...body });

  return (
    <div className={styles.brain}>
      {error ? <p className={base.problem} role="alert">{error}</p> : null}
      <div className={base.columns}>
        <div className={base.panel}>
          <div className={styles.head}>
            <h3>Voice</h3>
            <p className={styles.badge} data-on={Boolean(studio.voice)} role="status">{studio.voice ? "Voice Connected" : "Key Needed"}</p>
          </div>
          {!studio.voice ? <p className={motionStyles.note}>Add ELEVENLABS_API_KEY (recommended) or OPENAI_API_KEY in Vercel, then redeploy. Until then, lines go on air as captions with no voice.</p> : null}
          {studio.voice === "OpenAI" ? <p className={base.flag}>OpenAI closes this voice service on January 6, 2027. Add an ElevenLabs key to keep the voice after that.</p> : null}
          <label className={base.field}><span>Voice style</span><select value={voice} onChange={(event) => setVoice(event.target.value as CohostVoice)}>{COHOST_VOICES.map((entry) => <option key={entry.id} value={entry.id}>{entry.label}</option>)}</select></label>
          <label className={`${base.field} ${styles.speed}`}><span>Speaking speed <em>{speed === 1 ? "Normal" : `${Math.round(speed * 100)}%`}</em></span><input type="range" min={SPEED_MIN} max={SPEED_MAX} step={0.05} value={speed} onChange={(event) => setSpeed(Number(event.target.value))} /></label>
          <h3>Show Notes and Persona</h3>
          <label className={base.field}><span>Show notes <em>{notes.length}/{COHOST_NOTES_MAX}</em></span><textarea rows={6} value={notes} maxLength={COHOST_NOTES_MAX} onChange={(event) => setNotes(event.target.value)} placeholder="Tonight's topics, sponsor callouts, SIR Society perks" /></label>
          <label className={base.field}><span>Persona <em>{persona.length}/{COHOST_PERSONA_MAX}</em></span><textarea rows={2} value={persona} maxLength={COHOST_PERSONA_MAX} onChange={(event) => setPersona(event.target.value)} placeholder="How your co-host sounds, such as smooth, funny and a little bold" /></label>
          <div className={motionStyles.buttons}><button type="button" className={changed ? base.primary : base.secondary} disabled={Boolean(busy) || !changed} onClick={() => void act("settings", { action: "settings", notes, persona, voice, speed })}>{busy === "settings" ? "Saving…" : changed ? "Save Notes and Voice" : "Saved"}</button></div>
        </div>

        <div className={base.panel}>
          <div className={styles.head}>
            <h3>Make a line</h3>
            <p className={motionStyles.note}>AI {dollars(studio.spentDollars)} of {dollars(studio.limitDollars)} {studio.live ? "this show" : "today"}</p>
          </div>
          {!studio.writer ? <p className={motionStyles.note}>The AI writer is not connected here. You can still write your own lines below.</p> : null}
          <div className={styles.ideas} role="group" aria-label="Lines the AI can write">
            {ideas.map(({ idea, label, off }) => <button key={idea} type="button" className={base.secondary} disabled={Boolean(busy) || !studio.writer || Boolean(off)} onClick={() => generate(idea, { idea })}>{busy === idea ? <Loader2 className={styles.spin} aria-hidden="true" /> : <Sparkles aria-hidden="true" />}<span>{label}{off ? <small>{off}</small> : null}</span></button>)}
          </div>
          <h3>Answer from live chat</h3>
          <p className={motionStyles.note}>You write these answers. Members&apos; names and messages are never sent to the AI. A line that names a member goes on air as a caption, without the voice.</p>
          {studio.messages.length ? (
            <ul className={`${base.chat} ${styles.chat}`}>
              {studio.messages.map((message) => (
                <li key={message.id}>
                  <p><b>{message.author}</b><span>{message.body}</span></p>
                  <button type="button" disabled={Boolean(busy)} onClick={() => void act(`answer-${message.id}`, { action: "answer", messageId: message.id })} aria-label={`Write an answer to: ${message.body}`}>{busy === `answer-${message.id}` ? <Loader2 className={styles.spin} aria-hidden="true" /> : <Plus aria-hidden="true" />}Answer</button>
                </li>
              ))}
            </ul>
          ) : <p className={base.empty}>{studio.live ? "No new chat messages yet." : "Chat messages appear here when you're live."}</p>}
          <form className={base.ask} onSubmit={(event) => { event.preventDefault(); if (tidy(own)) void act("write", { action: "write", text: own }).then((done) => { if (done) setOwn(""); }); }}>
            <label className={base.field}><span>Write your own line</span><input value={own} maxLength={COHOST_LINE_MAX} onChange={(event) => setOwn(event.target.value)} /></label>
            <button type="submit" className={base.secondary} disabled={Boolean(busy) || !tidy(own)}><Plus aria-hidden="true" />Add</button>
          </form>
        </div>
      </div>

      <div className={base.panel}>
        <div className={styles.head}>
          <h3>Waiting for your approval <small>{studio.lines.filter((line) => !line.airedAt).length}</small></h3>
          <p className={motionStyles.note}>{visible ? "Nothing is said until you press Put On Air." : "Put the co-host on screen first. Then you can put a line on air."}</p>
        </div>
        {studio.lines.length ? (
          <ul className={`${base.queue} ${styles.lines}`}>
            {studio.lines.map((line) => <Line key={line.id} line={line} studio={studio} voice={voice} speed={speed} visible={visible} talking={talking} busy={busy} playing={playing === line.id} act={act} onPlay={play} onStop={stop} onAired={onAired} />)}
          </ul>
        ) : <p className={base.empty}>No lines yet. Make one above.</p>}
      </div>
    </div>
  );
}
