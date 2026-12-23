import { isIP } from "node:net";
import { dbAll, dbGet, dbInsert, dbRun, dbTransaction, type DbRow } from "@/lib/db";
import { DESTINATION_TITLE_MAX, MAX_DESTINATIONS, STREAM_PLATFORMS, type StreamDestination, type StreamDestinationsState, type StreamPlatform } from "@/lib/live/destination-platforms";
import { openSecret, sealSecret, secretBoxReady } from "@/lib/live/secret-box";

export const STREAM_KEY_PURPOSE = "stream-destination-key";
const URL_MAX = 500;
const KEY_MAX = 1_000;

type Row = DbRow & { id: number | string; platform: string; server_url: string; key_sealed: string; key_ending: string; title: string; active: unknown; per_show: unknown };

export class DestinationError extends Error {
  constructor(message: string, readonly status = 400) { super(message); }
}

function toDestination(row: Row): StreamDestination {
  return {
    id: Number(row.id),
    platform: row.platform as StreamPlatform,
    serverUrl: row.server_url,
    hasKey: Boolean(row.key_sealed),
    keyEnding: row.key_ending,
    title: row.title,
    active: Number(row.active) === 1,
    perShow: Number(row.per_show) === 1,
  };
}

function text(value: unknown, name: string, max: number): string {
  if (typeof value !== "string") throw new DestinationError(`${name} must be text.`);
  const clean = value.trim();
  if (clean.length > max) throw new DestinationError(`${name} is too long.`);
  return clean;
}

function flag(value: unknown, name: string): boolean {
  if (typeof value !== "boolean") throw new DestinationError(`${name} must be on or off.`);
  return value;
}

function serverUrl(value: unknown): string {
  const clean = text(value, "Server URL", URL_MAX);
  let url: URL;
  try { url = new URL(clean); } catch { throw new DestinationError("Enter the full server URL, starting with rtmps:// or rtmp://."); }
  if (url.protocol !== "rtmps:" && url.protocol !== "rtmp:") throw new DestinationError("The server URL must start with rtmps:// or rtmp://.");
  if (url.username || url.password || url.hash) throw new DestinationError("The server URL must not contain a login or a # part.");
  // Platforms publish names, never bare addresses, so an address or a local name is a mistake or a probe.
  const host = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (isIP(host) || !host.includes(".") || /\.(local|localhost|internal)$/.test(host)) throw new DestinationError("The server URL must be a platform's public address.");
  return clean;
}

function streamKey(value: unknown): string {
  const clean = text(value, "Stream key", KEY_MAX);
  if (!clean) throw new DestinationError("Enter the stream key.");
  if (/\s/.test(clean)) throw new DestinationError("The stream key must not contain spaces.");
  if (/^rtmps?:/i.test(clean)) throw new DestinationError("That is a server URL. Paste only the stream key here.");
  if (!secretBoxReady()) throw new DestinationError("Stream keys cannot be stored yet: STREAM_KEY_ENCRYPTION_KEY is not set up.", 503);
  return clean;
}

const sealed = (key: string) => ({ key_sealed: sealSecret(key, STREAM_KEY_PURPOSE), key_ending: key.length >= 12 ? key.slice(-4) : "" });
const hostOf = (url: string) => new URL(url).host.toLowerCase();
const seconds = () => Math.floor(Date.now() / 1000);

async function audit(actorId: number, action: string, id: number) {
  await dbRun("INSERT INTO audit(actor,action,object_id,created) VALUES(?,?,?,?)", [actorId, `stream_destination.${action}`, id, seconds()]);
}

async function rowOf(id: unknown): Promise<Row> {
  if (!Number.isSafeInteger(id) || Number(id) < 1) throw new DestinationError("Choose a destination.");
  const row = await dbGet<Row>("SELECT * FROM stream_destinations WHERE id=?", [id]);
  if (!row) throw new DestinationError("That destination no longer exists.", 404);
  return row;
}

export async function listDestinations(): Promise<StreamDestinationsState> {
  const rows = await dbAll<Row>("SELECT * FROM stream_destinations ORDER BY id");
  return { destinations: rows.map(toDestination), keyStorageReady: secretBoxReady() };
}

