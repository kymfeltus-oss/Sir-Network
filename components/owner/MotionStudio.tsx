"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowDown, ArrowUp, Upload } from "lucide-react";
import {
  CAPTION_LEAD_MS, CAPTION_MAX, COHOST_NAME_MAX, formatTimer, LOOP_INTERVALS, loopTurn, STINGER_DETAIL_MAX, STINGER_HEADLINE_MAX, STINGER_MS, TIMER_LABEL_MAX, TIMER_MAX_SECONDS, timerRemaining,
  captionEndsAt, isSpeaking,
  type AlertFont, type BroadcastMotion, type CohostLayout, type MotionCaption, type MotionStinger, type MotionStudioState, type ReactionKind, type StingerKind, type TimerPosition,
} from "@/lib/owner/broadcast-motion";
import type { GraphicsRenderModel, OwnerGraphicsTheme } from "@/lib/owner/graphics-data-plane";
import { uploadGraphicsAsset } from "@/lib/owner/graphics-assets";
import CohostBrain from "./CohostBrain";
import ScaledGraphics from "./ScaledGraphics";
import base from "./PromptReactor.module.css";
import styles from "./MotionStudio.module.css";

const ENDPOINT = "/api/owner/graphics/motion";
const SECTIONS = [{ id: "timer", label: "Timer" }, { id: "loop", label: "Loop" }, { id: "stinger", label: "Stingers" }, { id: "cohost", label: "AI Co-Host" }] as const;
type Section = (typeof SECTIONS)[number]["id"];
const TIMER_IDEAS = [{ label: "Flash Drop", minutes: 5 }, { label: "Q&A Round", minutes: 10 }, { label: "Back In", minutes: 2 }];
const STINGERS: { kind: StingerKind; label: string; about: string }[] = [
  { kind: "sweep", label: "Gold Light Sweep", about: "A gold light passes over the picture." },
  { kind: "breaking", label: "Breaking Alert", about: "A banner with your headline across the picture." },
  { kind: "milestone", label: "Milestone Celebration", about: "A big moment with gold confetti." },
];

type Reply = { state?: MotionStudioState; loopable?: GraphicsRenderModel[]; theme?: OwnerGraphicsTheme | null; error?: string };
type Send = (body: Record<string, unknown>) => Promise<boolean>;
type SectionProps = { state: MotionStudioState; now: number; busy: boolean; send: Send; preview: (motion: Partial<BroadcastMotion> | null) => ReactNode };

const EMPTY = { timer: null, loop: null, stinger: null, cohost: null, caption: null, reaction: null };

function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className={base.field}><span>{label}</span>{children}</label>;
}

function Choice<T extends string | number>({ label, options, value, onChange }: { label: string; options: { value: T; label: string }[]; value: T; onChange: (value: T) => void }) {
  return <div className={styles.choice} role="group" aria-label={label}>{options.map((option) => <button key={option.value} type="button" aria-pressed={option.value === value} onClick={() => onChange(option.value)}>{option.label}</button>)}</div>;
}

function Check({ checked, onChange, disabled, children }: { checked: boolean; onChange: (checked: boolean) => void; disabled?: boolean; children: ReactNode }) {
  return <label className={styles.check}><input type="checkbox" checked={checked} disabled={disabled} onChange={(event) => onChange(event.target.checked)} />{children}</label>;
}

/** What this part is doing on viewers' screens, with its controls. */
function OnScreen({ text, detail, children }: { text: string; detail?: string; children: ReactNode }) {
  return <div className={base.onAir}><div><b>{text}</b>{detail ? <p>{detail}</p> : null}</div><div className={styles.buttons}>{children}</div></div>;
}

