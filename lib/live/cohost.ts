import "server-only";

import { randomUUID } from "node:crypto";
import { del, put } from "@vercel/blob";
import { lineWriter } from "@/lib/ai/cohost-lines";
import { cohostSpeaker } from "@/lib/ai/cohost-voice";
import { PromptWriterError } from "@/lib/ai/prompt-answers";
import { databaseMode, dbAll, dbGet, dbRun, ensureDatabaseSchema, type DbRow } from "@/lib/db";
import { readOwnerChat } from "@/lib/live/chat";
import { readActiveLiveGame } from "@/lib/live/goal-store";
import { checkCohostFree, MotionError, readCohost, sayOnAir } from "@/lib/live/motion";
import { readAiSpend, withinAiLimit } from "@/lib/live/prompt-reactor";
import { recordingStorageReady } from "@/lib/live/recordings";
import {
  COHOST_IDEAS, COHOST_LINE_MAX, COHOST_LINES_MAX, COHOST_NOTES_MAX, COHOST_PERSONA_MAX, COHOST_VOICES, DEFAULT_COHOST_SETTINGS, SPEED_MAX, SPEED_MIN,
  type CohostIdea, type CohostLine, type CohostSettings, type CohostStudio, type CohostVoice,
} from "@/lib/owner/cohost-types";
import { assetPathname, isVoiceName } from "@/lib/owner/graphics-assets";
import { cleanGraphicsText } from "@/lib/owner/graphics-data-plane";
import { defaultSociety, tierBenefits } from "@/lib/society";

/* The co-host's notes, line maker and approval box. Its own table, so what viewers' screens read every few seconds stays
   small and never holds an unapproved line. A line reaches viewers only through airLine. */

const TABLE = `CREATE TABLE IF NOT EXISTS cohost_lines(id TEXT PRIMARY KEY,message_id BIGINT,about TEXT NOT NULL,body TEXT NOT NULL,flag TEXT NOT NULL,note TEXT NOT NULL,
  clip TEXT,created BIGINT NOT NULL,aired BIGINT,aired_by TEXT)`;
const SETTINGS_KEY = "cohost_brain";
/** A clip is kept this long after it airs, so nobody still listening loses it. */
const PLAYING_MS = 2 * 60_000;
const OVER_LIMIT = "This show's AI limit is reached. Raise it in the Prompt Reactor";

type StoredClip = { name: string; ms: number; voice: CohostVoice; speed: number; provider: string };
type LineRow = { id: string; message_id: number | string | null; about: string; body: string; flag: CohostLine["flag"]; note: string; clip: string | null; aired: number | string | null };

export class CohostError extends Error {
  constructor(message: string, readonly status = 400) { super(message); }
}

let ready: Promise<void> | null = null;

async function tableExists() {
  return Boolean((await dbGet<{ ready: boolean }>("SELECT to_regclass('cohost_lines') IS NOT NULL AS ready"))?.ready);
}

