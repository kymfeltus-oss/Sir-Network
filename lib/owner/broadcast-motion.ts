import type { GraphicsRenderModel } from "@/lib/owner/graphics-data-plane";

/* Timers, rotation loops, stingers and the co-host: shapes and timing shared by the server, the studio and the live
   room. Every time is the server's clock in milliseconds; what is on screen is worked out from it, so all viewers see
   the same thing without the server or the owner's browser having to drive it. */

export const TIMER_LABEL_MAX = 32;
export const TIMER_MAX_SECONDS = 6 * 3600;
export const TIMER_POSITIONS = ["top", "center"] as const;
export type TimerPosition = (typeof TIMER_POSITIONS)[number];
export type MotionTimer = {
  label: string;
  totalSeconds: number;
  /** When it reaches zero. While paused, remainingMs says what is left instead. */
  endsAt: number;
  remainingMs: number | null;
  autoHide: boolean;
  position: TimerPosition;
};

export const LOOP_INTERVALS = [30, 45, 60];
export const LOOP_MAX_PRESETS = 12;
export type LoopSettings = { presetIds: string[]; intervalSeconds: number; startedAt: number; pausedAt: number | null };
export type MotionLoop = Omit<LoopSettings, "presetIds"> & { graphics: GraphicsRenderModel[] };

export const STINGER_KINDS = ["sweep", "breaking", "milestone"] as const;
export type StingerKind = (typeof STINGER_KINDS)[number];
export const STINGER_MS: Record<StingerKind, number> = { sweep: 2_000, breaking: 7_000, milestone: 7_000 };
export const STINGER_HEADLINE_MAX = 60;
export const STINGER_DETAIL_MAX = 80;
export const ALERT_FONTS = ["gold", "red"] as const;
export type AlertFont = (typeof ALERT_FONTS)[number];
/** `font` is for the breaking alert; without it the alert is gold and white. */
export type MotionStinger = { id: string; kind: StingerKind; headline: string; detail: string; font?: AlertFont; at: number };
/** A stinger or reaction older than this is not played: the viewer arrived after it. Longer than one graphics read. */
export const MOMENT_FRESH_MS = 12_000;

export const COHOST_LAYOUTS = ["corner", "split"] as const;
export type CohostLayout = (typeof COHOST_LAYOUTS)[number];
export const COHOST_NAME_MAX = 28;
export const CAPTION_MAX = 160;
/** `mediaUrl` shows while it listens and `speakingUrl`, when there is one, while its voice is playing. */
export type MotionCohost = { visible: boolean; name: string; mediaUrl: string | null; speakingUrl?: string | null; layout: CohostLayout };
/** Starts a little after it is sent, so every viewer has it by then and reads the same word at the same time. */
/** With `audioUrl` it is spoken: the clip starts at `startsAt` and lasts `durationMs`. */
export type MotionCaption = { id: string; text: string; startsAt: number; audioUrl?: string; durationMs?: number };
export const CAPTION_LEAD_MS = 6_000;
export const CAPTION_WORD_MS = 380;
export type ReactionKind = "thinking" | "answering" | "celebrating";
export const REACTION_MS = 5_000;
export type MotionReaction = { id: string; kind: ReactionKind; at: number };

export type MotionAuto = { milestone: boolean; reactor: boolean; cohost: boolean };
export const DEFAULT_AUTO: MotionAuto = { milestone: true, reactor: true, cohost: true };
export const DEFAULT_COHOST: MotionCohost = { visible: false, name: "SIR. AI", mediaUrl: null, speakingUrl: null, layout: "corner" };

/** What viewers get. `now` is the server's clock when it was read. */
export type BroadcastMotion = {
  now: number;
  timer: MotionTimer | null;
  loop: MotionLoop | null;
  stinger: MotionStinger | null;
  cohost: MotionCohost | null;
  caption: MotionCaption | null;
  reaction: MotionReaction | null;
};

/** What the studio gets: the same, plus the settings behind it. */
export type MotionStudioState = BroadcastMotion & { live: boolean; loopSettings: LoopSettings | null; cohostSettings: MotionCohost; auto: MotionAuto };

export function timerRemaining(timer: MotionTimer, now: number) {
  return Math.max(0, timer.remainingMs ?? timer.endsAt - now);
}

/** 1:05, or 1:02:05 from an hour up. Rounded up, so it reads 0:00 only when time is really up. */
export function formatTimer(ms: number) {
  const total = Math.ceil(ms / 1000);
  const hours = Math.floor(total / 3600), minutes = Math.floor(total / 60) % 60, seconds = String(total % 60).padStart(2, "0");
  return hours ? `${hours}:${String(minutes).padStart(2, "0")}:${seconds}` : `${minutes}:${seconds}`;
}

/** Which turn of the loop is on, counted from its start, and how long that turn has been on. */
export function loopTurn(loop: Pick<LoopSettings, "intervalSeconds" | "startedAt" | "pausedAt">, now: number) {
  const elapsed = Math.max(0, (loop.pausedAt ?? now) - loop.startedAt), length = loop.intervalSeconds * 1000;
  return { turn: Math.floor(elapsed / length), intoMs: elapsed % length };
}

/** Whether the co-host's voice is playing now. */
export function isSpeaking(caption: MotionCaption | null, now: number) {
  return Boolean(caption?.durationMs && now >= caption.startsAt && now < caption.startsAt + caption.durationMs);
}

/** How many of a caption's words have been reached. A spoken line's words share its clip by length, with a breath after punctuation. */
export function wordsReached(caption: MotionCaption, now: number) {
  const elapsed = now - caption.startsAt, words = caption.text.split(" ");
  if (elapsed < 0) return 0;
  if (!caption.durationMs) return Math.min(words.length, Math.floor(elapsed / CAPTION_WORD_MS) + 1);
  const sizes = words.map((word) => word.length + 2 + (/[.!?]$/.test(word) ? 6 : /[,;:]$/.test(word) ? 3 : 0));
  const total = sizes.reduce((sum, size) => sum + size, 0);
  let begins = 0;
  return sizes.filter((size) => { const reached = begins / total * caption.durationMs! <= elapsed; begins += size; return reached; }).length;
}

export function captionEndsAt(caption: MotionCaption) {
  if (caption.durationMs) return caption.startsAt + caption.durationMs + 1_500;
  return caption.startsAt + Math.max(4_000, caption.text.split(" ").length * CAPTION_WORD_MS + 2_500);
}

/** Full-screen graphics and videos would hide the show every time they came round. */
export function canLoop(graphic: Pick<GraphicsRenderModel, "layoutMode" | "positionAnchor">) {
  return graphic.positionAnchor !== "FULLSCREEN" && !["fullscreen", "sanctuary_video", "prompt_card"].includes(graphic.layoutMode);
}

export function hasMotion(motion: BroadcastMotion | null): motion is BroadcastMotion {
  return Boolean(motion && (motion.timer || motion.loop || motion.stinger || motion.cohost));
}
