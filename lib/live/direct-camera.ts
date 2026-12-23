export type DirectCameraSignal =
  | { type: "publisher-online"; publisherId: string }
  | { type: "publisher-offline"; publisherId: string }
  | { type: "viewer-ready"; viewerId: string }
  | { type: "offer"; viewerId: string; publisherId: string; offerId?: string; sdp: RTCSessionDescriptionInit }
  | { type: "answer"; viewerId: string; publisherId: string; offerId?: string; sdp: RTCSessionDescriptionInit }
  | { type: "ice"; targetId: string; senderId: string; offerId?: string; candidate: RTCIceCandidateInit }
  | { type: "diag"; role: "publisher" | "viewer"; clientId: string; event: string; data?: Record<string, unknown>; at: number; debug?: true };

export type StoredCameraSignal = { id: string; senderId: string; targetId: string | null; payload: DirectCameraSignal; created: number };

/** Diagnostic records are stored as signals addressed to this id, so no client ever receives them. */
export const DIAGNOSTICS_TARGET = "sir-diagnostics";

/** Browser-camera publisher sessions run on a lease (live_stream_state.publisher_session_expires_at). The owner camera
 *  page renews it every PUBLISHER_HEARTBEAT_MS; once PUBLISHER_LEASE_MS pass with no renewal the page is gone (tab
 *  closed or crashed, device asleep, network lost) and the server ends the broadcast (lib/live/session.ts). 90 s leaves
 *  room for browsers that delay a background tab's heartbeat by up to a minute; closing the tab still ends the
 *  broadcast at once (the pagehide beacon in OwnerCameraPublisher). */
export const PUBLISHER_LEASE_MS = 90_000;
export const PUBLISHER_HEARTBEAT_MS = 10_000;

const DEFAULT_STUN_URL = "stun:stun.l.google.com:19302";

/** Build-time fallback, used only if /api/live/ice-servers cannot be reached. */
function fallbackIceServers(): RTCIceServer[] {
  const iceServers: RTCIceServer[] = [{ urls: DEFAULT_STUN_URL }];
  const turnUrl = process.env.NEXT_PUBLIC_TURN_URL?.trim();
  const turnUsername = process.env.NEXT_PUBLIC_TURN_USERNAME?.trim();
  const turnCredential = process.env.NEXT_PUBLIC_TURN_CREDENTIAL?.trim();
  if (turnUrl && turnUsername && turnCredential) {
    iceServers.push({ urls: turnUrl, username: turnUsername, credential: turnCredential });
  }
  return iceServers;
}

/** TURN logins from the server are short-lived, so a page asks again after this long instead of keeping one forever. */
const ICE_SERVERS_REUSE_MS = 10 * 60 * 1000;
/** Longer than the server's own three tries. A request that never ends would hold up every connection that waits for it. */
const ICE_SERVERS_TIMEOUT_MS = 12_000;
let iceServersCache: { key: string; at: number; promise: Promise<RTCIceServer[]> } | null = null;

/**
 * ICE servers come from the server at runtime (STUN, plus short-lived TURN logins while a camera broadcast is live),
 * so TURN can be configured without a rebuild. The camera page passes its session id so it gets TURN before going
 * live. A STUN-only answer is not reused: the next connection attempt asks again and may get TURN.
 */
export function loadIceServers(sessionId?: string): Promise<RTCIceServer[]> {
  const key = sessionId ?? "";
  if (iceServersCache && iceServersCache.key === key && Date.now() - iceServersCache.at < ICE_SERVERS_REUSE_MS) {
    return iceServersCache.promise;
  }
  const entry = { key, at: Date.now(), promise: Promise.resolve<RTCIceServer[]>([]) };
  entry.promise = fetch(`/api/live/ice-servers${sessionId ? `?sessionId=${encodeURIComponent(sessionId)}` : ""}`, { cache: "no-store", signal: AbortSignal.timeout(ICE_SERVERS_TIMEOUT_MS) })
    .then(async (response) => {
      if (!response.ok) throw new Error(`ICE server config returned ${response.status}`);
      const body = (await response.json()) as { iceServers?: RTCIceServer[]; turnConfigured?: boolean };
      if (!body.turnConfigured && iceServersCache === entry) iceServersCache = null;
      return Array.isArray(body.iceServers) && body.iceServers.length > 0 ? body.iceServers : fallbackIceServers();
    })
    .catch(() => {
      if (iceServersCache === entry) iceServersCache = null;
      return fallbackIceServers();
    });
  iceServersCache = entry;
  return entry.promise;
}

export function createDirectCameraPeer(iceServers: RTCIceServer[] = fallbackIceServers()): RTCPeerConnection {
  return new RTCPeerConnection({ iceServers });
}

export function createDirectCameraClientId(prefix: string): string {
  const random = typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return `${prefix}-${random}`;
}

