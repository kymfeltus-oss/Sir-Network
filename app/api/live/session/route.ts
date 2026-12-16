import { NextResponse } from "next/server";
import { getLiveSessionSnapshot } from "@/lib/live/session";
import { activeViewerCount } from "@/lib/live/presence";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const presence = await activeViewerCount();
    const snapshot = await getLiveSessionSnapshot();
    if (!snapshot) return NextResponse.json({ session: null, participants: [], chat: null, viewerCount: presence.viewers, guestMedia: { ready: true, architecture: "direct_p2p", maxGuests: 1, blocker: null } }, { headers: { "Cache-Control": "no-store" } });
    return NextResponse.json({ ...snapshot, viewerCount: presence.viewers, chat: { ...snapshot.chat, blockedKeywords: [] } }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ error: "Live session state is unavailable." }, { status: 503 });
  }
}
