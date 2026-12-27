import { createHash } from "node:crypto";
import { dbAll, dbGet, dbRun, ensureDatabaseSchema, type DbRow } from "@/lib/db";
import { destinationUrls } from "@/lib/live/destinations";
import type { RelayBlock, RelayPhase, RelaySnapshot, RelayTargetStatus } from "@/lib/live/relay-types";
import { livekitUrl } from "@/lib/live/livekit-url";
import { ensureLiveState } from "@/lib/live/state";

/* One row per live session in live_relays. The camera page joins a LiveKit room of its own and publishes one picture and
   one sound; a participant egress sends those to all active destinations. That egress ends by itself when the camera
   page leaves the room, so a crashed page cannot leave a platform on air even if the stop call here never happens. */

const HOST_IDENTITY = "host";
const REQUEST_SECONDS = 8;
/** LiveKit is asked at most this often, however many control pages are open. */
const REFRESH_MS = 3_000;
/** A start that never finished (its server went away) may be taken over after this long. */
const STUCK_START_MS = 40_000;
const REFUSED = "The platform did not accept the stream. Turn it off, check its server URL and stream key, then turn it on again.";

type Target = { id: number; status: RelayTargetStatus; detail: string; mark: string };
type RelayRow = DbRow & { session_id: string; room: string; egress_id: string | null; status: string; targets: string; detail: string; updated: number | string };

export class RelayError extends Error {
  constructor(message: string, readonly status = 409) { super(message); }
}

export function config() {
  const url = livekitUrl();
  const key = process.env.LIVEKIT_API_KEY?.trim();
  const secret = process.env.LIVEKIT_API_SECRET?.trim();
  return url && key && secret ? { url, api: url.replace(/^ws/, "http"), key, secret } : null;
}

async function livekit() {
  const settings = config();
  if (!settings) throw new RelayError("LiveKit is not set up on this server.", 503);
  const sdk = await import("livekit-server-sdk");
  const options = { requestTimeout: REQUEST_SECONDS };
  return {
    sdk,
    settings,
    egress: new sdk.EgressClient(settings.api, settings.key, settings.secret, options),
    rooms: new sdk.RoomServiceClient(settings.api, settings.key, settings.secret, options),
  };
}

/** Recognises a destination's address in LiveKit's answers without keeping the stream key anywhere. */
const markOf = (url: string) => createHash("sha256").update(url).digest("hex");
const roomOf = (sessionId: string) => `sir-live-${sessionId}`;

async function liveSessionId(): Promise<string | null> {
  const state = await ensureLiveState();
  if (!state.is_live || state.publish_mode !== "browser_camera") return null;
  const row = await dbGet<{ id: string }>("SELECT id FROM live_sessions WHERE status=? ORDER BY created_at DESC LIMIT 1", ["live"]);
  return row ? String(row.id) : null;
}

async function membersOnly() {
  const gate = await dbGet<{ min_tier_rank: number }>("SELECT min_tier_rank FROM society_live_gate WHERE id=?", ["current"]);
  return Number(gate?.min_tier_rank ?? 0) > 0;
}

async function blockOf(sessionId: string | null): Promise<RelayBlock> {
  if (!config()) return "not-configured";
  if (!sessionId) return "not-live";
  if (await membersOnly()) return "members-only";
  const active = await dbGet<{ total: number | string }>("SELECT COUNT(*) AS total FROM stream_destinations WHERE active=1");
  return Number(active?.total ?? 0) > 0 ? null : "no-destinations";
}

const BLOCK_TEXT: Record<Exclude<RelayBlock, null>, string> = {
  "not-configured": "LiveKit is not set up on this server.",
  "not-live": "Go live from the camera page first.",
  "members-only": "Members-only lives are not sent to other platforms.",
  "no-destinations": "No platform is turned on.",
};

const rowOf = (sessionId: string) => dbGet<RelayRow>("SELECT * FROM live_relays WHERE session_id=?", [sessionId]);