function TimerSection({ state, now, busy, send, preview }: SectionProps) {
  const [label, setLabel] = useState("Flash Drop");
  const [minutes, setMinutes] = useState("5");
  const [seconds, setSeconds] = useState("0");
  const [autoHide, setAutoHide] = useState(true);
  const [position, setPosition] = useState<TimerPosition>("top");
  const total = Math.trunc(Number(minutes) || 0) * 60 + Math.trunc(Number(seconds) || 0);
  const ready = total >= 5 && total <= TIMER_MAX_SECONDS;
  const running = state.timer;
  const left = running ? timerRemaining(running, now) : 0;
  const shown = running && (left || !running.autoHide) ? running : null;
  return (
    <div className={styles.columns}>
      <form className={base.panel} onSubmit={(event) => { event.preventDefault(); void send({ action: "timer.start", label, seconds: total, autoHide, position }); }}>
        <div className={styles.ideas} role="group" aria-label="Quick timers">{TIMER_IDEAS.map((idea) => <button key={idea.label} type="button" onClick={() => { setLabel(idea.label); setMinutes(String(idea.minutes)); setSeconds("0"); }}>{idea.label}</button>)}</div>
        <Field label="Label"><input value={label} maxLength={TIMER_LABEL_MAX} onChange={(event) => setLabel(event.target.value)} /></Field>
        <div className={styles.pair}>
          <Field label="Minutes"><input type="number" inputMode="numeric" min={0} max={360} value={minutes} onChange={(event) => setMinutes(event.target.value)} /></Field>
          <Field label="Seconds"><input type="number" inputMode="numeric" min={0} max={59} value={seconds} onChange={(event) => setSeconds(event.target.value)} /></Field>
        </div>
        <Choice label="Position" value={position} onChange={setPosition} options={[{ value: "top", label: "Top" }, { value: "center", label: "Large, center" }]} />
        <Check checked={autoHide} onChange={setAutoHide}>Hide when it reaches zero</Check>
        <button type="submit" className={base.primary} disabled={busy || !ready}>{shown ? "Replace Timer" : "Start Timer"}</button>
      </form>
      <div className={styles.side}>
        {shown ? (
          <OnScreen text={`${formatTimer(left)}${shown.remainingMs != null ? ", paused" : left ? "" : ", finished"}`} detail={shown.label}>
            {left ? <button type="button" disabled={busy} onClick={() => void send({ action: shown.remainingMs != null ? "timer.resume" : "timer.pause" })}>{shown.remainingMs != null ? "Resume" : "Pause"}</button> : null}
            {left ? <button type="button" disabled={busy} onClick={() => void send({ action: "timer.add" })}>Add 1 Minute</button> : null}
            <button type="button" disabled={busy} onClick={() => void send({ action: "timer.clear" })}>Remove</button>
          </OnScreen>
        ) : null}
        {preview({ timer: { label, totalSeconds: Math.max(5, total), endsAt: 0, remainingMs: Math.max(5, total) * 720, autoHide: false, position } })}
      </div>
    </div>
  );
}

