"use client";

import { useEffect, useId, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { MessageCircleQuestion, PartyPopper, Sparkles } from "lucide-react";
import {
  captionEndsAt, formatTimer, isSpeaking, loopTurn, MOMENT_FRESH_MS, REACTION_MS, STINGER_MS, timerRemaining, wordsReached,
  type BroadcastMotion as Motion, type MotionCaption, type MotionCohost, type MotionReaction, type MotionStinger, type MotionTimer,
} from "@/lib/owner/broadcast-motion";
import type { GraphicsRenderModel } from "@/lib/owner/graphics-data-plane";
import CohostSound from "./CohostSound";
import styles from "./BroadcastMotion.module.css";

const TICK_MS = 250;
/** How long a rotated graphic takes to leave, while the next one comes in. */
const LOOP_SWAP_MS = 700;
const CROWN = "/assets/sir-network-gold-crown-logo.webp";
const CONFETTI = Array.from({ length: 26 }, (_, index) => index);
const isVideo = (url: string) => /\.(mp4|webm)(\?|#|$)/i.test(url);

/** The server's clock, kept from the first read so a slower read does not make a timer jump. */
function useServerNow(serverNow: number) {
  const offset = useRef<number | null>(null);
  const [now, setNow] = useState(serverNow);
  useEffect(() => {
    const next = serverNow - Date.now();
    if (offset.current === null || Math.abs(next - offset.current) > 1_500) offset.current = next;
  }, [serverNow]);
  useEffect(() => {
    const tick = () => setNow(Date.now() + (offset.current ?? 0));
    tick();
    const timer = window.setInterval(tick, TICK_MS);
    return () => window.clearInterval(timer);
  }, []);
  return now;
}

/** Plays a one-off once, from when this screen first hears of it, and to its end even after the server stops sending it. */
function useMoment<T extends { id: string; at: number }>(moment: T | null, serverNow: number, length: (moment: T) => number) {
  const seen = useRef("");
  const [playing, setPlaying] = useState<T | null>(null);
  const ms = useRef(length);
  useEffect(() => {
    if (!moment || moment.id === seen.current || serverNow - moment.at > MOMENT_FRESH_MS) return;
    seen.current = moment.id;
    setPlaying(moment);
  }, [moment, serverNow]);
  useEffect(() => {
    if (!playing) return;
    const timer = window.setTimeout(() => setPlaying(null), ms.current(playing));
    return () => window.clearTimeout(timer);
  }, [playing]);
  return playing;
}

export function TimerRing({ timer, now }: { timer: MotionTimer; now: number }) {
  const gold = useId();
  const left = timerRemaining(timer, now);
  if (!left && timer.autoHide) return null;
  const share = Math.min(1, left / (timer.totalSeconds * 1000));
  return (
    <div className={styles.timer} data-position={timer.position} data-ending={left <= 10_000} role="timer" aria-label={timer.label || "Timer"}>
      <div className={styles.dial}>
        <svg viewBox="0 0 100 100" aria-hidden="true">
          <defs><linearGradient id={gold} x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#f6e3a8" /><stop offset=".28" stopColor="#b98a34" /><stop offset=".5" stopColor="#f0d589" /><stop offset=".74" stopColor="#8f6724" /><stop offset="1" stopColor="#e6c673" /></linearGradient></defs>
          <circle className={styles.track} cx="50" cy="50" r="44" />
          <circle className={styles.ring} cx="50" cy="50" r="44" stroke={`url(#${gold})`} pathLength={1} strokeDasharray="1 1" strokeDashoffset={1 - share} />
        </svg>
        <time>{formatTimer(left)}</time>
      </div>
      {timer.label ? <p>{timer.label}</p> : null}
    </div>
  );
}

function Stinger({ stinger }: { stinger: MotionStinger }) {
  if (stinger.kind === "sweep") return <div className={styles.sweep} aria-hidden="true"><i /></div>;
  if (stinger.kind === "breaking") {
    return <div className={styles.breaking} data-font={stinger.font} role="status"><b>Breaking</b><div><p>{stinger.headline}</p>{stinger.detail ? <p>{stinger.detail}</p> : null}</div></div>;
  }
  return (
    <div className={styles.milestone} role="status">
      <div className={styles.confetti} aria-hidden="true">{CONFETTI.map((index) => <i key={index} style={{ left: `${(index * 37) % 100}%`, animationDelay: `${(index * 13) % 17 / 10}s`, animationDuration: `${2.8 + (index * 7) % 13 / 10}s` }} />)}</div>
      <p>{stinger.headline}</p>
      {stinger.detail ? <p>{stinger.detail}</p> : null}
    </div>
  );
}

const REACTION_ICONS = { thinking: MessageCircleQuestion, answering: Sparkles, celebrating: PartyPopper };

function Caption({ caption, now }: { caption: MotionCaption; now: number }) {
  if (now < caption.startsAt || now >= captionEndsAt(caption)) return null;
  const reached = wordsReached(caption, now);
  return <p className={styles.caption}>{caption.text.split(" ").map((word, index) => <i key={index} data-said={index < reached}>{word} </i>)}</p>;
}

/** The talking picture or video, over the idle one. A video starts with the voice, so a lip-synced clip lines up with it. */
function Talking({ url, speaking, intoMs }: { url: string; speaking: boolean; intoMs: number }) {
  const video = useRef<HTMLVideoElement>(null);
  const into = useRef(intoMs);
  useEffect(() => { into.current = intoMs; }, [intoMs]);
  useEffect(() => {
    const element = video.current;
    if (!element) return;
    if (speaking) {
      const late = into.current / 1000;
      element.currentTime = late > 0.6 && Number.isFinite(element.duration) ? late % element.duration : 0;
      void element.play().catch(() => undefined);
      return;
    }
    // Keeps moving until it has faded out.
    const timer = window.setTimeout(() => element.pause(), 400);
    return () => window.clearTimeout(timer);
  }, [speaking]);
  return isVideo(url)
    ? <video ref={video} className={styles.talking} src={url} muted loop playsInline preload="auto" aria-hidden="true" />
    // eslint-disable-next-line @next/next/no-img-element
    : <img className={styles.talking} src={url} alt="" draggable={false} />;
}

function Cohost({ cohost, caption, reaction, now, soundOn }: { cohost: MotionCohost; caption: MotionCaption | null; reaction: MotionReaction | null; now: number; soundOn?: boolean }) {
  const Icon = reaction ? REACTION_ICONS[reaction.kind] : null;
  const speaking = isSpeaking(caption, now);
  const voiced = Boolean(caption?.audioUrl);
  // The sound controls come with the first spoken line and stay, so a co-host without a voice never shows them.
  const [heard, setHeard] = useState(false);
  if (voiced && !heard) setHeard(true);
  return (
    <div className={styles.cohost} data-layout={cohost.layout} data-reaction={reaction?.kind} data-speaking={speaking}>
      <div className={styles.frame}>
        {cohost.mediaUrl && isVideo(cohost.mediaUrl)
          ? <video src={cohost.mediaUrl} autoPlay muted loop playsInline aria-hidden="true" />
          // eslint-disable-next-line @next/next/no-img-element
          : <img src={cohost.mediaUrl ?? CROWN} alt="" data-crown={!cohost.mediaUrl} draggable={false} />}
        {cohost.speakingUrl ? <Talking key={cohost.speakingUrl} url={cohost.speakingUrl} speaking={speaking} intoMs={caption ? now - caption.startsAt : 0} /> : null}
        {Icon && reaction ? <div className={styles.reaction} key={reaction.id}><Icon aria-hidden="true" /></div> : null}
        <p className={styles.name}><b>{cohost.name}</b> AI co-host</p>
        {speaking ? <div className={styles.bars} aria-hidden="true"><i /><i /><i /></div> : null}
      </div>
      {soundOn !== undefined && heard ? <CohostSound name={cohost.name} caption={caption} now={now} soundOn={soundOn} /> : null}
      {caption ? <Caption caption={caption} now={now} /> : null}
    </div>
  );
}

/** Drawn inside GraphicsRenderer, over the picture. `renderGraphic` draws a saved graphic the usual way. The co-host is
    heard only where `soundOn` is given: viewers' screens, never the studio or the host's monitor. */
export default function BroadcastMotion({ motion, active, phone, soundOn, renderGraphic }: { motion: Motion; phone: boolean; soundOn?: boolean; active: GraphicsRenderModel[]; renderGraphic: (graphic: GraphicsRenderModel) => ReactNode }) {
  const now = useServerNow(motion.now);
  const stinger = useMoment(motion.stinger, motion.now, (moment) => STINGER_MS[moment.kind]);
  const reaction = useMoment(motion.reaction, motion.now, () => REACTION_MS);
  const { loop, timer, cohost, caption } = motion;

  let rotation: ReactNode = null;
  if (loop) {
    const { turn, intoMs } = loopTurn(loop, now);
    const several = loop.graphics.length > 1;
    // A graphic put on air by hand has its place on screen: the loop gives way to it.
    const free = (graphic: GraphicsRenderModel) => !active.some((other) => other.id === graphic.id || other.layoutMode === graphic.layoutMode);
    const at = (index: number) => loop.graphics[index % loop.graphics.length];
    const shown = [{ turn, graphic: at(turn), leaving: false }];
    if (several && turn > 0 && intoMs < LOOP_SWAP_MS && loop.pausedAt == null) shown.unshift({ turn: turn - 1, graphic: at(turn - 1), leaving: true });
    rotation = shown.filter((entry) => free(entry.graphic)).map((entry) => (
      <div key={several ? entry.turn : entry.graphic.id} className={styles.loop} data-leaving={entry.leaving} style={{ zIndex: entry.graphic.zIndex } as CSSProperties}>{renderGraphic(entry.graphic)}</div>
    ));
  }

  return (
    <>
      {rotation}
      {cohost || timer || stinger ? (
        <div className={`${styles.stage} ${phone ? styles.phone : ""}`}>
          {cohost ? <Cohost cohost={cohost} caption={caption} reaction={reaction} now={now} soundOn={soundOn} /> : null}
          {timer ? <TimerRing timer={timer} now={now} /> : null}
          {stinger ? <Stinger key={stinger.id} stinger={stinger} /> : null}
        </div>
      ) : null}
    </>
  );
}
