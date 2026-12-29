import "server-only";

import { randomUUID } from "node:crypto";
import { PromptWriterError, promptWriter, type PromptDraft } from "@/lib/ai/prompt-answers";
import { databaseMode, dbAll, dbGet, dbRun, dbTransaction, ensureDatabaseSchema } from "@/lib/db";
import { readOwnerChat } from "@/lib/live/chat";
import { onReactorAired, onReactorQuestion } from "@/lib/live/motion";
import { saveGraphicPreset } from "@/lib/live/production";
import { getActiveLiveSession } from "@/lib/live/session";
import { ensureLiveState } from "@/lib/live/state";
import { cleanGraphicsText, encodeGraphicsPresetMetadata, PROMPT_CARD_METADATA } from "@/lib/owner/graphics-data-plane";
import { REACTOR_ANSWER_MAX, REACTOR_LIMITS, REACTOR_QUESTION_MAX, REACTOR_SECONDS, REACTOR_SPONSOR_MAX, type ReactorItem, type ReactorState } from "@/lib/owner/prompt-reactor-types";

/* The owner's queue of viewer questions. A question gets in only when the owner adds it, and an answer reaches viewers
   only through airReactorItem, which the owner's Put On Air button calls. */
const TABLES = [
  `CREATE TABLE IF NOT EXISTS prompt_reactor_items(id TEXT PRIMARY KEY,message_id BIGINT UNIQUE,author TEXT NOT NULL,question TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'queued',draft TEXT,draft_error TEXT,draft_started BIGINT,graphic_id TEXT,created BIGINT NOT NULL)`,
  // What the AI has cost each show, in millionths of a dollar.
  "CREATE TABLE IF NOT EXISTS prompt_reactor_spend(show_key TEXT PRIMARY KEY,micros BIGINT NOT NULL DEFAULT 0,requests BIGINT NOT NULL DEFAULT 0)",
  // Who approved what. Rows are only ever added.
  "CREATE TABLE IF NOT EXISTS prompt_reactor_log(id TEXT PRIMARY KEY,item_id TEXT NOT NULL,action TEXT NOT NULL,actor TEXT NOT NULL,question TEXT NOT NULL,answer TEXT,sponsor TEXT,created BIGINT NOT NULL)",
];
const LIMIT_KEY = "prompt_reactor_limit_dollars";
const DEFAULT_LIMIT = 2;
/** A draft still marked as running after this long was cut off, and can be asked for again. */
const DRAFT_STALE_MS = 70_000;

export class ReactorError extends Error {
  constructor(message: string, readonly status = 400) { super(message); }
}

let ready: Promise<void> | null = null;

async function tablesExist() {
  const row = await dbGet<{ ready: boolean }>("SELECT to_regclass('prompt_reactor_items') IS NOT NULL AND to_regclass('prompt_reactor_spend') IS NOT NULL AND to_regclass('prompt_reactor_log') IS NOT NULL AS ready");
  return Boolean(row?.ready);
}

/** Creates the tables on first use: ensureDatabaseSchema skips a PostgreSQL database that already exists. */
function ensureReactorTables() {
  ready ??= (async () => {
    await ensureDatabaseSchema();
    const postgres = databaseMode() === "postgres";
    if (postgres && await tablesExist()) return;
    try {
      for (const table of TABLES) await dbRun(table);
    } catch (error) {
      // Two server instances can create the tables at once; the loser finds them there.
      if (!postgres || !await tablesExist()) throw error;
    }
  })().catch((error) => { ready = null; throw error; });
  return ready;
}

type ItemRow = { id: string; message_id: number | string | null; author: string; question: string; status: string; draft: string | null; draft_error: string | null; draft_started: number | string | null; graphic_id: string | null };

async function itemById(id: unknown) {
  const row = typeof id === "string" ? await dbGet<ItemRow>("SELECT * FROM prompt_reactor_items WHERE id=?", [id]) : undefined;
  if (!row || row.status === "removed") throw new ReactorError("That question is no longer in the queue.", 404);
  return row;
}

function drafting(row: ItemRow) {
  return row.draft_started != null && Date.now() - Number(row.draft_started) < DRAFT_STALE_MS;
}

