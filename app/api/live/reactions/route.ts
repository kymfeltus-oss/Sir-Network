import { NextResponse } from "next/server";
import { currentUser } from "@/lib/auth";
import { recordLiveReaction } from "@/lib/live/engagement";
import { getActiveLiveSession } from "@/lib/live/session";
import { recentLiveReactions } from "@/lib/live/engagement";
import { LiveSessionError } from "@/lib/live/session";
import { societyLiveAccess, societyLockedBody, societyRequiredBody, societySendRefusal } from "@/lib/live/society-gate";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const session = await getActiveLiveSession();
    const sessionId = url.searchParams.get("sessionId")?.trim() || session?.id || "";
    const since = Number(url.searchParams.get("sinceMs") || 0);
    if (!session || sessionId !== session.id) return NextResponse.json({ sessionId: null, reactions: [] }, { headers: { "Cache-Control": "no-store" } });
    const gate = await societyLiveAccess(request);
    if (!gate.allowed) return NextResponse.json({ ...societyLockedBody(gate), isLive: true, active: true, status: "LIVE" }, { headers: { "Cache-Control": "no-store" } });
    if (!Number.isFinite(since) || since < 0) return NextResponse.json({ error: "sinceMs must be a non-negative number." }, { status: 400 });
    return NextResponse.json({ sessionId, reactions: await recentLiveReactions(sessionId, since) }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ error: "Live reactions are unavailable." }, { status: 503 });
  }
}

export async function POST(request: Request) {
  const user = await currentUser(request);
  if (!user) return NextResponse.json({ error: "Sign in required to react during LIVE." }, { status: 401 });
  const body = await request.json().catch(() => ({})) as { reaction?: unknown; clientRequestId?: unknown; count?: unknown };
  try {
    const refusal = await societySendRefusal(request, user.id);
    if (refusal) return NextResponse.json(societyRequiredBody(refusal), { status: 403, headers: { "Cache-Control": "no-store" } });
    return NextResponse.json(await recordLiveReaction(user.id, body.reaction, body.clientRequestId, body.count), { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    const status = error instanceof LiveSessionError ? error.status : 503;
    return NextResponse.json({ error: error instanceof Error ? error.message : "Live reaction is unavailable." }, { status });
  }
}
