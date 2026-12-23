import { NextResponse } from "next/server";
import { currentUser } from "@/lib/auth";
import { getActiveLiveSession, isCurrentGuestParticipant, readLiveEvents, withoutRequestNames } from "@/lib/live/session";
import { societyLiveAccess, societyLockedBody } from "@/lib/live/society-gate";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const after = Number(url.searchParams.get("after") || 0);
  if (!Number.isFinite(after) || after < 0) return NextResponse.json({ error: "after must be a non-negative number." }, { status: 400 });
  try {
    const active = await getActiveLiveSession();
    const requestedSession = url.searchParams.get("sessionId")?.trim() || active?.id || "";
    if (!active || requestedSession !== active.id) return NextResponse.json({ sessionId: null, events: [] }, { headers: { "Cache-Control": "no-store" } });
    const gate = await societyLiveAccess(request);
    if (!gate.allowed) {
      const user = await currentUser(request);
      const guest = user ? await isCurrentGuestParticipant(user.id, active.id) : false;
      if (!guest) return NextResponse.json({ ...societyLockedBody(gate), isLive: true, active: true, status: "LIVE" }, { headers: { "Cache-Control": "no-store" } });
    }
    return NextResponse.json({ sessionId: active.id, events: withoutRequestNames(await readLiveEvents(active.id, after)) }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ error: "Live events are unavailable." }, { status: 503 });
  }
}
