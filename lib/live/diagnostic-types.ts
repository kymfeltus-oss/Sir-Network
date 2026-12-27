/* The LiveKit check in the Stream destinations panel. Nothing here may carry a key, an address or an answer from LiveKit. */
export type DiagnosticStatus = "connected" | "failed" | "unverified";
export type DiagnosticCheckId = "server" | "auth" | "egress" | "encryption";

export type LiveKitDiagnostic = {
  checks: { id: DiagnosticCheckId; status: DiagnosticStatus; detail: string }[];
  /** Streams LiveKit is sending now, for the whole LiveKit project. Null when it was not asked or did not say. */
  activeEgress: number | null;
  /** When every check last passed, in milliseconds. Null when that never happened. */
  lastVerifiedAt: number | null;
};
