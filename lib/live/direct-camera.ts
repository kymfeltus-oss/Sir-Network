export type DirectCameraSignal =
  | { type: "publisher-online"; publisherId: string }
  | { type: "publisher-offline"; publisherId: string }
  | { type: "viewer-ready"; viewerId: string }
  | { type: "offer"; viewerId: string; publisherId: string; sdp: RTCSessionDescriptionInit }
  | { type: "answer"; viewerId: string; publisherId: string; sdp: RTCSessionDescriptionInit }
  | { type: "ice"; targetId: string; senderId: string; candidate: RTCIceCandidateInit };

export function createDirectCameraPeer(): RTCPeerConnection {
  const iceServers: RTCIceServer[] = [{ urls: "stun:stun.l.google.com:19302" }];
  const turnUrl = process.env.NEXT_PUBLIC_TURN_URL?.trim();
  const turnUsername = process.env.NEXT_PUBLIC_TURN_USERNAME?.trim();
  const turnCredential = process.env.NEXT_PUBLIC_TURN_CREDENTIAL?.trim();
  if (turnUrl && turnUsername && turnCredential) {
    iceServers.push({ urls: turnUrl, username: turnUsername, credential: turnCredential });
  }
  return new RTCPeerConnection({ iceServers });
}

export function createDirectCameraClientId(prefix: string): string {
  const random = typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return `${prefix}-${random}`;
}
