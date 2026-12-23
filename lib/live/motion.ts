import "server-only";

import { randomUUID } from "node:crypto";
import { databaseMode, dbAll, dbGet, dbRun, ensureDatabaseSchema } from "@/lib/db";
import {
  CAPTION_LEAD_MS, CAPTION_MAX, canLoop, captionEndsAt, COHOST_LAYOUTS, COHOST_NAME_MAX, DEFAULT_AUTO, DEFAULT_COHOST, LOOP_INTERVALS, LOOP_MAX_PRESETS, MOMENT_FRESH_MS,
  ALERT_FONTS, STINGER_DETAIL_MAX, STINGER_HEADLINE_MAX, STINGER_KINDS, TIMER_LABEL_MAX, TIMER_MAX_SECONDS, TIMER_POSITIONS,
  type BroadcastMotion, type LoopSettings, type MotionAuto, type MotionCaption, type MotionCohost, type MotionReaction, type MotionStinger, type MotionStudioState, type MotionTimer, type ReactionKind, type StingerKind,
} from "@/lib/owner/broadcast-motion";
import { cleanGraphicsMediaUrl, cleanGraphicsText, type GraphicsRenderModel } from "@/lib/owner/graphics-data-plane";

/* One row per part, so a gift setting off a stinger never overwrites a timer the owner is changing. */
type Slots = { timer: MotionTimer; loop: LoopSettings; stinger: MotionStinger; cohost: MotionCohost; caption: MotionCaption; reaction: MotionReaction; auto: MotionAuto };
type Slot = keyof Slots;
const TABLE = "CREATE TABLE IF NOT EXISTS broadcast_motion(slot TEXT PRIMARY KEY,state TEXT NOT NULL,updated_at BIGINT NOT NULL,updated_by TEXT)";
/** A finished timer that stays on screen is dropped after this, so it cannot turn up in the next show. */
const FINISHED_TIMER_MS = 10 * 60_000;

export class MotionError extends Error {}

let ready: Promise<void> | null = null;

async function tableExists() {
  return Boolean((await dbGet<{ ready: boolean }>("SELECT to_regclass('broadcast_motion') IS NOT NULL AS ready"))?.ready);
}

/** Creates the table on first use: ensureDatabaseSchema skips a PostgreSQL database that already exists. */
function ensureMotionTable() {
  ready ??= (async () => {
    await ensureDatabaseSchema();
    const postgres = databaseMode() === "postgres";
    if (postgres && await tableExists()) return;
    try {
      await dbRun(TABLE);
    } catch (error) {
      // Two server instances can create it at once; the loser finds it there.
      if (!postgres || !await tableExists()) throw error;
    }
  })().catch((error) => { ready = null; throw error; });
  return ready;
}

async function readSlots(): Promise<Partial<Slots>> {
  await ensureMotionTable();
  const slots: Record<string, unknown> = {};
  for (const row of await dbAll<{ slot: string; state: string }>("SELECT slot,state FROM broadcast_motion")) {
    try { slots[row.slot] = JSON.parse(row.state); } catch { /* An unreadable part is treated as off. */ }
  }
  return slots as Partial<Slots>;
}

async function writeSlot<S extends Slot>(slot: S, state: Slots[S], by: string | null) {
  await ensureMotionTable();
  await dbRun("INSERT INTO broadcast_motion(slot,state,updated_at,updated_by) VALUES(?,?,?,?) ON CONFLICT(slot) DO UPDATE SET state=excluded.state,updated_at=excluded.updated_at,updated_by=excluded.updated_by", [slot, JSON.stringify(state), Date.now(), by]);
}

async function clearSlots(...slots: Slot[]) {
  await ensureMotionTable();
  await dbRun(`DELETE FROM broadcast_motion WHERE slot IN (${slots.map(() => "?").join(",")})`, slots);
}

function visibleMotion(slots: Partial<Slots>, graphics: GraphicsRenderModel[], now: number): BroadcastMotion {
  const { timer, loop, stinger, cohost, caption, reaction } = slots;
  const timerOver = timer && timer.remainingMs == null && timer.endsAt <= now;
  const looped = loop ? loop.presetIds.flatMap((id) => graphics.find((graphic) => graphic.id === id && canLoop(graphic)) ?? []) : [];
  const showCohost = cohost?.visible ? cohost : null;
  return {
    now,
    timer: !timer || (timerOver && (timer.autoHide || now - timer.endsAt > FINISHED_TIMER_MS)) ? null : timer,
    loop: loop && looped.length ? { intervalSeconds: loop.intervalSeconds, startedAt: loop.startedAt, pausedAt: loop.pausedAt, graphics: looped } : null,
    stinger: stinger && now - stinger.at < MOMENT_FRESH_MS ? stinger : null,
    cohost: showCohost,
    caption: showCohost && caption && now < captionEndsAt(caption) ? caption : null,
    reaction: showCohost && reaction && now - reaction.at < MOMENT_FRESH_MS ? reaction : null,
  };
}

