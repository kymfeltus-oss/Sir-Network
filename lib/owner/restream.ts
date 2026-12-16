import { dbGet, dbRun } from "@/lib/db";

/* Restream (multistreaming) backend: list the destinations connected in the user's Restream account and switch
   each one on or off. vMix/OBS sends one stream to Restream; Restream forwards it to every switched-on channel
   (YouTube, Facebook, Twitch, and Instagram/TikTok when those accounts allow live stream keys).

   Sign-in to Restream (set in Vercel / .env.local, never in code):
   - RESTREAM_ACCESS_TOKEN: an OAuth access token. Restream access tokens expire after about an hour, so also set
   - RESTREAM_CLIENT_ID, RESTREAM_CLIENT_SECRET, RESTREAM_REFRESH_TOKEN: then expired tokens renew themselves.
     Renewed tokens are kept in network_settings (server-side only; no route returns them).
   - RESTREAM_CHANNEL_IDS (optional, comma-separated): show only these channel ids. */

const API = "https://api.restream.io/v2";
const STREAMING_UPDATES_WS = "wss://streaming.api.restream.io/ws";
const TOKEN_URL = "https://api.restream.io/oauth/token";
const ACCESS_KEY = "restream.access_token";
const REFRESH_KEY = "restream.refresh_token";
const EXPIRES_KEY = "restream.access_expires_at";

export class RestreamError extends Error {
  constructor(message: string, public readonly status = 502) {
    super(message);
    this.name = "RestreamError";
  }
}

export type RestreamHealthStatus = "not-configured" | "authorization-required" | "connected" | "unavailable";
export type RestreamDeliveryStatus = "disabled" | "unknown" | "connecting" | "connected" | "disconnected";
export type RestreamMetadataStatus = "available" | "unavailable" | "not-requested";

export type RestreamChannel = {
  id: number;
  platformId: number | null;
  platform: string;
  name: string;
  url: string | null;
  active: boolean;
  title: string | null;
  description: string | null;
  metadataStatus: RestreamMetadataStatus;
  metadataError: string | null;
  deliveryStatus: RestreamDeliveryStatus;
  deliveryDetail: string | null;
  deliveryUpdatedAt: string | null;
};

export type RestreamHealth = {
  status: RestreamHealthStatus;
  providerReachable: boolean;
  checkedAt: string;
  latencyMs: number | null;
  channelCount: number | null;
  message: string;
};

export type RestreamSnapshot = {
  configured: boolean;
  health: RestreamHealth;
  channels: RestreamChannel[];
  message: string | null;
};

function env(name: string) {
  return String(process.env[name] || "").trim();
}

async function setting(key: string) {
  const row = await dbGet<{ value: string }>("SELECT value FROM network_settings WHERE key=?", [key]);
  return row ? String(row.value) : "";
}

async function saveSetting(key: string, value: string) {
  await dbRun("INSERT INTO network_settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", [key, value]);
}

export function restreamConfigured() {
  return Boolean(env("RESTREAM_ACCESS_TOKEN") || (env("RESTREAM_REFRESH_TOKEN") && env("RESTREAM_CLIENT_ID") && env("RESTREAM_CLIENT_SECRET")));
}