/** Creates the table on first use: ensureDatabaseSchema skips a PostgreSQL database that already exists. */
function ensureLines() {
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

const isVoice = (value: unknown): value is CohostVoice => COHOST_VOICES.some((voice) => voice.id === value);
const cleanSpeed = (value: unknown, fallback: number) => {
  const speed = Math.round(Number(value) * 20) / 20;
  return speed >= SPEED_MIN && speed <= SPEED_MAX ? speed : fallback;
};
/** Keeps the owner's line breaks, which cleanGraphicsText would not. */
const cleanNotes = (value: unknown, max: number) => typeof value === "string" ? value.replace(/\r\n?/g, "\n").replace(/[^\P{C}\n]/gu, "").trim().slice(0, max) : "";

function mergeSettings(current: CohostSettings, input: Record<string, unknown>): CohostSettings {
  return {
    notes: input.notes === undefined ? current.notes : cleanNotes(input.notes, COHOST_NOTES_MAX),
    persona: input.persona === undefined ? current.persona : cleanNotes(input.persona, COHOST_PERSONA_MAX),
    voice: isVoice(input.voice) ? input.voice : current.voice,
    speed: cleanSpeed(input.speed, current.speed),
  };
}

async function readSettings(): Promise<CohostSettings> {
  await ensureLines();
  const row = await dbGet<{ value: string }>("SELECT value FROM network_settings WHERE key=?", [SETTINGS_KEY]);
  try { return mergeSettings(DEFAULT_COHOST_SETTINGS, JSON.parse(row?.value ?? "{}") as Record<string, unknown>); } catch { return DEFAULT_COHOST_SETTINGS; }
}

export async function saveSettings(input: Record<string, unknown>) {
  const next = mergeSettings(await readSettings(), input);
  await dbRun("INSERT INTO network_settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", [SETTINGS_KEY, JSON.stringify(next)]);
}

function storedClip(row: Pick<LineRow, "clip">): StoredClip | null {
  try { const clip = JSON.parse(row.clip ?? "null") as StoredClip | null; return clip && isVoiceName(clip.name) ? clip : null; } catch { return null; }
}

const clipUrl = (clip: StoredClip) => `/api/live/graphics/${clip.name}`;

function toLine(row: LineRow): CohostLine {
  const clip = storedClip(row);
  return { id: row.id, about: row.about, text: row.body, flag: row.flag, note: row.note, clip: clip && { url: clipUrl(clip), ms: clip.ms, voice: clip.voice, speed: clip.speed }, airedAt: row.aired == null ? null : Number(row.aired) };
}

async function lineById(id: unknown) {
  await ensureLines();
  const row = typeof id === "string" ? await dbGet<LineRow>("SELECT * FROM cohost_lines WHERE id=?", [id]) : undefined;
  if (!row) throw new CohostError("That line is no longer in the box.", 404);
  return row;
}

const goalPercent = (game: { goalTargetCents: number; goalCurrentCents: number }) => game.goalTargetCents > 0 ? Math.floor(game.goalCurrentCents * 100 / game.goalTargetCents) : null;

export async function readCohostStudio(): Promise<CohostStudio> {
  await ensureLines();
  const [settings, rows, chat, game, spend] = await Promise.all([
    readSettings(), dbAll<LineRow>("SELECT * FROM cohost_lines ORDER BY created DESC LIMIT 50"), readOwnerChat(), readActiveLiveGame(), readAiSpend(),
  ]);
  const used = new Set(rows.map((row) => Number(row.message_id)));
  return {
    settings,
    lines: rows.map(toLine),
    messages: chat.filter((message) => !message.hidden && !used.has(message.id)).slice(0, 40).map(({ id, author, body }) => ({ id, author, body })),
    voice: cohostSpeaker()?.provider ?? null,
    writer: Boolean(lineWriter()),
    topGifter: game.topGifterName,
    goalPercent: goalPercent(game),
    ...spend,
  };
}

async function removeFile(row: Pick<LineRow, "clip">) {
  const clip = storedClip(row);
  if (clip) await del(assetPathname(clip.name)).catch((error) => console.error("[co-host] a voice clip could not be deleted:", error instanceof Error ? error.message : error));
}

/** Deletes the lines written about one account's chat messages, with their voice clips. */
export async function removeCohostLinesFor(userId: number) {
  await ensureLines();
  for (const row of await dbAll<LineRow>("SELECT * FROM cohost_lines WHERE message_id IN (SELECT id FROM sir_live_chat_messages WHERE user_id=?)", [userId])) {
    await dbRun("DELETE FROM cohost_lines WHERE id=?", [row.id]);
    await removeFile(row);
  }
}

const stillPlaying = (row: LineRow) => row.aired != null && Date.now() - Number(row.aired) < PLAYING_MS;

async function addLine(line: { messageId?: number; about: string; text: string; flag?: CohostLine["flag"]; note?: string }) {
  await ensureLines();
  const extra = Number((await dbGet<{ total: number | string }>("SELECT COUNT(*) AS total FROM cohost_lines"))?.total ?? 0) + 1 - COHOST_LINES_MAX;
  if (extra > 0) {
    const old = (await dbAll<LineRow>("SELECT * FROM cohost_lines WHERE aired IS NOT NULL ORDER BY aired LIMIT ?", [extra])).filter((row) => !stillPlaying(row));
    if (old.length < extra) throw new CohostError("The box is full. Remove a line first.", 409);
    for (const row of old) { await dbRun("DELETE FROM cohost_lines WHERE id=?", [row.id]); await removeFile(row); }
  }
  const id = randomUUID();
  await dbRun("INSERT INTO cohost_lines(id,message_id,about,body,flag,note,created) VALUES(?,?,?,?,?,?,?)", [id, line.messageId ?? null, line.about, line.text, line.flag ?? "none", line.note ?? "", Date.now()]);
  return id;
}

/** A line the owner typed. */
export function writeOwnLine(text: unknown) {
  const body = cleanGraphicsText(text, COHOST_LINE_MAX);
  if (!body) throw new CohostError("Type a line first.");
  return addLine({ about: "Your own line", text: body });
}

async function societyPerks() {
  const society = await defaultSociety();
  const tiers = await dbAll<DbRow>("SELECT * FROM society_tiers WHERE society_id=? AND tier_rank>0 ORDER BY tier_rank", [Number(society.id)]);
  return tiers.map((tier) => ({ level: String(tier.title), perks: tierBenefits(tier) }));
}

/** What the AI is told for each button. Facts come from the live itself, never from the browser. */
async function lineFor(idea: CohostIdea, messageId: unknown): Promise<{ about: string; task: string; details: Record<string, unknown>; messageId?: number }> {
  if (idea === "question") {
    const message = Number.isSafeInteger(messageId) ? (await readOwnerChat()).find((entry) => entry.id === messageId && !entry.hidden) : undefined;
    if (!message) throw new CohostError("That message is no longer in chat.", 404);
    return { about: `${message.author}: ${message.body}`.slice(0, 300), messageId: message.id, task: "Answer this viewer's chat message, by name.", details: { viewer: message.author, message: message.body } };
  }
  if (idea === "welcome") return { about: "Welcome viewers", task: "Welcome people joining the live and invite them to say hello in the chat.", details: {} };
  if (idea === "society") return { about: "Pitch SIR Society", task: "Invite viewers to join SIR. Society, the show's membership. Name one or two real perks from details or the notes.", details: { memberships: await societyPerks() } };
  const game = await readActiveLiveGame();
  if (idea === "gifter") {
    if (!game.topGifterName) throw new CohostError("There are no gifts in this live yet.", 409);
    return { about: "Shout out top gifter", task: "Thank the top gifter of this live by name.", details: { topGifter: game.topGifterName } };
  }
  const percent = goalPercent(game);
  if (!percent) throw new CohostError("The gift goal has not started moving yet.", 409);
  return { about: `Gift goal at ${percent}%`, task: percent >= 100 ? "Celebrate that the gift goal has been reached and thank everyone." : "Celebrate how far the gift goal has come and thank everyone.", details: { goal: game.goalTitle || "Community gift goal", percentReached: percent, latestGifter: game.latestGifterName } };
}

/** Asks the AI for a line and puts it in the box. */
export async function generateLine(input: { idea?: unknown; messageId?: unknown }) {
  await ensureLines();
  const idea = COHOST_IDEAS.find((entry) => entry === input.idea);
  if (!idea) throw new CohostError("Choose what the co-host should talk about.");
  const writer = lineWriter();
  if (!writer) throw new CohostError("The AI writer is not connected. Write your own line.", 409);
  const { about, task, details, messageId } = await lineFor(idea, input.messageId);
  const [settings, cohost, recent] = await Promise.all([readSettings(), readCohost(), dbAll<{ body: string }>("SELECT body FROM cohost_lines ORDER BY created DESC LIMIT 6")]);
  const { written } = await withinAiLimit(writer.maxCostMicros, `${OVER_LIMIT}, or write your own line.`, () =>
    writer.write({ name: cohost.name, persona: settings.persona, notes: settings.notes, task, details, recent: recent.map((row) => row.body) }));
  if (written.flag === "stop") throw new CohostError(`The AI says not to use this one. ${written.note}`.trim(), 422);
  return addLine({ messageId, about, text: cleanGraphicsText(written.line, COHOST_LINE_MAX), flag: written.flag, note: written.note });
}

/** Saves the words in the box, and makes the voice for exactly those words unless it is already there. */
export async function speakLine(input: { id?: unknown; text?: unknown; voice?: unknown; speed?: unknown }): Promise<{ text: string; clip: StoredClip }> {
  const row = await lineById(input.id);
  const text = cleanGraphicsText(input.text, COHOST_LINE_MAX);
  if (!text) throw new CohostError("Type a line first.");
  const speaker = cohostSpeaker();
  if (!speaker) throw new CohostError("The co-host has no voice yet. Add a voice key in Vercel.", 409);
  if (!recordingStorageReady()) throw new CohostError("File storage is not connected, so the voice can't be saved.", 503);
  const settings = await readSettings();
  const voice = isVoice(input.voice) ? input.voice : settings.voice, speed = cleanSpeed(input.speed, settings.speed);
  const old = storedClip(row);
  if (old && text === row.body && old.voice === voice && old.speed === speed && old.provider === speaker.provider) return { text, clip: old };
  if (stillPlaying(row)) throw new CohostError("This line is on air. Change it when it has finished.", 409);
  const cost = speaker.costMicros(text);
  const { speech } = await withinAiLimit(cost, `${OVER_LIMIT}.`, async () => ({ speech: await speaker.speak(text, voice, speed), costMicros: cost }));
  const clip: StoredClip = { name: `cohost-voice-${randomUUID()}.mp3`, ms: speech.ms, voice, speed, provider: speaker.provider };
  await put(assetPathname(clip.name), speech.audio, { access: "private", contentType: "audio/mpeg", addRandomSuffix: false });
  const saved = await dbGet<{ id: string }>("UPDATE cohost_lines SET body=?,clip=? WHERE id=? RETURNING id", [text, JSON.stringify(clip), row.id]);
  if (!saved) { await removeFile({ clip: JSON.stringify(clip) }); throw new CohostError("That line is no longer in the box.", 404); }
  await removeFile(row);
  return { text, clip };
}

/** The owner's approval. The words on their screen are what is said; without a voice they go out as a caption. */
export async function airLine(input: { id?: unknown; text?: unknown; voice?: unknown; speed?: unknown }, by: string) {
  const row = await lineById(input.id);
  if (row.message_id != null) {
    const message = await dbGet<{ hidden: unknown }>("SELECT hidden FROM sir_live_chat_messages WHERE id=?", [Number(row.message_id)]);
    if (message && (message.hidden === true || Number(message.hidden) === 1)) throw new CohostError("That message was hidden in chat, so its answer can't go on air.", 409);
  }
  await checkCohostFree();
  let text = cleanGraphicsText(input.text, COHOST_LINE_MAX);
  if (!text) throw new CohostError("Type a line first.");
  let clip: StoredClip | null = null;
  if (cohostSpeaker()) ({ text, clip } = await speakLine({ ...input, text }));
  await sayOnAir(text, clip && { url: clipUrl(clip), ms: clip.ms }, by);
  // Without a voice, a clip made for other words must not stay on the line.
  if (!clip && text !== row.body) { await dbRun("UPDATE cohost_lines SET body=?,clip=NULL WHERE id=?", [text, row.id]); await removeFile(row); }
  await dbRun("UPDATE cohost_lines SET aired=?,aired_by=? WHERE id=?", [Date.now(), by, row.id]);
}

export async function removeLine(id: unknown) {
  const row = await lineById(id);
  if (stillPlaying(row)) throw new CohostError("This line just went on air. Remove it in a couple of minutes.", 409);
  await dbRun("DELETE FROM cohost_lines WHERE id=?", [row.id]);
  await removeFile(row);
}

/** The words to show the owner for a failure, or null when it was not one of ours. */
export function cohostFailure(error: unknown): { message: string; status: number } | null {
  if (error instanceof CohostError) return { message: error.message, status: error.status };
  if (error instanceof MotionError) return { message: error.message, status: 409 };
  if (error instanceof PromptWriterError) return { message: error.message, status: 502 };
  return null;
}