function targetsOf(row: RelayRow): Target[] {
  try { return JSON.parse(row.targets) as Target[]; } catch { return []; }
}

function errorCode(error: unknown) {
  return typeof error === "object" && error !== null && "code" in error ? String((error as { code?: unknown }).code) : "";
}

/** Names and codes only: LiveKit's messages can repeat the address, which holds the stream key. */
function logFailure(what: string, error: unknown) {
  console.error(`[live/relay] ${what} failed:`, error instanceof Error ? error.name : "unknown", errorCode(error));
}

function startFailure(error: unknown) {
  const code = errorCode(error);
  if (code === "resource_exhausted") return "LiveKit refused to start: this month's streaming minutes are used up, or too many streams are running.";
  if (code === "unauthenticated" || code === "permission_denied") return "LiveKit did not accept the API key. Check the LIVEKIT settings.";
  return "LiveKit could not start sending. Try again.";
}

/** A short-lived pass for the camera page, for the room of the live that is on now. It can publish and nothing else. */
export async function relayPass() {
  const sessionId = await liveSessionId();
  const blocked = await blockOf(sessionId);
  if (blocked || !sessionId) throw new RelayError(BLOCK_TEXT[blocked ?? "not-live"]);
  const { sdk, settings } = await livekit();
  const token = new sdk.AccessToken(settings.key, settings.secret, { identity: HOST_IDENTITY, ttl: "10m" });
  token.addGrant({ room: roomOf(sessionId), roomJoin: true, canPublish: true, canSubscribe: false, canPublishData: false });
  return { url: settings.url, token: await token.toJwt() };
}

/** Starts sending, once the camera page is in the room. Safe to call again: a running relay is left alone. */
export async function startRelay(portrait: boolean): Promise<void> {
  const sessionId = await liveSessionId();
  if (!sessionId) throw new RelayError(BLOCK_TEXT["not-live"]);
  const { sdk, egress } = await livekit();
  const current = await rowOf(sessionId);
  if (current) await refresh(current, true);

  // One caller wins the claim. Everything is checked after it, so a stop that lands in between is seen below.
  const room = roomOf(sessionId);
  const claimedAt = Date.now();
  const claimed = await dbAll<RelayRow>(
    `INSERT INTO live_relays(session_id,room,egress_id,status,targets,detail,created,updated) VALUES(?,?,NULL,'starting','[]','',?,?)
     ON CONFLICT(session_id) DO UPDATE SET egress_id=NULL,status='starting',targets='[]',detail='',updated=excluded.updated
       WHERE live_relays.status IN ('waiting','ended','failed') OR (live_relays.status='starting' AND live_relays.updated<?)
     RETURNING *`,
    [sessionId, room, claimedAt, claimedAt, claimedAt - STUCK_START_MS],
  );
  if (!claimed.length) return;
  const settle = async (status: "ended" | "failed", detail: string) => {
    await dbRun("UPDATE live_relays SET status=?,detail=?,updated=? WHERE session_id=? AND status='starting'", [status, detail, Date.now(), sessionId]);
  };

  let egressId = "";
  try {
    const blocked = await blockOf(await liveSessionId());
    if (blocked) { await settle("ended", BLOCK_TEXT[blocked]); throw new RelayError(BLOCK_TEXT[blocked]); }
    const { ready, unreadable } = await destinationUrls();
    const targets: Target[] = [
      ...ready.map(({ id, url }) => ({ id, status: "connecting" as const, detail: "", mark: markOf(url) })),
      ...unreadable.map((id) => ({ id, status: "error" as const, detail: "The saved stream key cannot be read. Enter it again.", mark: "" })),
    ];
    if (!ready.length) { await settle("failed", "No stream key could be read. Enter the keys again."); throw new RelayError("No stream key could be read. Enter the keys again."); }

    // Left over from a start that was cut off: two at once would send every platform the show twice.
    for (const old of await egress.listEgress({ roomName: room, active: true })) await egress.stopEgress(old.egressId);

    const encodingOptions = new sdk.EncodingOptions({
      width: portrait ? 720 : 1280, height: portrait ? 1280 : 720, framerate: 30,
      videoCodec: sdk.VideoCodec.H264_MAIN, videoBitrate: 3_000, keyFrameInterval: 2,
      audioCodec: sdk.AudioCodec.AAC, audioBitrate: 128, audioFrequency: 44_100,
    });
    const send = (output: ConstructorParameters<typeof sdk.StreamOutput>[0]) =>
      egress.startParticipantEgress(room, HOST_IDENTITY, { stream: new sdk.StreamOutput({ protocol: sdk.StreamProtocol.RTMP, ...output }) }, { encodingOptions });
    const info = await send({ destinations: ready.map(({ id, url }) => new sdk.StreamDestination({ id: String(id), url })) });
    egressId = info.egressId;
    const kept = await dbAll("UPDATE live_relays SET egress_id=?,targets=?,status='running',updated=? WHERE session_id=? AND status='starting' AND updated=? RETURNING session_id", [egressId, JSON.stringify(targets), Date.now(), sessionId, claimedAt]);
    // Stopped, or taken over, while LiveKit was starting.
    if (!kept.length) await egress.stopEgress(egressId);
    // Switches flipped while LiveKit was starting.
    else await syncRelayDestinations();
  } catch (error) {
    if (error instanceof RelayError) throw error;
    logFailure("start", error);
    if (egressId) await egress.stopEgress(egressId).catch((stopError: unknown) => logFailure("stop after a failed start", stopError));
    await settle("failed", startFailure(error));
    throw new RelayError(startFailure(error), 502);
  }
}