/** Carries viewerPageKey() to /api/live/signaling. */
export const VIEWER_KEY_HEADER = "x-sir-viewer-key";
let pageKey: string | null = null;

/** Proves to the server that this page's signaling requests come from one viewer. Never part of a signal, so other
    viewers and the camera page do not see it. */
export function viewerPageKey(): string {
  pageKey ??= typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, "0")).join("");
  return pageKey;
}

/** Short, non-sensitive form of a client id for logs. */
export function shortId(id: string | null | undefined): string {
  if (!id) return "-";
  return id.length > 16 ? `${id.slice(0, 16)}…` : id;
}

/** Counts of STUN and TURN entries, never URLs with credentials. */
export function describeIceServers(iceServers: RTCIceServer[]) {
  let stun = 0;
  let turn = 0;
  for (const server of iceServers) {
    for (const url of Array.isArray(server.urls) ? server.urls : [server.urls]) {
      if (/^turns?:/i.test(url)) turn += 1;
      else if (/^stuns?:/i.test(url)) stun += 1;
    }
  }
  return { stun, turn };
}

/** Candidate type and transport only: no addresses, ports or ufrags. */
export function candidateInfo(candidate: RTCIceCandidate | RTCIceCandidateInit | null | undefined) {
  const text = candidate?.candidate ?? "";
  return {
    candidateType: /\btyp\s+(\w+)/i.exec(text)?.[1] ?? "unknown",
    protocol: /\b(udp|tcp)\b/i.exec(text)?.[1]?.toLowerCase() ?? "unknown",
  };
}

/**
 * Signal reads overlap the last window and drop ids already seen. Signal timestamps are taken on the server
 * before the insert commits, so a strict `created > lastSeen` cursor silently skips a signal that commits
 * after a newer one was already read (common when ICE candidates are posted in parallel).
 */
export function createSignalCursor(overlapMs = 5000) {
  let maxCreated = 0;
  const seen = new Map<string, number>();
  return {
    after() {
      return Math.max(0, maxCreated - overlapMs);
    },
    latest() {
      return maxCreated;
    },
    accept(signal: { id: string; created: number }) {
      if (seen.has(signal.id)) return false;
      seen.set(signal.id, signal.created);
      if (signal.created > maxCreated) maxCreated = signal.created;
      if (seen.size > 1000) {
        const floor = maxCreated - overlapMs * 4;
        for (const [id, created] of seen) if (created < floor) seen.delete(id);
      }
      return true;
    },
  };
}

export type RtcLog = (event: string, data?: Record<string, unknown>) => void;

/**
 * WebRTC diagnostics: logs to the console and, only on a page opened with ?camera-debug, up to `remoteLimit` records
 * per page to the signaling store under DIAGNOSTICS_TARGET, so a two-device test can be read back from the server.
 * Never on by default: it is one request per event, and a few viewers joining at once overloaded the live database.
 */
export function createRtcLogger(role: "publisher" | "viewer", clientId: () => string, post: (payload: DirectCameraSignal) => void, remoteLimit = 0): RtcLog {
  let sent = 0;
  const remote = typeof window !== "undefined" && new URLSearchParams(window.location.search).has("camera-debug");
  return (event, data) => {
    console.info(`[sir-webrtc] ${role} ${event}`, data ?? {});
    if (!remote || sent >= remoteLimit) return;
    sent += 1;
    try {
      post({ type: "diag", role, clientId: clientId(), event, data, at: Date.now(), debug: true });
    } catch {
      // Diagnostics must never affect the media path.
    }
  };
}

export function peerStateSnapshot(peer: RTCPeerConnection) {
  return {
    connectionState: peer.connectionState,
    iceConnectionState: peer.iceConnectionState,
    iceGatheringState: peer.iceGatheringState,
    signalingState: peer.signalingState,
  };
}

/** Logs every peer state transition and ICE candidate error without touching the on* handlers. */
export function instrumentPeer(peer: RTCPeerConnection, log: RtcLog) {
  for (const event of ["connectionstatechange", "iceconnectionstatechange", "icegatheringstatechange", "signalingstatechange"] as const) {
    peer.addEventListener(event, () => log(event, peerStateSnapshot(peer)));
  }
  peer.addEventListener("icecandidateerror", (event) => {
    const error = event as RTCPeerConnectionIceErrorEvent;
    // Server kind and transport only: the URL itself can be a raw IP address.
    const url = error.url ?? "";
    log("icecandidateerror", {
      errorCode: error.errorCode,
      server: /^turns?:/i.test(url) ? "turn" : /^stuns?:/i.test(url) ? "stun" : "unknown",
      protocol: /transport=(udp|tcp)/i.exec(url)?.[1]?.toLowerCase() ?? (/^turns:/i.test(url) ? "tls" : "udp"),
    });
  });
}
