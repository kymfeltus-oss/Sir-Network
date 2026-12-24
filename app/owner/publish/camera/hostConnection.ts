/* What the host is told about their live. Three different things used to look the same under one LIVE badge: the camera
   works here, the show is on air, and viewers are really getting the picture. */

/** The page looks for viewers about once a second. Without an answer for this long, nobody new can connect. */
const LOST_SITE_MS = 6_000;
/** A viewer normally gets the picture within a few seconds. */
const CONNECT_GRACE_MS = 15_000;

export type HostConnectionInput = {
  /** The camera session is active on the server; before that there is only a preview on this device. */
  publishing: boolean;
  onAir: boolean;
  /** Since the site last answered this page's look for viewers. */
  sinceSiteMs: number;
  /** Viewers with the live page open, or null when that is not known. */
  watching: number | null;
  /** Viewers this camera has a working video connection to. */
  receiving: number;
  /** How long viewers have been there with none of them getting the picture. */
  waitingMs: number;
};

export type HostConnection = { level: "ok" | "waiting" | "trouble"; badge: string; text: string };

const people = (count: number) => `${count} ${count === 1 ? "viewer" : "viewers"}`;

export function hostConnection({ publishing, onAir, sinceSiteMs, watching, receiving, waitingMs }: HostConnectionInput): HostConnection {
  if (!publishing) return { level: "waiting", badge: "CAMERA PREVIEW", text: "Camera preview only. Not connected to the site yet." };
  const lostSite = sinceSiteMs > LOST_SITE_MS;
  if (!onAir) {
    return lostSite
      ? { level: "trouble", badge: "CAMERA READY", text: "Camera ready, but this page can't reach the site. Check your connection before you go live." }
      : { level: "ok", badge: "CAMERA READY", text: "Camera ready. You're not live yet." };
  }
  if (lostSite) {
    return receiving > 0
      ? { level: "trouble", badge: "LIVE", text: `${people(receiving)} getting your video. New viewers can't connect right now.` }
      : { level: "trouble", badge: "NO VIDEO OUT", text: "The show is on, but viewers can't connect to your camera right now." };
  }
  const there = Math.max(watching ?? 0, receiving);
  if (there === 0) return { level: "ok", badge: "LIVE", text: "On air. No one is watching yet." };
  if (receiving === 0) {
    return waitingMs >= CONNECT_GRACE_MS
      ? { level: "trouble", badge: "NO VIDEO OUT", text: `${people(there)} here, but none are getting your video.` }
      : { level: "waiting", badge: "LIVE", text: `Connecting ${people(there)} to your video…` };
  }
  return receiving < there
    ? { level: "waiting", badge: "LIVE", text: `${receiving} of ${people(there)} getting your video.` }
    : { level: "ok", badge: "LIVE", text: `${people(receiving)} getting your video.` };
}