/** Brings the row up to date with LiveKit. A failed question leaves it as it was. */
async function refresh(row: RelayRow, now = false): Promise<RelayRow> {
  if (row.status !== "running" || !row.egress_id || (!now && Date.now() - Number(row.updated) < REFRESH_MS)) return row;
  try {
    const { sdk, egress } = await livekit();
    const [info] = await egress.listEgress({ egressId: row.egress_id });
    if (!info) return row;
    const { EgressStatus } = sdk;
    const over = info.status >= EgressStatus.EGRESS_COMPLETE;
    const failed = info.status > EgressStatus.EGRESS_COMPLETE;
    const running = info.status === EgressStatus.EGRESS_ACTIVE;
    const targets = targetsOf(row).map((target): Target => {
      // The last one counts: a platform switched off and on again is listed twice.
      const stream = info.streamResults.filter((item) => item.id === String(target.id)).at(-1);
      if (!stream) return over && target.status !== "error" ? { ...target, status: failed ? "error" : "standby" } : target;
      if (stream.status === 2) return { ...target, status: "error", detail: REFUSED };
      if (over) return { ...target, status: failed ? "error" : "standby", detail: "" };
      if (stream.status === 1) return { ...target, status: "standby", detail: "The platform ended this stream." };
      return { ...target, status: running && Number(stream.startedAt) > 0 ? "live" : "connecting", detail: "" };
    });
    const status = failed ? "failed" : over ? "ended" : "running";
    const detail = info.status === EgressStatus.EGRESS_LIMIT_REACHED ? "LiveKit stopped sending: a time or usage limit was reached." : failed ? "Sending to the platforms stopped." : "";
    const next = { ...row, status, detail, targets: JSON.stringify(targets), updated: Date.now() };
    // Only over the exact row that was read, so a stop or a switch made meanwhile is never undone.
    const kept = await dbAll("UPDATE live_relays SET status=?,detail=?,targets=?,updated=? WHERE session_id=? AND status='running' AND egress_id=? AND targets=? RETURNING session_id", [status, detail, next.targets, next.updated, row.session_id, row.egress_id, row.targets]);
    return kept.length ? next : (await rowOf(row.session_id)) ?? next;
  } catch (error) {
    logFailure("status check", error);
    return row;
  }
}