/** What is on screen now. `graphics` is every saved graphic, which the caller has already read. */
export async function readMotion(graphics: GraphicsRenderModel[]): Promise<BroadcastMotion> {
  return visibleMotion(await readSlots(), graphics, Date.now());
}

export async function readMotionStudio(graphics: GraphicsRenderModel[], live: boolean): Promise<MotionStudioState> {
  const slots = await readSlots();
  return { ...visibleMotion(slots, graphics, Date.now()), live, loopSettings: slots.loop ?? null, cohostSettings: slots.cohost ?? DEFAULT_COHOST, auto: { ...DEFAULT_AUTO, ...slots.auto } };
}

/** Clear All Graphics: everything here comes off screen. The co-host's picture and name are kept for next time. */
export async function clearMotion(by: string) {
  const { cohost } = await readSlots();
  await clearSlots("timer", "loop", "stinger", "caption", "reaction");
  if (cohost?.visible) await writeSlot("cohost", { ...cohost, visible: false }, by);
}

function stinger(kind: StingerKind, headline: unknown = "", detail: unknown = ""): MotionStinger {
  return { id: randomUUID(), kind, headline: cleanGraphicsText(headline, STINGER_HEADLINE_MAX), detail: cleanGraphicsText(detail, STINGER_DETAIL_MAX), at: Date.now() };
}

/* Things the show sets off by itself. They follow a gift or an answer that has already gone through, so they never
   throw: a missed effect must not undo either. */
async function automatic(run: (auto: MotionAuto, cohost: MotionCohost | undefined) => Promise<void>) {
  try {
    const slots = await readSlots();
    await run({ ...DEFAULT_AUTO, ...slots.auto }, slots.cohost);
  } catch (error) {
    console.error("[broadcast motion] an automatic effect was skipped:", error instanceof Error ? error.message : error);
  }
}

function react(kind: ReactionKind) {
  return writeSlot("reaction", { id: randomUUID(), kind, at: Date.now() }, null);
}

export function onGiftMilestone(percent: number, goalTitle: string, sender: string) {
  return automatic(async (auto, cohost) => {
    if (auto.milestone) await writeSlot("stinger", stinger("milestone", percent >= 100 ? "Goal reached" : `${percent}% of our goal`, `${goalTitle}. Thank you, @${sender}`), null);
    if (auto.cohost && cohost?.visible) await react("celebrating");
  });
}

export function onReactorQuestion() {
  return automatic(async (auto, cohost) => { if (auto.cohost && cohost?.visible) await react("thinking"); });
}

export function onReactorAired() {
  return automatic(async (auto, cohost) => {
    if (auto.reactor) await writeSlot("stinger", stinger("sweep"), null);
    if (auto.cohost && cohost?.visible) await react("answering");
  });
}

function oneOf<T>(options: readonly T[], value: unknown, fallback: T): T {
  return options.includes(value as T) ? value as T : fallback;
}

export async function readCohost(): Promise<MotionCohost> {
  return (await readSlots()).cohost ?? DEFAULT_COHOST;
}

/** Refuses a spoken line when the co-host is off screen or already speaking, before a voice is paid for. */
export async function checkCohostFree() {
  const { cohost, caption } = await readSlots();
  if (!cohost?.visible) throw new MotionError("Put the co-host on screen first.");
  if (caption && Date.now() < captionEndsAt(caption)) throw new MotionError("The co-host is still talking. Wait for it to finish, or stop it first.");
}

/** The one way a line reaches viewers. The owner's Put On Air button calls it with the words they approved. */
export async function sayOnAir(text: string, clip: { url: string; ms: number } | null, by: string) {
  await checkCohostFree();
  await writeSlot("caption", { id: randomUUID(), text, startsAt: Date.now() + CAPTION_LEAD_MS, ...(clip ? { audioUrl: clip.url, durationMs: clip.ms } : {}) }, by);
}

