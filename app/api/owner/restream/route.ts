import { NextResponse } from "next/server";
import { ownerResponse, requireOwner } from "@/lib/live/auth";
import { listRestreamChannels, RestreamError, restreamConfigured, setRestreamChannelActive } from "@/lib/owner/restream";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/* Owner-only. GET: Restream destinations and whether each is switched on.
   PATCH { channelId, active }: switch one destination on or off. */

function failure(error: unknown) {
  if (error instanceof RestreamError) return NextResponse.json({ error: error.message, configured: restreamConfigured() }, { status: error.status, headers: { "Cache-Control": "no-store" } });
  return NextResponse.json({ error: "Restream is unavailable right now." }, { status: 503, headers: { "Cache-Control": "no-store" } });
}

export async function GET(request: Request) {
  const auth = await requireOwner(request);
  if (!auth.ok) return ownerResponse(auth);
  if (!restreamConfigured()) return NextResponse.json({ configured: false, channels: [], message: "Restream isn't connected yet. Add the Restream sign-in token to the site settings." }, { headers: { "Cache-Control": "no-store" } });
  try {
    return NextResponse.json({ configured: true, channels: await listRestreamChannels() }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return failure(error);
  }
}

export async function PATCH(request: Request) {
  const auth = await requireOwner(request);
  if (!auth.ok) return ownerResponse(auth);
  const body = await request.json().catch(() => ({})) as { channelId?: unknown; active?: unknown };
  if (typeof body.active !== "boolean") return NextResponse.json({ error: "channelId and boolean active are required." }, { status: 400 });
  try {
    return NextResponse.json({ ok: true, channel: await setRestreamChannelActive(Number(body.channelId), body.active) }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return failure(error);
  }
}