export async function createDestination(actorId: number, body: Record<string, unknown>) {
  const platform = STREAM_PLATFORMS.find((item) => item.id === body.platform);
  if (!platform) throw new DestinationError("Choose a platform.");
  const url = serverUrl(body.serverUrl);
  const key = sealed(streamKey(body.streamKey));
  const title = text(body.title ?? "", "Title", DESTINATION_TITLE_MAX);
  const perShow = flag(body.perShow ?? platform.perShow, "New key each show");
  const active = flag(body.active ?? false, "Send to this platform");
  await dbTransaction(async () => {
    const count = await dbGet<{ total: number | string }>("SELECT COUNT(*) AS total FROM stream_destinations");
    if (Number(count?.total ?? 0) >= MAX_DESTINATIONS) throw new DestinationError(`You can save up to ${MAX_DESTINATIONS} destinations.`, 409);
    const id = await dbInsert(
      "INSERT INTO stream_destinations(platform,server_url,key_sealed,key_ending,title,active,per_show,created,updated,updated_by) VALUES(?,?,?,?,?,?,?,?,?,?)",
      [platform.id, url, key.key_sealed, key.key_ending, title, active ? 1 : 0, perShow ? 1 : 0, seconds(), seconds(), actorId],
    );
    await audit(actorId, "created", Number(id));
  });
}

/** Changes only what is named. A blank stream key means "keep the saved one". */
export async function updateDestination(actorId: number, body: Record<string, unknown>) {
  const row = await rowOf(body.id);
  const changes: Record<string, string | number> = {};
  const newKey = body.streamKey === undefined || body.streamKey === "" ? null : streamKey(body.streamKey);
  if (newKey) Object.assign(changes, sealed(newKey));
  if (body.serverUrl !== undefined) {
    changes.server_url = serverUrl(body.serverUrl);
    // A saved key must not be sent to a different company's server by editing the address alone.
    if (!newKey && row.key_sealed && hostOf(changes.server_url) !== hostOf(row.server_url)) throw new DestinationError("Enter the stream key again when you change the server.");
  }
  if (body.title !== undefined) changes.title = text(body.title, "Title", DESTINATION_TITLE_MAX);
  if (body.active !== undefined) changes.active = flag(body.active, "Send to this platform") ? 1 : 0;
  if (body.perShow !== undefined) changes.per_show = flag(body.perShow, "New key each show") ? 1 : 0;
  const names = Object.keys(changes);
  if (!names.length) throw new DestinationError("Nothing to change.");
  await dbTransaction(async () => {
    await dbRun(`UPDATE stream_destinations SET ${names.map((name) => `${name}=?`).join(",")},updated=?,updated_by=? WHERE id=?`, [...Object.values(changes), seconds(), actorId, Number(row.id)]);
    await audit(actorId, newKey ? "key_replaced" : "updated", Number(row.id));
  });
}

export async function deleteDestination(actorId: number, id: unknown) {
  const row = await rowOf(id);
  await dbTransaction(async () => {
    await dbRun("DELETE FROM stream_destinations WHERE id=?", [Number(row.id)]);
    await audit(actorId, "deleted", Number(row.id));
  });
}

/** Full addresses with their stream keys, for the relay only. Never send these to a browser or a log.
    `ready` are the active ones; `unreadable` are active but their key cannot be opened. */
export async function destinationUrls() {
  const rows = await dbAll<Row>("SELECT * FROM stream_destinations ORDER BY id");
  const all = rows.map((row) => {
    let url: string | null = null;
    try { url = `${row.server_url.replace(/\/+$/, "")}/${openSecret(row.key_sealed, STREAM_KEY_PURPOSE)}`; } catch { /* reported as unreadable */ }
    return { id: Number(row.id), active: Number(row.active) === 1, url };
  });
  return {
    all,
    ready: all.flatMap(({ id, active, url }) => active && url ? [{ id, url }] : []),
    unreadable: all.filter(({ active, url }) => active && !url).map(({ id }) => id),
  };
}