function log(item: Pick<ItemRow, "id" | "question">, action: string, actor: string, answer: string | null = null, sponsor: string | null = null) {
  return dbRun("INSERT INTO prompt_reactor_log(id,item_id,action,actor,question,answer,sponsor,created) VALUES(?,?,?,?,?,?,?,?)", [randomUUID(), item.id, action, actor, item.question, answer, sponsor, Date.now()]);
}

/** Spending is counted per live show. Questions prepared off air are counted per day. */
async function showKey() {
  const session = await getActiveLiveSession();
  return session ? session.id : `prep-${new Date().toISOString().slice(0, 10)}`;
}

async function limitDollars() {
  const row = await dbGet<{ value: string }>("SELECT value FROM network_settings WHERE key=?", [LIMIT_KEY]);
  const value = Number(row?.value);
  return REACTOR_LIMITS.includes(value) ? value : DEFAULT_LIMIT;
}

/** Runs one paid AI request inside the show's limit, and counts what it cost. The co-host shares this limit. */
export async function withinAiLimit<T extends { costMicros: number | null }>(maxCostMicros: number, overLimit: string, run: () => Promise<T>): Promise<T> {
  await ensureReactorTables();
  const key = await showKey();
  const limit = await limitDollars() * 1_000_000;
  // The most this request could cost is taken first, so requests made together cannot pass the limit between them.
  await dbRun("INSERT INTO prompt_reactor_spend(show_key) VALUES(?) ON CONFLICT(show_key) DO NOTHING", [key]);
  const held = await dbGet<{ micros: number }>("UPDATE prompt_reactor_spend SET micros=micros+?,requests=requests+1 WHERE show_key=? AND micros+?<=? RETURNING micros", [maxCostMicros, key, maxCostMicros, limit]);
  if (!held) throw new PromptWriterError(overLimit, 0);
  const settle = (cost: number | null) => cost == null ? Promise.resolve() : dbRun("UPDATE prompt_reactor_spend SET micros=micros+? WHERE show_key=?", [cost - maxCostMicros, key]);
  try {
    const result = await run();
    await settle(result.costMicros);
    return result;
  } catch (error) {
    await settle(error instanceof PromptWriterError ? error.costMicros : null);
    throw error;
  }
}

/** What this show has used of its AI limit. */
export async function readAiSpend() {
  await ensureReactorTables();
  const [key, limit] = await Promise.all([showKey(), limitDollars()]);
  const spend = await dbGet<{ micros: number | string }>("SELECT micros FROM prompt_reactor_spend WHERE show_key=?", [key]);
  return { live: !key.startsWith("prep-"), spentDollars: Number(spend?.micros ?? 0) / 1_000_000, limitDollars: limit };
}

export async function readReactor(): Promise<ReactorState> {
  await ensureReactorTables();
  const [chat, rows, history, key, limit] = await Promise.all([
    readOwnerChat(),
    dbAll<ItemRow & { on_air: unknown; on_air_text: string | null; expires_at: unknown }>(
      `SELECT i.*,g.is_active_on_stream AS on_air,g.content_primary AS on_air_text,g.expires_at FROM prompt_reactor_items i
         LEFT JOIN owner_graphics_presets g ON g.id=i.graphic_id
        WHERE i.status='queued' OR (i.status='aired' AND g.id IS NOT NULL) ORDER BY i.created LIMIT 100`),
    dbAll<Record<string, unknown>>("SELECT id,actor,question,answer,sponsor,created FROM prompt_reactor_log WHERE action='aired' ORDER BY created DESC LIMIT 20"),
    showKey(),
    limitDollars(),
  ]);
  const [spend, used] = await Promise.all([
    dbGet<{ micros: number | string }>("SELECT micros FROM prompt_reactor_spend WHERE show_key=?", [key]),
    dbAll<{ message_id: number | string }>("SELECT message_id FROM prompt_reactor_items WHERE message_id IS NOT NULL AND status<>'removed' ORDER BY created DESC LIMIT 300"),
  ]);
  const taken = new Set(used.map((row) => Number(row.message_id)));
  const items: ReactorItem[] = [];
  let onAir: ReactorState["onAir"] = null;
  for (const row of rows) {
    if (row.status === "queued") {
      items.push({ id: row.id, author: row.author, question: row.question, fromChat: row.message_id != null || Boolean(row.author), draft: row.draft ? JSON.parse(row.draft) as PromptDraft : null, draftError: row.draft_error, drafting: drafting(row) });
    } else if (Boolean(Number(row.on_air)) && (!row.expires_at || new Date(String(row.expires_at)).getTime() > Date.now())) {
      onAir = { id: row.id, question: row.question, answer: String(row.on_air_text ?? ""), until: row.expires_at ? new Date(String(row.expires_at)).toISOString() : null };
    }
  }
  return {
    connected: Boolean(promptWriter()),
    live: !key.startsWith("prep-"),
    messages: chat.filter((message) => !message.hidden && !taken.has(message.id)).slice(0, 60).map(({ id, author, body, createdAt }) => ({ id, author, body, createdAt })),
    items,
    onAir,
    history: history.map((row) => ({ id: String(row.id), actor: String(row.actor), question: String(row.question), answer: String(row.answer ?? ""), sponsor: row.sponsor ? String(row.sponsor) : null, at: new Date(Number(row.created)).toISOString() })),
    spentDollars: Number(spend?.micros ?? 0) / 1_000_000,
    limitDollars: limit,
  };
}

