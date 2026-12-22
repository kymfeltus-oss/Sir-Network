import { NextResponse } from "next/server";
import { activeCameraChannel, isVerifiedPublisherSession } from "@/lib/live/broadcast";
import { resolveIceServers } from "@/lib/live/ice-config";
import { ensureLiveState } from "@/lib/live/state";
import { getActiveLiveSession } from "@/lib/live/session";
import { societyLiveAccess, societyRequiredBody } from "@/lib/live/society-gate";

export const dynamic = "force-dynamic";

/** The camera page asks before going live, so its own authenticated unexpired camera session also qualifies. */
async function isCurrentCameraSession(request: Request, sessionId: string | null): Promise<boolean> {
  if (!sessionId || sessionId.length > 160) return false;
  const state = await ensureLiveState();
  if (state.publisher_session_id !== sessionId || (state.publisher_session_expires_at ?? 0) <= Date.now()) return false;
  return isVerifiedPublisherSession(request, sessionId, state.publisher_channel || "");
}

/**
 * ICE servers for the browser-camera peers. STUN for anyone; TURN (which uses the paid relay allowance) only while a
 * camera broadcast is live, when every viewer needs it, or for the camera page's current session.
 */
export async function GET(request: Request) {
  const sessionId = new URL(request.url).searchParams.get("sessionId");
  const gate = await societyLiveAccess(request);
  if (!gate.allowed) return NextResponse.json(societyRequiredBody(gate), { status: 403, headers: { "Cache-Control": "no-store" } });
  let allowTurn = false;
  try {
    // A live guest is a real WebRTC publisher even when the host feed is external HLS, so the active
    // session must receive the same short-lived TURN allowance as the existing browser-camera path.
    const activeSession = await getActiveLiveSession();
    allowTurn = (await activeCameraChannel()) !== null || (await isCurrentCameraSession(request, sessionId)) || Boolean(activeSession && ["starting", "live"].includes(activeSession.status));
  } catch {
    allowTurn = false;
  }
  return NextResponse.json(await resolveIceServers(allowTurn), { headers: { "Cache-Control": "no-store" } });
}