function LoopSection({ state, now, busy, send, preview, loopable }: SectionProps & { loopable: GraphicsRenderModel[] }) {
  const [picked, setPicked] = useState<string[]>(state.loopSettings?.presetIds ?? []);
  const [interval, setInterval] = useState(state.loopSettings?.intervalSeconds ?? 30);
  const chosen = picked.flatMap((id) => loopable.find((graphic) => graphic.id === id) ?? []);
  const move = (index: number, by: number) => setPicked(() => { const ids = chosen.map((graphic) => graphic.id); [ids[index], ids[index + by]] = [ids[index + by], ids[index]]; return ids; });
  const { loop } = state;
  const current = loop ? loop.graphics[loopTurn(loop, now).turn % loop.graphics.length] : null;
  const [startedAt] = useState(() => Date.now());
  return (
    <div className={styles.columns}>
      <div className={base.panel}>
        <h3>Graphics to rotate</h3>
        {loopable.length ? (
          <ul className={styles.picks}>
            {[...chosen, ...loopable.filter((graphic) => !picked.includes(graphic.id))].map((graphic) => {
              const index = chosen.findIndex((entry) => entry.id === graphic.id);
              return (
                <li key={graphic.id}>
                  <Check checked={index >= 0} onChange={(on) => setPicked(on ? [...chosen.map((entry) => entry.id), graphic.id] : picked.filter((id) => id !== graphic.id))}><span>{graphic.primaryText}{graphic.secondaryText ? <small>{graphic.secondaryText}</small> : null}</span></Check>
                  {index >= 0 && chosen.length > 1 ? <div>
                    <button type="button" disabled={!index} onClick={() => move(index, -1)} aria-label={`Move ${graphic.primaryText} earlier`}><ArrowUp aria-hidden="true" /></button>
                    <button type="button" disabled={index === chosen.length - 1} onClick={() => move(index, 1)} aria-label={`Move ${graphic.primaryText} later`}><ArrowDown aria-hidden="true" /></button>
                  </div> : null}
                </li>
              );
            })}
          </ul>
        ) : <p className={base.empty}>Save some graphics in Build Graphics first, such as your social handles, a SIR Society promo and a sponsor bug.</p>}
        <Choice label="Change every" value={interval} onChange={setInterval} options={LOOP_INTERVALS.map((value) => ({ value, label: `${value} sec` }))} />
        <p className={styles.note}>Full-screen graphics and videos can&apos;t be in a loop. The loop steps aside while you show the same kind of graphic by hand.</p>
        <button type="button" className={base.primary} disabled={busy || chosen.length < 2} onClick={() => void send({ action: "loop.start", presetIds: chosen.map((graphic) => graphic.id), intervalSeconds: interval })}>{loop ? "Restart With These" : "Start Loop"}</button>
      </div>
      <div className={styles.side}>
        {loop && current ? (
          <OnScreen text={loop.pausedAt != null ? "Loop paused" : `Loop running, every ${loop.intervalSeconds} seconds`} detail={current.primaryText}>
            <button type="button" disabled={busy} onClick={() => void send({ action: loop.pausedAt != null ? "loop.resume" : "loop.pause" })}>{loop.pausedAt != null ? "Resume Loop" : "Pause Loop"}</button>
            <button type="button" disabled={busy} onClick={() => void send({ action: "loop.stop" })}>Stop Loop</button>
          </OnScreen>
        ) : null}
        {/* Sped up, so the change from one to the next can be seen. */}
        {preview({ loop: chosen.length ? { graphics: chosen, intervalSeconds: 4, startedAt, pausedAt: null } : null })}
        {chosen.length > 1 ? <p className={styles.note}>The preview changes every 4 seconds.</p> : null}
      </div>
    </div>
  );
}

function StingerSection({ state, busy, send, preview }: SectionProps) {
  const [kind, setKind] = useState<StingerKind>("sweep");
  const [headline, setHeadline] = useState("");
  const [detail, setDetail] = useState("");
  const [font, setFont] = useState<AlertFont>("gold");
  const [trial, setTrial] = useState<MotionStinger | null>(null);
  const [sent, setSent] = useState(false);
  const auto = state.auto;
  const ready = kind === "sweep" || Boolean(headline.trim());
  useEffect(() => {
    if (!sent) return;
    const timer = window.setTimeout(() => setSent(false), STINGER_MS[kind] + 5_000);
    return () => window.clearTimeout(timer);
  }, [sent, kind]);
  return (
    <div className={styles.columns}>
      <div className={base.panel}>
        <div className={styles.stingers} role="group" aria-label="Stinger">{STINGERS.map((entry) => <button key={entry.kind} type="button" aria-pressed={entry.kind === kind} onClick={() => setKind(entry.kind)}><b>{entry.label}</b>{entry.about}</button>)}</div>
        {kind !== "sweep" ? <>
          <Field label="Headline"><input value={headline} maxLength={STINGER_HEADLINE_MAX} onChange={(event) => setHeadline(event.target.value)} /></Field>
          <Field label="Second line (optional)"><input value={detail} maxLength={STINGER_DETAIL_MAX} onChange={(event) => setDetail(event.target.value)} /></Field>
        </> : null}
        {kind === "breaking" ? <Choice label="Alert font" value={font} onChange={setFont} options={[{ value: "gold", label: "Gold and White" }, { value: "red", label: "Red Font" }]} /> : null}
        <div className={styles.buttons}>
          <button type="button" className={base.secondary} disabled={!ready} onClick={() => setTrial({ id: crypto.randomUUID(), kind, headline, detail, font, at: Date.now() })}>Preview</button>
          <button type="button" className={base.primary} disabled={busy || sent || !ready} onClick={() => void send({ action: "stinger.play", kind, headline, detail, font }).then((ok) => { if (ok) setSent(true); })}>{sent ? "Playing…" : "Play On Air"}</button>
        </div>
        <h3>Play by themselves</h3>
        <Check checked={auto.milestone} disabled={busy} onChange={(milestone) => void send({ action: "auto", ...auto, milestone })}>Celebrate when gifts reach 25%, 50% and 100% of the goal</Check>
        <Check checked={auto.reactor} disabled={busy} onChange={(reactor) => void send({ action: "auto", ...auto, reactor })}>Gold sweep when a Prompt Reactor answer goes on air</Check>
      </div>
      <div className={styles.side}>{preview({ stinger: trial })}</div>
    </div>
  );
}