/** The owner's controls. */
export async function changeMotion(input: Record<string, unknown>, graphics: GraphicsRenderModel[], by: string) {
  const slots = await readSlots();
  const now = Date.now();
  const { timer, loop } = slots;
  switch (input.action) {
    case "timer.start": {
      const seconds = Math.trunc(Number(input.seconds));
      if (!(seconds >= 5 && seconds <= TIMER_MAX_SECONDS)) throw new MotionError("Set the timer between 5 seconds and 6 hours.");
      return writeSlot("timer", { label: cleanGraphicsText(input.label, TIMER_LABEL_MAX), totalSeconds: seconds, endsAt: now + seconds * 1000, remainingMs: null, autoHide: input.autoHide !== false, position: oneOf(TIMER_POSITIONS, input.position, "top") }, by);
    }
    case "timer.pause":
    case "timer.resume":
    case "timer.add": {
      if (!timer) throw new MotionError("There is no timer running.");
      const left = Math.max(0, timer.remainingMs ?? timer.endsAt - now);
      if (!left) throw new MotionError("That timer has finished. Start a new one.");
      if (input.action === "timer.pause") return timer.remainingMs == null ? writeSlot("timer", { ...timer, remainingMs: left }, by) : undefined;
      if (input.action === "timer.resume") return timer.remainingMs != null ? writeSlot("timer", { ...timer, endsAt: now + left, remainingMs: null }, by) : undefined;
      const next = Math.min(TIMER_MAX_SECONDS * 1000, left + 60_000);
      return writeSlot("timer", { ...timer, totalSeconds: Math.max(timer.totalSeconds, Math.ceil(next / 1000)), endsAt: now + next, remainingMs: timer.remainingMs == null ? null : next }, by);
    }
    case "timer.clear": return clearSlots("timer");

    case "loop.start": {
      const wanted = Array.isArray(input.presetIds) ? [...new Set(input.presetIds.filter((id): id is string => typeof id === "string"))] : [];
      const presetIds = wanted.filter((id) => graphics.some((graphic) => graphic.id === id && canLoop(graphic)));
      if (presetIds.length < 2) throw new MotionError("Choose at least two graphics to rotate.");
      if (presetIds.length > LOOP_MAX_PRESETS) throw new MotionError(`Choose up to ${LOOP_MAX_PRESETS} graphics.`);
      return writeSlot("loop", { presetIds, intervalSeconds: oneOf(LOOP_INTERVALS, Number(input.intervalSeconds), 30), startedAt: now, pausedAt: null }, by);
    }
    case "loop.pause": return loop && loop.pausedAt == null ? writeSlot("loop", { ...loop, pausedAt: now }, by) : undefined;
    case "loop.resume": return loop?.pausedAt != null ? writeSlot("loop", { ...loop, startedAt: loop.startedAt + now - loop.pausedAt, pausedAt: null }, by) : undefined;
    case "loop.stop": return clearSlots("loop");

    case "stinger.play": {
      const kind = STINGER_KINDS.find((entry) => entry === input.kind);
      if (!kind) throw new MotionError("Choose a stinger.");
      const next = { ...stinger(kind, input.headline, input.detail), ...(kind === "breaking" ? { font: oneOf(ALERT_FONTS, input.font, "gold") } : {}) };
      if (kind !== "sweep" && !next.headline) throw new MotionError("Add a headline first.");
      return writeSlot("stinger", next, by);
    }

    case "cohost.save": {
      const mediaUrl = cleanGraphicsMediaUrl(input.mediaUrl);
      if (typeof input.mediaUrl === "string" && input.mediaUrl.trim() && !mediaUrl) throw new MotionError("That picture or video link can't be used.");
      const speakingUrl = cleanGraphicsMediaUrl(input.speakingUrl);
      if (typeof input.speakingUrl === "string" && input.speakingUrl.trim() && !speakingUrl) throw new MotionError("That talking picture or video link can't be used.");
      const visible = input.visible === true;
      await writeSlot("cohost", { visible, name: cleanGraphicsText(input.name, COHOST_NAME_MAX) || DEFAULT_COHOST.name, mediaUrl, speakingUrl, layout: oneOf(COHOST_LAYOUTS, input.layout, "corner") }, by);
      return visible ? undefined : clearSlots("caption", "reaction");
    }
    case "cohost.caption": {
      const text = cleanGraphicsText(input.text, CAPTION_MAX);
      if (!text) throw new MotionError("Type a caption first.");
      if (!slots.cohost?.visible) throw new MotionError("Put the co-host on screen first.");
      return writeSlot("caption", { id: randomUUID(), text, startsAt: now + CAPTION_LEAD_MS }, by);
    }
    case "cohost.quiet": return clearSlots("caption");

    case "auto": return writeSlot("auto", { milestone: input.milestone !== false, reactor: input.reactor !== false, cohost: input.cohost !== false }, by);
    default: throw new MotionError("Unknown graphics action.");
  }
}
