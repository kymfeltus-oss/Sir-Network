/** Server-only: WebRTC ICE servers. TURN secrets stay in the deployment's env; browsers only get short-lived logins. */

type IceServer = { urls: string[]; username?: string; credential?: string };

/** Why a response does or does not carry TURN (no secrets, safe to show in diagnostics). */
export type TurnStatus = "issued" | "not-live" | "not-configured" | "provider-error";

const DEFAULT_STUN_URL = "stun:stun.l.google.com:19302";
const CLOUDFLARE_DEFAULT_TTL_SECONDS = 86_400;
/** A login normally takes well under a second. One that hangs is asked for again, at most three times: without it,
    viewers on other networks get no video. */
const CLOUDFLARE_TIMEOUT_MS = 3_000;
const CLOUDFLARE_ATTEMPTS = 3;
/** Reuse one generated Cloudflare login for at most this long, so every browser gets one with plenty of life left. */
const CLOUDFLARE_REUSE_MAX_MS = 60 * 60 * 1000;

function urlList(value: string | undefined, scheme: RegExp): string[] {
  return (value ?? "")
    .split(/[\s,]+/)
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0 && scheme.test(entry));
}

function stunServers(): IceServer[] {
  const stunUrls = urlList(process.env.WEBRTC_STUN_URLS, /^stuns?:/i);
  return [{ urls: stunUrls.length > 0 ? stunUrls : [DEFAULT_STUN_URL] }];
}

/**
 * Fixed TURN login, for providers that issue a permanent URL + username + password:
 * WEBRTC_TURN_URLS (comma-separated turn:/turns: URLs), WEBRTC_TURN_USERNAME, WEBRTC_TURN_CREDENTIAL.
 * The older NEXT_PUBLIC_TURN_URL / _USERNAME / _CREDENTIAL are still accepted as a fallback.
 */
function staticTurnServer(): IceServer | null {
  const urls = urlList(process.env.WEBRTC_TURN_URLS || process.env.NEXT_PUBLIC_TURN_URL, /^turns?:/i);
  const username = (process.env.WEBRTC_TURN_USERNAME || process.env.NEXT_PUBLIC_TURN_USERNAME || "").trim();
  const credential = (process.env.WEBRTC_TURN_CREDENTIAL || process.env.NEXT_PUBLIC_TURN_CREDENTIAL || "").trim();
  return urls.length > 0 && username && credential ? { urls, username, credential } : null;
}

function cloudflareConfig() {
  const keyId = (process.env.CLOUDFLARE_TURN_KEY_ID ?? "").trim();
  const keySecret = (process.env.CLOUDFLARE_TURN_KEY_SECRET ?? "").trim();
  if (!keyId || !keySecret) return null;
  const ttl = Number.parseInt((process.env.CLOUDFLARE_TURN_TTL ?? "").trim(), 10);
  return { keyId, keySecret, ttlSeconds: Number.isFinite(ttl) && ttl > 0 ? ttl : CLOUDFLARE_DEFAULT_TTL_SECONDS };
}

/** True when some TURN provider is set up in the environment (does not contact the provider). */
export function turnProviderConfigured(): boolean {
  return cloudflareConfig() !== null || staticTurnServer() !== null;
}

function normalizeIceServers(value: unknown): IceServer[] {
  const list = Array.isArray(value) ? value : value && typeof value === "object" ? [value] : [];
  const servers: IceServer[] = [];
  for (const entry of list) {
    if (!entry || typeof entry !== "object") continue;
    const record = entry as { urls?: unknown; username?: unknown; credential?: unknown };
    const urls = (Array.isArray(record.urls) ? record.urls : [record.urls]).filter((url): url is string => typeof url === "string" && /^(stuns?|turns?):/i.test(url));
    if (urls.length === 0) continue;
    const server: IceServer = { urls };
    if (typeof record.username === "string" && typeof record.credential === "string") {
      server.username = record.username;
      server.credential = record.credential;
    } else if (urls.some((url) => /^turns?:/i.test(url))) {
      continue; // A TURN entry without a login is useless.
    }
    servers.push(server);
  }
  return servers;
}

