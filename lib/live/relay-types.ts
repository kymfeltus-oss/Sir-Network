/* The relay sends the camera page's picture through LiveKit to every active stream destination. */
export type RelayTargetStatus = "standby" | "connecting" | "live" | "error";
/** `waiting`: a platform was turned on after sending had stopped, so the camera page should start again. */
export type RelayPhase = "off" | "waiting" | "starting" | "running" | "ended" | "failed";
/** Why the camera page should not send: nothing live, a members-only live, no platform switched on, or no setup. */
export type RelayBlock = "not-live" | "members-only" | "no-destinations" | "not-configured" | null;

export type RelaySnapshot = {
  phase: RelayPhase;
  blocked: RelayBlock;
  /** By destination id. A destination that is not listed is on standby. */
  targets: { id: number; status: RelayTargetStatus; detail: string }[];
  detail: string;
};

export const RELAY_POLL_LIVE_MS = 5_000;