async function refreshAccessToken() {
  const clientId = env("RESTREAM_CLIENT_ID");
  const clientSecret = env("RESTREAM_CLIENT_SECRET");
  const refreshToken = (await setting(REFRESH_KEY)) || env("RESTREAM_REFRESH_TOKEN");
  if (!clientId || !clientSecret || !refreshToken) return null;
  const response = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString("base64")}` },
    body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: refreshToken }).toString(),
    cache: "no-store",
    signal: AbortSignal.timeout(10_000),
  }).catch(() => null);
  if (!response?.ok) return null;
  const body = await response.json().catch(() => ({})) as { access_token?: string; refresh_token?: string; expires_in?: number };
  if (!body.access_token) return null;
  await saveSetting(ACCESS_KEY, body.access_token);
  if (body.refresh_token) await saveSetting(REFRESH_KEY, body.refresh_token);
  await saveSetting(EXPIRES_KEY, String(Date.now() + Math.max(60, Number(body.expires_in || 3600) - 60) * 1000));
  return body.access_token;
}

async function accessToken(forceRefresh = false) {
  if (!forceRefresh) {
    const stored = await setting(ACCESS_KEY);
    if (stored && Number(await setting(EXPIRES_KEY)) > Date.now()) return stored;
    if (!stored && env("RESTREAM_ACCESS_TOKEN")) return env("RESTREAM_ACCESS_TOKEN");
  }
  return (await refreshAccessToken()) || env("RESTREAM_ACCESS_TOKEN") || null;
}

async function restreamFetch(path: string, init: RequestInit = {}) {
  if (!restreamConfigured()) throw new RestreamError("Restream isn't connected yet. Add the Restream sign-in token to the site settings.", 503);
  let token = await accessToken();
  if (!token) throw new RestreamError("Restream authorization is required. Reconnect Restream.", 401);
  const send = (bearer: string) => fetch(`${API}${path}`, { ...init, headers: { ...(init.headers || {}), Authorization: `Bearer ${bearer}`, "Content-Type": "application/json" }, cache: "no-store", signal: AbortSignal.timeout(10_000) });
  let response = await send(token).catch(() => null);
  if (response?.status === 401) {
    token = await accessToken(true);
    if (token) response = await send(token).catch(() => null);
  }
  if (!response) throw new RestreamError("Restream did not answer. Try again.", 504);
  if (response.status === 401 || response.status === 403) throw new RestreamError("Restream authorization is required. Reconnect Restream.", response.status);
  if (!response.ok) throw new RestreamError(`Restream refused the request (${response.status}).`, 502);
  return response;
}

async function responseJson<T>(response: Response, fallback: T): Promise<T> {
  const text = await response.text().catch(() => "");
  if (!text.trim()) return fallback;
  try {
    return JSON.parse(text) as T;
  } catch {
    return fallback;
  }
}

function safeInteger(value: unknown) {
  const number = Number(value);
  return Number.isSafeInteger(number) && number > 0 ? number : null;
}

function booleanValue(value: unknown) {
  return value === true || value === 1 || value === "1";
}

function textValue(value: unknown) {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

let platformNames: Map<number, string> | null = null;

async function platforms() {
  if (platformNames) return platformNames;
  const response = await fetch(`${API}/platform/all`, { cache: "no-store", signal: AbortSignal.timeout(10_000) }).catch(() => null);
  const list = response?.ok ? await response.json().catch(() => []) as { id?: number; name?: string }[] : [];
  const names = new Map<number, string>();
  for (const item of Array.isArray(list) ? list : []) if (typeof item.id === "number" && item.name) names.set(item.id, String(item.name));
  if (names.size) platformNames = names;
  return names;
}

function allowedIds() {
  return env("RESTREAM_CHANNEL_IDS").split(",").map((item) => Number(item.trim())).filter((item) => Number.isSafeInteger(item) && item > 0);
}

type RestreamChannelRow = Record<string, unknown>;

function channelRowList(payload: unknown): RestreamChannelRow[] {
  if (Array.isArray(payload)) return payload.filter((item): item is RestreamChannelRow => Boolean(item && typeof item === "object" && !Array.isArray(item)));
  if (payload && typeof payload === "object") {
    const channels = (payload as { channels?: unknown }).channels;
    if (Array.isArray(channels)) return channels.filter((item): item is RestreamChannelRow => Boolean(item && typeof item === "object" && !Array.isArray(item)));
  }
  return [];
}

function channelFromRow(row: RestreamChannelRow, names: Map<number, string>, includeMetadata: boolean): RestreamChannel | null {
  const id = safeInteger(row.id);
  if (!id) return null;
  const platformId = safeInteger(row.platformId ?? row.streamingPlatformId);
  const active = booleanValue(row.active ?? row.enabled);
  return {
    id,
    platformId,
    platform: textValue(row.platform) || (platformId ? names.get(platformId) : null) || (platformId ? `Platform ${platformId}` : "Unknown platform"),
    name: textValue(row.displayName) || textValue(row.identifier) || textValue(row.channelUrl) || textValue(row.url) || "Restream destination",
    url: textValue(row.channelUrl) || textValue(row.url),
    active,
    title: null,
    description: null,
    metadataStatus: includeMetadata ? "unavailable" : "not-requested",
    metadataError: null,
    deliveryStatus: active ? "unknown" : "disabled",
    deliveryDetail: active ? "Awaiting live delivery status." : "Disabled in Restream.",
    deliveryUpdatedAt: null,
  };
}

export async function getRestreamChannelMetadata(channelId: number) {
  if (!Number.isSafeInteger(channelId) || channelId <= 0) throw new RestreamError("A valid Restream channel is required.", 400);
  const payload = await responseJson<{ title?: unknown; description?: unknown }>(await restreamFetch(`/user/channel-meta/${channelId}`), {});
  return { title: textValue(payload.title), description: textValue(payload.description) };
}

export async function updateRestreamChannelMetadata(channelId: number, title: string, description?: string) {
  if (!Number.isSafeInteger(channelId) || channelId <= 0) throw new RestreamError("A valid Restream channel is required.", 400);
  const nextTitle = title.trim();
  if (!nextTitle) throw new RestreamError("A destination title is required.", 400);
  if (nextTitle.length > 200) throw new RestreamError("Destination title must be 200 characters or fewer.", 400);
  const nextDescription = typeof description === "string" ? description.trim().slice(0, 2_000) : "";
  await restreamFetch(`/user/channel-meta/${channelId}`, {
    method: "PATCH",
    body: JSON.stringify({ title: nextTitle, ...(nextDescription ? { description: nextDescription } : {}) }),
  });
  return { channelId, title: nextTitle, description: nextDescription || null };
}

type DeliveryUpdate = {
  status: RestreamDeliveryStatus;
  detail: string;
  updatedAt: string | null;
};

function deliveryUpdateFromMessage(payload: unknown): { channelId: number; update: DeliveryUpdate } | null {
  if (!payload || typeof payload !== "object") return null;
  const message = payload as Record<string, unknown>;
  const channelId = safeInteger(message.channelId);
  if (!channelId) return null;
  const action = String(message.action || "");
  const streaming = message.streaming && typeof message.streaming === "object" ? message.streaming as Record<string, unknown> : {};
  const rawStatus = String(streaming.status || "").toUpperCase();
  let status: RestreamDeliveryStatus | null = null;
  let detail = "Restream delivery status received.";
  if (action === "updateOutgoing") {
    if (rawStatus === "CONNECTING") status = "connecting";
    if (rawStatus === "CONNECTED") status = "connected";
    if (rawStatus === "DISCONNECTED") status = "disconnected";
    detail = rawStatus ? `Outgoing delivery ${rawStatus.toLowerCase()}.` : detail;
  } else if (action === "updateStatuses") {
    status = message.online === true ? "connected" : "disconnected";
    detail = message.online === true ? "Destination reports live." : "Destination reports offline.";
  } else if (action === "deleteOutgoing") {
    status = "disconnected";
    detail = "Restream stopped delivery to this destination.";
  }
  if (!status) return null;
  const rawTime = Number(message.updatedAt || message.createdAt || 0);
  const updatedAtNumber = rawTime > 0 && rawTime < 10_000_000_000 ? rawTime * 1_000 : rawTime;
  return {
    channelId,
    update: {
      status,
      detail,
      updatedAt: Number.isFinite(updatedAtNumber) && updatedAtNumber > 0 ? new Date(updatedAtNumber).toISOString() : null,
    },
  };
}

async function probeDeliveryStates(channelIds: number[]) {
  const states = new Map<number, DeliveryUpdate>();
  if (!channelIds.length) return states;
  const token = await accessToken().catch(() => null);
  const Socket = globalThis.WebSocket;
  if (!token || typeof Socket !== "function") return states;
  await new Promise<void>((resolve) => {
    let finished = false;
    let socket: WebSocket | null = null;
    const timeoutId = setTimeout(finish, 2_500);
    function finish() {
      if (finished) return;
      finished = true;
      clearTimeout(timeoutId);
      try { socket?.close(); } catch { /* provider socket is best effort */ }
      resolve();
    }
    try {
      socket = new Socket(`${STREAMING_UPDATES_WS}?accessToken=${encodeURIComponent(token)}`);
    } catch {
      finish();
      return;
    }
    socket.addEventListener("message", (event) => {
      const raw = typeof event.data === "string" ? event.data : "";
      if (!raw) return;
      let payload: unknown;
      try {
        payload = JSON.parse(raw) as unknown;
      } catch {
        return;
      }
      const parsed = deliveryUpdateFromMessage(payload);
      if (!parsed || !channelIds.includes(parsed.channelId)) return;
      states.set(parsed.channelId, parsed.update);
      if (states.size >= channelIds.length) {
        finish();
      }
    });
    socket.addEventListener("error", finish);
    socket.addEventListener("close", finish);
  });
  return states;
}

export async function listRestreamChannels(options: { includeMetadata?: boolean; includeDelivery?: boolean } = {}): Promise<RestreamChannel[]> {
  const includeMetadata = options.includeMetadata !== false;
  const includeDelivery = options.includeDelivery !== false;
  const response = await restreamFetch("/user/channels");
  const payload = await responseJson<unknown>(response, []);
  const names = await platforms();
  const allowed = allowedIds();
  const channels = channelRowList(payload)
    .map((row) => channelFromRow(row, names, includeMetadata))
    .filter((channel): channel is RestreamChannel => Boolean(channel))
    .filter((channel) => !allowed.length || allowed.includes(channel.id));

  if (includeMetadata) {
    await Promise.all(channels.map(async (channel) => {
      try {
        const metadata = await getRestreamChannelMetadata(channel.id);
        channel.title = metadata.title;
        channel.description = metadata.description;
        channel.metadataStatus = "available";
        channel.metadataError = null;
      } catch (error) {
        channel.metadataStatus = "unavailable";
        channel.metadataError = error instanceof Error ? error.message : "Destination metadata is unavailable.";
      }
    }));
  }

  if (includeDelivery) {
    const delivery = await probeDeliveryStates(channels.filter((channel) => channel.active).map((channel) => channel.id));
    for (const channel of channels) {
      const update = delivery.get(channel.id);
      if (!channel.active) {
        channel.deliveryStatus = "disabled";
        channel.deliveryDetail = "Disabled in Restream.";
      } else if (update) {
        channel.deliveryStatus = update.status;
        channel.deliveryDetail = update.detail;
        channel.deliveryUpdatedAt = update.updatedAt;
      }
    }
  }
  return channels;
}

function healthForError(error: unknown, checkedAt: string, latencyMs: number | null): RestreamHealth {
  const message = error instanceof Error ? error.message : "Restream is unavailable right now.";
  const authorizationRequired = (error instanceof RestreamError && [401, 403].includes(error.status))
    || /authorization|authori[sz]ation|token|sign-in|reconnect/i.test(message);
  return {
    status: authorizationRequired ? "authorization-required" : "unavailable",
    providerReachable: false,
    checkedAt,
    latencyMs,
    channelCount: null,
    message,
  };
}

export async function getRestreamHealth(): Promise<RestreamHealth> {
  const checkedAt = new Date().toISOString();
  if (!restreamConfigured()) {
    return { status: "not-configured", providerReachable: false, checkedAt, latencyMs: null, channelCount: null, message: "Restream is not configured." };
  }
  const startedAt = Date.now();
  try {
    const channels = await listRestreamChannels({ includeMetadata: false, includeDelivery: false });
    return {
      status: "connected",
      providerReachable: true,
      checkedAt,
      latencyMs: Date.now() - startedAt,
      channelCount: channels.length,
      message: channels.length ? "Restream API connected." : "Restream API connected, but no destinations are connected.",
    };
  } catch (error) {
    return healthForError(error, checkedAt, Date.now() - startedAt);
  }
}

export async function getRestreamSnapshot(): Promise<RestreamSnapshot> {
  const checkedAt = new Date().toISOString();
  if (!restreamConfigured()) {
    return {
      configured: false,
      health: { status: "not-configured", providerReachable: false, checkedAt, latencyMs: null, channelCount: null, message: "Restream is not configured." },
      channels: [],
      message: "Restream isn't connected yet. Add the Restream sign-in token to the site settings.",
    };
  }
  const startedAt = Date.now();
  try {
    const channels = await listRestreamChannels({ includeMetadata: true, includeDelivery: true });
    const health: RestreamHealth = {
      status: "connected",
      providerReachable: true,
      checkedAt,
      latencyMs: Date.now() - startedAt,
      channelCount: channels.length,
      message: channels.length ? "Restream API connected." : "Restream API connected, but no destinations are connected.",
    };
    return { configured: true, health, channels, message: null };
  } catch (error) {
    const health = healthForError(error, checkedAt, Date.now() - startedAt);
    return { configured: true, health, channels: [], message: health.message };
  }
}

export async function setRestreamChannelActive(channelId: number, active: boolean) {
  if (!Number.isSafeInteger(channelId) || channelId <= 0) throw new RestreamError("A valid Restream channel is required.", 400);
  const allowed = allowedIds();
  if (allowed.length && !allowed.includes(channelId)) throw new RestreamError("That Restream channel isn't one of this show's destinations.", 403);
  await restreamFetch(`/user/channel/${channelId}`, { method: "PATCH", body: JSON.stringify({ active }) });
  return { id: channelId, active };
}
