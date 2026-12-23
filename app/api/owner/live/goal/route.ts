import { NextResponse } from "next/server";
import { ownerResponse, requireOwner } from "@/lib/live/auth";
import { activeCameraChannel } from "@/lib/live/broadcast";
import { EMPTY_LIVE_GAME } from "@/lib/live/goal";
import { changeLiveGoal, readLiveGame } from "@/lib/live/goal-store";
import { countLiveViewers } from "@/lib/live/presence";
import { getActiveLiveSession, LiveSessionError } from "@/lib/live/session";
import { activePlayback, ensureLiveState } from "@/lib/live/state";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { headers: { "Cache-Control": "no-store" } };

/* GET: what the cockpit's Live monitor shows (the same live_sessions values viewers get from the feed).
   POST { action: "update" | "next" | "reset", title?, targetCents? }: the gift goal controls. */
export async function GET(request: Request) {
  const auth = await requireOwner(request);
  if (!auth.ok) return ownerResponse(auth);
  try {
    const session = await getActiveLiveSession();
    if (!session || !["starting", "live"].includes(session.status)) {
      return NextResponse.json({ live: false, sessionId: null, viewers: 0, cameraChannel: null, playbackUrl: null, game: EMPTY_LIVE_GAME }, NO_STORE);
    }
    const state = await ensureLiveState();
    const [game, viewers, cameraChannel] = await Promise.all([
      readLiveGame(session.id),
      countLiveViewers(session.id),
      state.publish_mode === "browser_camera" ? activeCameraChannel() : Promise.resolve(null),
    ]);
    return NextResponse.json({ live: state.is_live, sessionId: session.id, viewers, cameraChannel, playbackUrl: activePlayback(state), game }, NO_STORE);
  } catch (error) {
    console.error("[api/owner/live/goal] read failed:", error);
    return NextResponse.json({ error: "The live monitor is unavailable." }, { status: 503 });
  }
}

export async function POST(request: Request) {
  const auth = await requireOwner(request);
  if (!auth.ok) return ownerResponse(auth);
  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  try {
    return NextResponse.json({ game: await changeLiveGoal(auth.user.id, body ?? {}) }, NO_STORE);
  } catch (error) {
    if (error instanceof LiveSessionError) return NextResponse.json({ error: error.message }, { status: error.status });
    console.error("[api/owner/live/goal] change failed:", error);
    return NextResponse.json({ error: "The gift goal was not saved." }, { status: 503 });
  }
}
