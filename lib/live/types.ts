export const LIVE_STREAM_STATE_ID = "current_event";

export type BroadcastCurrentState = "offline" | "scheduled" | "imminent_live" | "live";
export type PublishMode = "none" | "external_hls" | "rtmp_encoder" | "browser_camera";
export type PublishStatus = "offline" | "preflight" | "starting" | "publishing" | "ending" | "error";
export type PlaybackStatus = "unconfigured" | "ready" | "playback_pending" | "live" | "error";
export type ActiveFeedSource = "primary" | "backup" | "offline";

export type LiveStreamState = {
  id: string;
  is_live: boolean;
  current_state: BroadcastCurrentState;
  imminent_live_started_at: string | null;
  playback_url: string | null;
  active_source: ActiveFeedSource;
  primary_playback_url: string | null;
  backup_playback_url: string | null;
  primary_rtmp_ingest_url: string | null;
  backup_rtmp_ingest_url: string | null;
  camera_preview_hls_url: string | null;
  publish_mode: PublishMode;
  publish_status: PublishStatus;
  playback_status: PlaybackStatus;
  publish_error_message: string | null;
  playback_error_message: string | null;
  publisher_session_id: string | null;
  publisher_channel: string | null;
  publisher_session_expires_at: number | null;
  publisher_user_id: number | null;
  concert_title: string;
  headliner_name: string;
  ticket_capacity_limit: number;
  gates_locked: boolean;
  audio_master_presets: Record<string, unknown>;
  updated_at: string;
  updated_by: string | null;
};

export type PreflightCheck = {
  id: string;
  label: string;
  status: "pass" | "warn" | "fail";
  detail: string;
};

export type FeedLane = {
  hlsUrl: string | null;
  manifestReachable: boolean;
  detail: string;
};

export type OwnerBroadcastSnapshot = {
  capturedAt: string;
  state: LiveStreamState;
  publish: { mode: PublishMode; status: PublishStatus; errorMessage: string | null };
  playback: { status: PlaybackStatus; hlsUrl: string | null; manifestReachable: boolean; errorMessage: string | null };
  feed: { activeSource: ActiveFeedSource; primary: FeedLane; backup: FeedLane };
  preflight: PreflightCheck[];
  countdown: Record<string, unknown> | null;
  graphics: { presets: Record<string, unknown>[]; theme: Record<string, unknown> | null };
};

export type OwnerPublisherSession = {
  sessionId: string;
  channel: string;
  expiresAt: string;
};

export type DirectCameraSignal =
  | { type: "publisher-online"; publisherId: string }
  | { type: "publisher-offline"; publisherId: string }
  | { type: "viewer-ready"; viewerId: string }
  | { type: "offer"; viewerId: string; publisherId: string; sdp: RTCSessionDescriptionInit }
  | { type: "answer"; viewerId: string; publisherId: string; sdp: RTCSessionDescriptionInit }
  | { type: "ice"; targetId: string; senderId: string; candidate: RTCIceCandidateInit };

export type LiveSessionStatus = "starting" | "live" | "ending" | "ended" | "failed";
/* Guests on stage with the host at once; people waiting to be admitted do not count. Each guest is one more direct video connection for
   every viewer, so raising it raises the load on guests' uploads, viewers' phones and signaling. */
export const MAX_LIVE_GUESTS = 4;

export type LiveParticipantRole = "host" | "guest";
export type LiveParticipantStatus = "requested" | "admitted" | "connected" | "left" | "removed" | "declined";
export type LiveMediaArchitecture = "direct_p2p" | "sfu_required";

export type LiveSession = {
  id: string;
  hostUserId: number | null;
  title: string;
  status: LiveSessionStatus;
  mediaArchitecture: LiveMediaArchitecture;
  startedAt: string;
  endedAt: string | null;
  revision: number;
};

export type LiveParticipant = {
  id: string;
  sessionId: string;
  userId: number | null;
  handle: string | null;
  displayName: string;
  role: LiveParticipantRole;
  status: LiveParticipantStatus;
  audioMuted: boolean;
  videoMuted: boolean;
  mediaChannel: string | null;
  requestedAt: string | null;
  admittedAt: string | null;
  connectedAt: string | null;
  leftAt: string | null;
};

export type LiveChatSettings = {
  sessionId: string;
  enabled: boolean;
  readOnly: boolean;
  slowModeSeconds: number;
  blockedKeywords: string[];
  revision: number;
};

export type LiveSessionEvent = {
  id: string;
  sessionId: string;
  type: string;
  actorUserId: number | null;
  participantId: string | null;
  payload: Record<string, unknown>;
  createdAt: string;
};