let cloudflareCache: { servers: IceServer[]; reuseUntil: number } | null = null;
let cloudflareInFlight: Promise<IceServer[] | null> | null = null;

type CloudflareConfig = NonNullable<ReturnType<typeof cloudflareConfig>>;

/** One request for a login. `retry` is false when asking again would give the same answer, such as a refused key. */
async function requestCloudflareLogin(config: CloudflareConfig): Promise<{ servers: IceServer[] | null; problem: string; retry: boolean }> {
  try {
    const response = await fetch(
      `https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(config.keyId)}/credentials/generate-ice-servers`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${config.keySecret}`, "Content-Type": "application/json" },
        body: JSON.stringify({ ttl: config.ttlSeconds }),
        cache: "no-store",
        signal: AbortSignal.timeout(CLOUDFLARE_TIMEOUT_MS),
      },
    );
    if (!response.ok) return { servers: null, problem: `HTTP ${response.status}`, retry: response.status === 429 || response.status >= 500 };
    const servers = normalizeIceServers(((await response.json()) as { iceServers?: unknown }).iceServers);
    if (!servers.some((server) => server.urls.some((url) => /^turns?:/i.test(url)))) return { servers: null, problem: "no TURN entry", retry: false };
    return { servers, problem: "", retry: false };
  } catch (error) {
    return { servers: null, problem: error instanceof Error ? error.name : "unknown", retry: true };
  }
}

/**
 * Cloudflare Realtime TURN: CLOUDFLARE_TURN_KEY_ID + CLOUDFLARE_TURN_KEY_SECRET (+ optional CLOUDFLARE_TURN_TTL seconds).
 * POST https://rtc.live.cloudflare.com/v1/turn/keys/{id}/credentials/generate-ice-servers returns short-lived logins.
 */
async function cloudflareIceServers(): Promise<IceServer[] | null> {
  const config = cloudflareConfig();
  if (!config) return null;
  if (cloudflareCache && cloudflareCache.reuseUntil > Date.now()) return cloudflareCache.servers;
  if (cloudflareInFlight) return cloudflareInFlight;

  cloudflareInFlight = (async () => {
    try {
      for (let attempt = 1; attempt <= CLOUDFLARE_ATTEMPTS; attempt += 1) {
        const result = await requestCloudflareLogin(config);
        if (result.servers) {
          cloudflareCache = { servers: result.servers, reuseUntil: Date.now() + Math.min((config.ttlSeconds * 1000) / 2, CLOUDFLARE_REUSE_MAX_MS) };
          return result.servers;
        }
        console.warn(`[ice-servers] Cloudflare TURN attempt ${attempt} of ${CLOUDFLARE_ATTEMPTS} failed: ${result.problem}`);
        if (!result.retry) break;
      }
      return null;
    } finally {
      cloudflareInFlight = null;
    }
  })();
  return cloudflareInFlight;
}

/**
 * ICE servers for one browser. STUN always; TURN only when `allowTurn` (the caller decides who may use the TURN
 * allowance). Cloudflare is used when its key is set, otherwise a fixed WEBRTC_TURN_* login if there is one.
 * `turnConfigured` is true only when this response actually carries TURN.
 */
export async function resolveIceServers(allowTurn: boolean): Promise<{ iceServers: IceServer[]; turnConfigured: boolean; turn: TurnStatus }> {
  const stun = stunServers();
  if (!turnProviderConfigured()) return { iceServers: stun, turnConfigured: false, turn: "not-configured" };
  if (!allowTurn) return { iceServers: stun, turnConfigured: false, turn: "not-live" };

  if (cloudflareConfig()) {
    const cloudflare = await cloudflareIceServers();
    if (cloudflare) return { iceServers: [...stun, ...cloudflare], turnConfigured: true, turn: "issued" };
    const fallback = staticTurnServer();
    if (fallback) return { iceServers: [...stun, fallback], turnConfigured: true, turn: "issued" };
    return { iceServers: stun, turnConfigured: false, turn: "provider-error" };
  }
  const fixed = staticTurnServer();
  return fixed ? { iceServers: [...stun, fixed], turnConfigured: true, turn: "issued" } : { iceServers: stun, turnConfigured: false, turn: "not-configured" };
}