/** Adds a chat message to the queue. The message is read from chat again, so its words cannot be changed on the way in. */
export async function queueChatMessage(messageId: unknown, actor: string) {
  await ensureReactorTables();
  const message = Number.isSafeInteger(messageId) ? (await readOwnerChat()).find((entry) => entry.id === messageId && !entry.hidden) : undefined;
  if (!message) throw new ReactorError("That message is no longer in chat.", 404);
  const id = await insertItem(message.id, message.author, message.body, actor);
  await onReactorQuestion();
  return id;
}

/** Adds a question the owner typed, for preparing before a show or reading one out from elsewhere. */
export async function queueOwnQuestion(question: unknown, actor: string) {
  await ensureReactorTables();
  const text = cleanGraphicsText(question, REACTOR_QUESTION_MAX);
  if (!text) throw new ReactorError("Type a question first.");
  return insertItem(null, "", text, actor);
}

async function insertItem(messageId: number | null, author: string, question: string, actor: string) {
  const id = randomUUID();
  // A removed question can be added back; one that is queued or has aired cannot be added twice.
  const row = await dbGet<{ id: string }>(
    `INSERT INTO prompt_reactor_items(id,message_id,author,question,created) VALUES(?,?,?,?,?)
       ON CONFLICT(message_id) DO UPDATE SET status='queued',created=excluded.created WHERE prompt_reactor_items.status='removed' RETURNING id`,
    [id, messageId, author, question, Date.now()]);
  if (!row) throw new ReactorError("That message was already added.", 409);
  await log({ id: row.id, question }, "queued", actor);
  return row.id;
}

/** Asks the AI for a flag and three answers to a question the owner typed. A member's chat message is never sent. The answers are saved for the owner to choose from; nothing goes on screen. */
export async function draftReactorItem(id: unknown, actor: string) {
  await ensureReactorTables();
  const item = await itemById(id);
  if (item.message_id != null || item.author) throw new ReactorError("Members' messages are never sent to the AI. Write your own answer.", 409);
  const writer = promptWriter();
  if (!writer) throw new ReactorError("The AI is not connected. Write your own answer.", 409);
  const now = Date.now();
  const claimed = await dbGet<{ id: string }>("UPDATE prompt_reactor_items SET draft_started=?,draft_error=NULL WHERE id=? AND status='queued' AND (draft_started IS NULL OR draft_started<?) RETURNING id", [now, item.id, now - DRAFT_STALE_MS]);
  if (!claimed) throw new ReactorError("The AI is already working on that one.", 409);

  const finish = (draft: PromptDraft | null, error: string | null) => draft
    ? dbRun("UPDATE prompt_reactor_items SET draft=?,draft_error=NULL,draft_started=NULL WHERE id=?", [JSON.stringify(draft), item.id])
    : dbRun("UPDATE prompt_reactor_items SET draft_error=?,draft_started=NULL WHERE id=?", [error, item.id]);
  try {
    const { draft } = await withinAiLimit(writer.maxCostMicros, "This show's AI limit is reached. Raise it, or write your own answer.", () => writer.write(item.question));
    await finish(draft, null);
    await log(item, "drafted", actor);
  } catch (error) {
    // Shown on the question, next to the box where the owner can write an answer instead.
    if (!(error instanceof PromptWriterError)) console.error("Prompt Reactor draft failed:", error);
    await finish(null, error instanceof PromptWriterError ? error.message : "The AI answer did not come through. Try again or write your own.");
  }
}

