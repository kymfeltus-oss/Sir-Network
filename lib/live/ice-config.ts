/** Server-only: WebRTC ICE servers from the environment. TURN secrets live only in the deployment's env. */

type IceServer = { urls: string[]; username?: string; credential?: string };

const DEFAULT_STUN_URL = "stun:stun.l.google.com:19302";

function urlList(value: string | undefined, scheme: RegExp): string[] {
  return (value ?? "")
    .split(/[\s,]+/)
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0 && scheme.test(entry));
}

/**
 * WEBRTC_STUN_URLS     comma-separated stun:/stuns: URLs (default: Google's public STUN server)
 * WEBRTC_TURN_URLS     comma-separated turn:/turns: URLs
 * WEBRTC_TURN_USERNAME TURN username
 * WEBRTC_TURN_CREDENTIAL TURN credential
 * The older NEXT_PUBLIC_TURN_URL / _USERNAME / _CREDENTIAL are still accepted as a fallback.
 */
export function configuredIceServers(): { iceServers: IceServer[]; turnConfigured: boolean } {
  const stunUrls = urlList(process.env.WEBRTC_STUN_URLS, /^stuns?:/i);
  const turnUrls = urlList(process.env.WEBRTC_TURN_URLS || process.env.NEXT_PUBLIC_TURN_URL, /^turns?:/i);
  const username = (process.env.WEBRTC_TURN_USERNAME || process.env.NEXT_PUBLIC_TURN_USERNAME || "").trim();
  const credential = (process.env.WEBRTC_TURN_CREDENTIAL || process.env.NEXT_PUBLIC_TURN_CREDENTIAL || "").trim();

  const iceServers: IceServer[] = [{ urls: stunUrls.length > 0 ? stunUrls : [DEFAULT_STUN_URL] }];
  const turnConfigured = turnUrls.length > 0 && username.length > 0 && credential.length > 0;
  if (turnConfigured) iceServers.push({ urls: turnUrls, username, credential });
  return { iceServers, turnConfigured };
}