export async function relaySnapshot(): Promise<RelaySnapshot> {
  await ensureDatabaseSchema();
  const sessionId = await liveSessionId();
  const blocked = await blockOf(sessionId);
  const found = sessionId ? await rowOf(sessionId) : null;
  if (!found) return { phase: "off", blocked, targets: [], detail: "" };
  const row = await refresh(found);
  return { phase: row.status as RelayPhase, blocked, targets: targetsOf(row).map(({ id, status, detail }) => ({ id, status, detail })), detail: row.detail };
}

/** Whether a destination is part of the relay that is sending now, so its address must not change underneath it. */
export async function relayIsUsing(id: number): Promise<boolean> {
  const rows = await dbAll<RelayRow>("SELECT * FROM live_relays WHERE status IN ('starting','running')");
  return rows.some((row) => row.status === "starting" || targetsOf(row).some((target) => target.id === id));
}

/** After a platform was turned on or off during a live: adds it to, or takes it out of, what is being sent. */
export async function syncRelayDestinations(turnedOn = false): Promise<void> {
  const row = await dbGet<RelayRow>("SELECT * FROM live_relays WHERE status='running' ORDER BY created DESC LIMIT 1");
  if (!row?.egress_id) {
    // Sending had stopped, usually because of a wrong key. A platform turned on now asks the camera page to try again.
    const sessionId = turnedOn ? await liveSessionId() : null;
    if (sessionId) await dbRun("UPDATE live_relays SET status='waiting',detail='',targets='[]',updated=? WHERE session_id=? AND status IN ('ended','failed')", [Date.now(), sessionId]);
    return;
  }
  const { ready, all } = await destinationUrls();
  const targets = targetsOf(row);
  const added = ready.filter(({ id }) => !targets.some((target) => target.id === id));
  const removed = targets.filter((target) => !ready.some(({ id }) => id === target.id) && all.some((item) => item.id === target.id && !item.active));
  if (!added.length && !removed.length) return;
  if (targets.length + added.length === removed.length) { await stopRelay(row.session_id); return; }
  const next: Target[] = [
    ...targets.filter((target) => !removed.includes(target)),
    ...added.map(({ id, url }) => ({ id, status: "connecting" as const, detail: "", mark: markOf(url) })),
  ];
  // One that failed is already gone from the egress, and asking to remove it again would refuse the whole change.
  const removeUrls = all.filter((item) => item.url && removed.some((target) => target.id === item.id && target.mark === markOf(item.url!) && target.status !== "error")).map((item) => item.url!);
  const { sdk, egress } = await livekit();
  try {
    if (added.length || removeUrls.length) await egress.updateStream(row.egress_id, [], removeUrls, added.map(({ id, url }) => new sdk.StreamDestination({ id: String(id), url })));
  } catch (error) {
    logFailure("switching a platform", error);
    throw new RelayError("LiveKit could not change what is being sent.", 502);
  }
  await dbRun("UPDATE live_relays SET targets=?,updated=? WHERE session_id=? AND status='running'", [JSON.stringify(next), Date.now(), row.session_id]);
}

/** Stops every platform. Never throws and never waits long: it runs while a broadcast is being ended. */
export async function stopRelay(sessionId?: string): Promise<void> {
  try {
    const rows = await dbAll<RelayRow>(`UPDATE live_relays SET status='ended',detail='',updated=? WHERE status IN ('starting','running')${sessionId ? " AND session_id=?" : ""} RETURNING *`, sessionId ? [Date.now(), sessionId] : [Date.now()]);
    if (!rows.length || !config()) return;
    const { egress, rooms } = await livekit();
    // Either one is enough: closing the room puts the camera page out, which ends the egress too.
    await Promise.all(rows.flatMap((row) => [
      row.egress_id ? egress.stopEgress(row.egress_id).catch((error: unknown) => logFailure("stop", error)) : null,
      rooms.deleteRoom(row.room).catch((error: unknown) => logFailure("closing the room", error)),
    ]));
  } catch (error) {
    logFailure("stop", error);
  }
}
