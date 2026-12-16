import { NextResponse } from "next/server";
import { activeCameraChannel } from "@/lib/live/broadcast";
import { resolveIceServers } from "@/lib/live/ice-config";
import { ensureLiveState } from "@/lib/live/state";
import { getActiveLiveSession } from "@/lib/live/session";

export const dynamic = "force-dynamic";

/** The camera page asks before going live, so its own unexpired camera session also qualifies. */
async function isCurrentCameraSession(sessionId: string | null): Promise<boolean> {
  if (!sessionId || sessionId.length > 160) return false;
  const state = await ensureLiveState();
  return state.publisher_session_id === sessionId && (state.publisher_session_expires_at ?? 0) > Date.now();
}

/**
 * ICE servers for the browser-camera peers. STUN for anyone; TURN (which uses the paid relay allowance) only while a
 * camera broadcast is live, when every viewer needs it, or for the camera page's current session.
 */
export async function GET(request: Request) {
  const sessionId = new URL(request.url).searchParams.get("sessionId");
  let allowTurn = false;
  try {
    // A live guest is a real WebRTC publisher even when the host feed is external HLS, so the active
    // session must receive the same short-lived TURN allowance as the existing browser-camera path.
    const activeSession = await getActiveLiveSession();
    allowTurn = (await activeCameraChannel()) !== null || (await isCurrentCameraSession(sessionId)) || Boolean(activeSession && ["starting", "live"].includes(activeSession.status));
  } catch {
    allowTurn = false;
  }
  return NextResponse.json(await resolveIceServers(allowTurn), { headers: { "Cache-Control": "no-store" } });
}