/** Puts the owner's chosen words on screen, in place of any Prompt Reactor card already there. */
export async function airReactorItem(input: { id?: unknown; answer?: unknown; sponsor?: unknown; seconds?: unknown }, actor: string, actorEmail: string) {
  await ensureReactorTables();
  const item = await itemById(input.id);
  const answer = cleanGraphicsText(input.answer, REACTOR_ANSWER_MAX + 1);
  if (!answer) throw new ReactorError("Choose or write an answer first.");
  if (answer.length > REACTOR_ANSWER_MAX) throw new ReactorError(`Keep the answer to ${REACTOR_ANSWER_MAX} characters so it fits on screen.`);
  const sponsor = cleanGraphicsText(input.sponsor, REACTOR_SPONSOR_MAX) || null;
  const seconds = REACTOR_SECONDS.includes(Number(input.seconds)) ? Number(input.seconds) : 30;
  if (item.message_id != null) {
    const message = await dbGet<{ hidden: unknown }>("SELECT hidden FROM sir_live_chat_messages WHERE id=?", [Number(item.message_id)]);
    if (message && Boolean(Number(message.hidden))) throw new ReactorError("That message was hidden in chat, so it can't go on screen.", 409);
  }
  await ensureLiveState();
  await dbTransaction(async () => {
    const claimed = await dbGet<{ id: string }>("UPDATE prompt_reactor_items SET status='aired' WHERE id=? AND status='queued' RETURNING id", [item.id]);
    if (!claimed) throw new ReactorError("That answer already went on air.", 409);
    await dbRun("DELETE FROM owner_graphics_presets WHERE id IN (SELECT graphic_id FROM prompt_reactor_items WHERE graphic_id IS NOT NULL)");
    const graphic = await saveGraphicPreset({
      // Stored as a quote: the dashboard's Lower Third switch picks the newest lower third, and must not pick this.
      type: "SCRIPTURE",
      content_primary: answer,
      content_secondary: encodeGraphicsPresetMetadata({ ...PROMPT_CARD_METADATA, secondaryText: cleanGraphicsText(item.author ? `${item.author}: ${item.question}` : item.question, 260), sponsorText: sponsor }),
      duration_seconds: seconds,
      is_active_on_stream: true,
    }, actorEmail);
    await dbRun("UPDATE prompt_reactor_items SET graphic_id=? WHERE id=?", [graphic.id, item.id]);
    await log(item, "aired", actor, answer, sponsor);
  });
  await onReactorAired();
}

/** Takes the card off screen. */
export async function clearReactorCard(actor: string) {
  await ensureReactorTables();
  const row = await dbGet<ItemRow>("SELECT i.* FROM prompt_reactor_items i JOIN owner_graphics_presets g ON g.id=i.graphic_id ORDER BY g.created_at DESC LIMIT 1");
  await dbRun("DELETE FROM owner_graphics_presets WHERE id IN (SELECT graphic_id FROM prompt_reactor_items WHERE graphic_id IS NOT NULL)");
  if (row) await log(row, "taken off air", actor);
}

export async function removeReactorItem(id: unknown, actor: string) {
  await ensureReactorTables();
  const item = await itemById(id);
  const removed = await dbGet<{ id: string }>("UPDATE prompt_reactor_items SET status='removed' WHERE id=? AND status='queued' RETURNING id", [item.id]);
  if (!removed) throw new ReactorError("That answer already went on air.", 409);
  await log(item, "removed", actor);
}

export async function setReactorLimit(dollars: unknown) {
  await ensureReactorTables();
  if (!REACTOR_LIMITS.includes(Number(dollars))) throw new ReactorError("Choose one of the listed limits.");
  await dbRun("INSERT INTO network_settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", [LIMIT_KEY, String(Number(dollars))]);
}