function MediaField({ label, value, onChange, onProblem }: { label: string; value: string; onChange: (url: string) => void; onProblem: (problem: string) => void }) {
  const [uploading, setUploading] = useState(false);
  const upload = async (file: File | undefined) => {
    if (!file) return;
    setUploading(true);
    onProblem("");
    try {
      onChange(await uploadGraphicsAsset(file, file.type.startsWith("video/") ? "roll-in-video" : "custom-graphic"));
    } catch (error) {
      onProblem(error instanceof Error && error.message ? error.message : "That file did not upload.");
    } finally {
      setUploading(false);
    }
  };
  return <>
    <Field label={label}><input value={value} onChange={(event) => onChange(event.target.value)} placeholder="https://…" /></Field>
    <label className={`${base.secondary} ${styles.upload}`} aria-disabled={uploading}><Upload aria-hidden="true" />{uploading ? "Uploading…" : "Upload Picture or Video"}<input type="file" accept="image/png,image/jpeg,image/webp,video/mp4,video/webm" disabled={uploading} aria-label={`Upload: ${label}`} onChange={(event) => { void upload(event.target.files?.[0]); event.target.value = ""; }} /></label>
  </>;
}

function CohostSection({ state, now, busy, send, preview, active, refresh }: SectionProps & { active: boolean; refresh: () => Promise<void> }) {
  const saved = state.cohostSettings;
  const [name, setName] = useState(saved.name);
  const [mediaUrl, setMediaUrl] = useState(saved.mediaUrl ?? "");
  const [layout, setLayout] = useState<CohostLayout>(saved.layout);
  const [quick, setQuick] = useState("");
  const [speakingUrl, setSpeakingUrl] = useState(saved.speakingUrl ?? "");
  const [problem, setProblem] = useState("");
  const [trial, setTrial] = useState<{ caption?: MotionCaption; reaction?: { id: string; kind: ReactionKind; at: number } }>({});
  const visible = saved.visible;
  const changed = name.trim() !== saved.name || (mediaUrl.trim() || null) !== saved.mediaUrl || (speakingUrl.trim() || null) !== (saved.speakingUrl ?? null) || layout !== saved.layout;
  const save = (show: boolean) => void send({ action: "cohost.save", visible: show, name, mediaUrl, speakingUrl, layout });
  const caption = state.caption && now < captionEndsAt(state.caption) ? state.caption : null;
  const wait = caption ? caption.startsAt - now : 0;
  const showLine = useCallback((line: MotionCaption | null) => setTrial((current) => ({ ...current, caption: line ?? undefined })), []);

  return <>
    <div className={styles.columns}>
      <div className={base.panel}>
        <Field label="Name"><input value={name} maxLength={COHOST_NAME_MAX} onChange={(event) => setName(event.target.value)} /></Field>
        <MediaField label="While listening: picture or silent looping video (the crown shows if empty)" value={mediaUrl} onChange={setMediaUrl} onProblem={setProblem} />
        <MediaField label="While talking: looping or lip-synced video (optional)" value={speakingUrl} onChange={setSpeakingUrl} onProblem={setProblem} />
        {problem ? <p className={base.problem} role="alert">{problem}</p> : null}
        <Choice label="Framing" value={layout} onChange={setLayout} options={[{ value: "corner", label: "Corner" }, { value: "split", label: "Split screen" }]} />
        <Check checked={state.auto.cohost} disabled={busy} onChange={(cohost) => void send({ action: "auto", ...state.auto, cohost })}>React to questions you add or answer in the Prompt Reactor, and to gift milestones</Check>
        <div className={styles.buttons}>
          {visible && changed ? <button type="button" className={base.secondary} disabled={busy} onClick={() => save(true)}>Update On Screen</button> : null}
          {!visible && changed ? <button type="button" className={base.secondary} disabled={busy} onClick={() => save(false)}>Save</button> : null}
          <button type="button" className={base.primary} disabled={busy} onClick={() => save(!visible)}>{visible ? "Take Off Screen" : "Put On Screen"}</button>
        </div>
      </div>
      <div className={styles.side}>
        {visible ? <OnScreen text={`${saved.name} is on screen`} detail={caption ? wait > 0 ? `${caption.audioUrl ? "Starts talking" : "Caption starts"} in ${Math.ceil(wait / 1000)}` : `${isSpeaking(caption, now) ? "Talking now: " : ""}${caption.text}` : undefined}>
          {caption ? <button type="button" disabled={busy} onClick={() => void send({ action: "cohost.quiet" })}>{caption.audioUrl ? "Stop Talking" : "Stop Caption"}</button> : null}
        </OnScreen> : null}
        {preview({ cohost: { visible: true, name: name || "SIR. AI", mediaUrl: mediaUrl.trim() || null, speakingUrl: speakingUrl.trim() || null, layout }, caption: trial.caption ?? null, reaction: trial.reaction ?? null })}
        <div className={styles.buttons}>
          {(["thinking", "answering", "celebrating"] as const).map((kind) => <button key={kind} type="button" className={base.secondary} onClick={() => setTrial((current) => ({ ...current, reaction: { id: crypto.randomUUID(), kind, at: Date.now() } }))}>{kind === "thinking" ? "Preview Question" : kind === "answering" ? "Preview Answer" : "Preview Cheer"}</button>)}
        </div>
        <Field label={`Quick caption, no voice (${quick.length}/${CAPTION_MAX})`}><textarea rows={2} value={quick} maxLength={CAPTION_MAX} onChange={(event) => setQuick(event.target.value)} placeholder="Words on screen only" /></Field>
        <div className={styles.buttons}>
          <button type="button" className={base.secondary} disabled={!quick.trim()} onClick={() => setTrial((current) => ({ ...current, caption: { id: crypto.randomUUID(), text: quick.trim().replace(/\s+/g, " "), startsAt: Date.now() } }))}>Preview Caption</button>
          <button type="button" className={base.primary} disabled={busy || !visible || !quick.trim()} onClick={() => void send({ action: "cohost.caption", text: quick }).then((ok) => { if (ok) setQuick(""); })}>Send Caption</button>
        </div>
        <p className={styles.note}>Captions and spoken lines start {CAPTION_LEAD_MS / 1000} seconds after you send them, so every viewer gets them together.</p>
      </div>
    </div>
    <CohostBrain active={active} visible={visible} talking={Boolean(caption)} onPreview={showLine} onAired={() => void refresh()} />
  </>;
}

