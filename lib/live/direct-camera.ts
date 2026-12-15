export type DirectCameraSignal =
  | { type: "publisher-online"; publisherId: string }
  | { type: "publisher-offline"; publisherId: string }
  | { type: "viewer-ready"; viewerId: string }
  | { type: "offer"; viewerId: string; publisherId: string; offerId?: string; sdp: RTCSessionDescriptionInit }
  | { type: "answer"; viewerId: string; publisherId: string; offerId?: string; sdp: RTCSessionDescriptionInit }
  | { type: "ice"; targetId: string; senderId: string; offerId?: string; candidate: RTCIceCandidateInit }
  | { type: "diag"; role: "publisher" | "viewer"; clientId: string; event: string; data?: Record<string, unknown>; at: number };

export type StoredCameraSignal = { id: string; senderId: string; targetId: string | null; payload: DirectCameraSignal; created: number };

/** Diagnostic records are stored as signals addressed to this id, so no client ever receives them. */
export const DIAGNOSTICS_TARGET = "sir-diagnostics";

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

let iceServersPromise: Promise<RTCIceServer[]> | null = null;

/** ICE servers come from the server's WEBRTC_* environment at runtime, so TURN can be configured without a rebuild. */
export function loadIceServers(): Promise<RTCIceServer[]> {
  if (!iceServersPromise) {
    iceServersPromise = fetch("/api/live/ice-servers", { cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) throw new Error(`ICE server config returned ${response.status}`);
        const body = (await response.json()) as { iceServers?: RTCIceServer[] };
        return Array.isArray(body.iceServers) && body.iceServers.length > 0 ? body.iceServers : fallbackIceServers();
      })
      .catch(() => {
        iceServersPromise = null;
        return fallbackIceServers();
      });
  }
  return iceServersPromise;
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
 * Temporary WebRTC diagnostics: logs to the console and, up to `remoteLimit` records per page, to the signaling
 * store under DIAGNOSTICS_TARGET so a two-device test can be read back from the server.
 */
export function createRtcLogger(role: "publisher" | "viewer", clientId: () => string, post: (payload: DirectCameraSignal) => void, remoteLimit = 300): RtcLog {
  let sent = 0;
  return (event, data) => {
    console.info(`[sir-webrtc] ${role} ${event}`, data ?? {});
    if (sent >= remoteLimit) return;
    sent += 1;
    try {
      post({ type: "diag", role, clientId: clientId(), event, data, at: Date.now() });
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
