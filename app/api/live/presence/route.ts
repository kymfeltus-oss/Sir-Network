import { NextResponse } from "next/server";
import { activeViewerCount, PresenceError, recordViewerHeartbeat } from "@/lib/live/presence";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/* GET: current viewer count (same for everyone, so the CDN may reuse it for 2 seconds).
   POST { viewerId, leaving? }: heartbeat from an open /live tab, about every 20 seconds. */
export async function GET() {
  try {
    return NextResponse.json(await activeViewerCount(), { headers: { "Cache-Control": "no-store", "Vercel-CDN-Cache-Control": "max-age=2" } });
  } catch {
    return NextResponse.json({ error: "Viewer count is unavailable." }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}

export async function POST(request: Request) {
  const body = await request.json().catch(() => ({})) as { viewerId?: unknown; leaving?: unknown };
  try {
    return NextResponse.json(await recordViewerHeartbeat(body.viewerId, body.leaving === true), { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof PresenceError) return NextResponse.json({ error: error.message }, { status: error.status, headers: { "Cache-Control": "no-store" } });
    return NextResponse.json({ error: "Viewer count is unavailable." }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