export default function MotionStudio({ active }: { active: boolean }) {
  const [state, setState] = useState<MotionStudioState | null>(null);
  const [loopable, setLoopable] = useState<GraphicsRenderModel[]>([]);
  const [theme, setTheme] = useState<OwnerGraphicsTheme | null>(null);
  const [section, setSection] = useState<Section>("timer");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(0);
  const offset = useRef(0);
  /** Counts changes made here, so a refresh that started before one cannot put the old state back. */
  const version = useRef(0);

  const apply = useCallback((reply: Reply) => {
    if (!reply.state) return;
    offset.current = reply.state.now - Date.now();
    setNow(reply.state.now);
    setState(reply.state);
    setLoopable(reply.loopable ?? []);
    setTheme(reply.theme ?? null);
    setError("");
  }, []);

  const refresh = useCallback(async () => {
    const started = version.current;
    try {
      const response = await fetch(ENDPOINT, { cache: "no-store" });
      const reply = await response.json() as Reply;
      if (started !== version.current) return;
      if (!response.ok) throw new Error(reply.error);
      apply(reply);
    } catch (failure) {
      if (started === version.current) setError(failure instanceof Error && failure.message ? failure.message : "Show Motion could not load.");
    }
  }, [apply]);

  useEffect(() => {
    if (!active) return;
    const first = window.setTimeout(() => void refresh(), 0);
    const poll = window.setInterval(() => { if (document.visibilityState === "visible") void refresh(); }, 5_000);
    const clock = window.setInterval(() => setNow(Date.now() + offset.current), 500);
    return () => { window.clearTimeout(first); window.clearInterval(poll); window.clearInterval(clock); };
  }, [active, refresh]);

  const send: Send = async (body) => {
    if (busy) return false;
    setBusy(true);
    version.current += 1;
    try {
      const response = await fetch(ENDPOINT, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const reply = await response.json() as Reply;
      if (!response.ok) throw new Error(reply.error || "That did not save. Try again.");
      apply(reply);
      return true;
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "That did not save. Try again.");
      return false;
    } finally {
      version.current += 1;
      setBusy(false);
    }
  };

  if (!state) return <section className={base.root}><p className={base.empty} role="status">{error || "Loading Show Motion…"}</p></section>;

  // Previews run on this computer's clock and never reach viewers.
  const preview = (motion: Partial<BroadcastMotion> | null) => <div className={styles.preview} aria-label="Preview, only you see this"><ScaledGraphics graphics={[]} theme={theme} motion={{ ...EMPTY, ...motion, now: Date.now() }} /></div>;
  const on: Record<Section, boolean> = { timer: Boolean(state.timer && (timerRemaining(state.timer, now) || !state.timer.autoHide)), loop: Boolean(state.loop), stinger: false, cohost: state.cohostSettings.visible };
  const props = { state, now, busy, send, preview };

  return (
    <section className={base.root} aria-labelledby="motion-title">
      <header className={base.head}>
        <div>
          <h2 id="motion-title" className="font-headline">Show Motion</h2>
          <p>Timers, rotating graphics, stingers and your AI co-host. Only you see the preview picture.</p>
        </div>
        <div className={base.status}><p data-on={state.live}>{state.live ? "You're live. Changes reach viewers within about 5 seconds." : "You're off air. Anything you start shows once you go live."}</p></div>
      </header>
      <div className={styles.sections} role="group" aria-label="Show Motion sections">
        {SECTIONS.map(({ id, label }) => <button key={id} type="button" aria-pressed={section === id} onClick={() => setSection(id)}>{label}{on[id] ? <small>On</small> : null}</button>)}
      </div>
      {error ? <p className={base.problem} role="alert">{error}</p> : null}
      <div hidden={section !== "timer"}><TimerSection {...props} /></div>
      <div hidden={section !== "loop"}><LoopSection {...props} loopable={loopable} /></div>
      <div hidden={section !== "stinger"}><StingerSection {...props} /></div>
      <div hidden={section !== "cohost"}><CohostSection {...props} active={active && section === "cohost"} refresh={refresh} /></div>
    </section>
  );
}
