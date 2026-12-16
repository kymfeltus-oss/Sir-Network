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

export type RestreamChannel = { id: number; platform: string; name: string; url: string | null; active: boolean };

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
  if (!token) throw new RestreamError("Restream sign-in has expired. Reconnect Restream.", 503);
  const send = (bearer: string) => fetch(`${API}${path}`, { ...init, headers: { ...(init.headers || {}), Authorization: `Bearer ${bearer}`, "Content-Type": "application/json" }, cache: "no-store", signal: AbortSignal.timeout(10_000) });
  let response = await send(token).catch(() => null);
  if (response?.status === 401) {
    token = await accessToken(true);
    if (token) response = await send(token).catch(() => null);
  }
  if (!response) throw new RestreamError("Restream did not answer. Try again.", 504);
  if (response.status === 401) throw new RestreamError("Restream sign-in has expired. Reconnect Restream.", 503);
  if (!response.ok) throw new RestreamError(`Restream refused the request (${response.status}).`, 502);
  return response;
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

export async function listRestreamChannels(): Promise<RestreamChannel[]> {
  const response = await restreamFetch("/user/channel/all");
  const rows = await response.json().catch(() => []) as Record<string, unknown>[];
  const names = await platforms();
  const allowed = allowedIds();
  return (Array.isArray(rows) ? rows : [])
    .map((row) => ({
      id: Number(row.id),
      platform: names.get(Number(row.streamingPlatformId)) || String(row.platform || "Channel"),
      name: String(row.displayName || row.identifier || row.url || "Channel"),
      url: typeof row.url === "string" ? row.url : null,
      active: row.active === true || row.enabled === true,
    }))
    .filter((channel) => Number.isSafeInteger(channel.id) && (!allowed.length || allowed.includes(channel.id)));
}

export async function setRestreamChannelActive(channelId: number, active: boolean) {
  if (!Number.isSafeInteger(channelId) || channelId <= 0) throw new RestreamError("A valid Restream channel is required.", 400);
  const allowed = allowedIds();
  if (allowed.length && !allowed.includes(channelId)) throw new RestreamError("That Restream channel isn't one of this show's destinations.", 403);
  await restreamFetch(`/user/channel/${channelId}`, { method: "PATCH", body: JSON.stringify({ active }) });
  return { id: channelId, active };
}
