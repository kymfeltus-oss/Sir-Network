import { NextResponse } from "next/server";
import { databaseMode } from "@/lib/db";
import { activeViewerCount } from "@/lib/live/presence";
import { getLiveSessionSnapshot } from "@/lib/live/session";
import { societyLiveAccess, societyLockedBody } from "@/lib/live/society-gate";
import { ensureLiveState } from "@/lib/live/state";
import { MAX_LIVE_GUESTS } from "@/lib/live/types";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const liveState = await ensureLiveState();
    const gate = await societyLiveAccess(request);
    if (liveState.is_live && !gate.allowed) {
      return NextResponse.json({ ...societyLockedBody(gate), isLive: true, active: true, status: "LIVE" }, { headers: { "Cache-Control": "no-store" } });
    }
    // Postgres snapshots include presence in their single viewer query. Keep the old fallback
    // only for SQLite, where the compact aggregate is not used.
    const presence = databaseMode() === "postgres" ? null : await activeViewerCount();
    const snapshot = await getLiveSessionSnapshot();
    if (!snapshot) return NextResponse.json({ session: null, participants: [], chat: null, viewerCount: presence?.viewers ?? 0, guestMedia: { ready: true, architecture: "direct_p2p", maxGuests: MAX_LIVE_GUESTS, blocker: null } }, { headers: { "Cache-Control": "no-store" } });
    const viewerCount = Number((snapshot as { viewerCount?: unknown }).viewerCount ?? presence?.viewers ?? 0);
    return NextResponse.json({ ...snapshot, viewerCount, chat: { ...snapshot.chat, blockedKeywords: [] } }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ error: "Live session state is unavailable." }, { status: 503 });
  }
}
