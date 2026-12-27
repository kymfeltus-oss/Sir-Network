/* Shared by the server and the destinations panel. `server` is the platform's published address, filled in for the owner
   when it is the same for everybody. The others show theirs beside the stream key. */
export const STREAM_PLATFORMS = [
  { id: "youtube", label: "YouTube Live", server: "rtmps://a.rtmps.youtube.com/live2", perShow: false, hint: "YouTube Studio, Go live, Stream: copy the stream key." },
  { id: "facebook", label: "Facebook Live", server: "rtmps://live-api-s.facebook.com:443/rtmp/", perShow: false, hint: "Facebook Live Producer, Streaming software: turn on the persistent stream key to reuse it." },
  { id: "twitch", label: "Twitch", server: "rtmps://ingest.global-contribute.live-video.net:443/app", perShow: false, hint: "Twitch Creator Dashboard, Settings, Stream: copy the primary stream key." },
  { id: "kick", label: "Kick", server: "", perShow: false, hint: "Kick Creator Dashboard, Settings, Stream: copy both the server URL and the stream key." },
  { id: "tiktok", label: "TikTok Live", server: "", perShow: true, hint: "TikTok gives a server URL and key only to some accounts, and they change for each show." },
  { id: "instagram", label: "Instagram Live", server: "", perShow: true, hint: "Instagram Live Producer gives a new stream key for each show. Copy both the server URL and the key." },
] as const;

export type StreamPlatform = (typeof STREAM_PLATFORMS)[number]["id"];

/** What the browser may know about a destination. The stream key itself never leaves the server. */
export type StreamDestination = {
  id: number;
  platform: StreamPlatform;
  serverUrl: string;
  hasKey: boolean;
  /** Last characters of the key, empty when it is too short to show any safely. */
  keyEnding: string;
  title: string;
  active: boolean;
  /** The platform gives a new key for each show. */
  perShow: boolean;
};

export type StreamDestinationsState = { destinations: StreamDestination[]; keyStorageReady: boolean; /** The owner alone may test the LiveKit connection. */ canTestLiveKit?: boolean };

export const DESTINATION_TITLE_MAX = 140;
export const MAX_DESTINATIONS = 12;
