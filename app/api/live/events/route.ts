import { NextResponse } from "next/server";
import { getActiveLiveSession, readLiveEvents } from "@/lib/live/session";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const after = Number(url.searchParams.get("after") || 0);
  if (!Number.isFinite(after) || after < 0) return NextResponse.json({ error: "after must be a non-negative number." }, { status: 400 });
  try {
    const active = await getActiveLiveSession();
    const requestedSession = url.searchParams.get("sessionId")?.trim() || active?.id || "";
    if (!active || requestedSession !== active.id) return NextResponse.json({ sessionId: null, events: [] }, { headers: { "Cache-Control": "no-store" } });
    return NextResponse.json({ sessionId: active.id, events: await readLiveEvents(active.id, after) }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ error: "Live events are unavailable." }, { status: 503 });
  }
}
