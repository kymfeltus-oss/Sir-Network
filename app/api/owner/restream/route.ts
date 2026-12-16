import { NextResponse } from "next/server";
import { ownerResponse, requireOwner } from "@/lib/live/auth";
import { getRestreamSnapshot, RestreamError, restreamConfigured, setRestreamChannelActive } from "@/lib/owner/restream";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/* Owner-only. GET: provider health, connected destinations, metadata, and delivery state.
   PATCH { channelId, active }: switch one destination on or off. */

function failure(error: unknown) {
  if (error instanceof RestreamError) return NextResponse.json({ error: error.message, configured: restreamConfigured() }, { status: error.status, headers: { "Cache-Control": "no-store" } });
  return NextResponse.json({ error: "Restream is unavailable right now." }, { status: 503, headers: { "Cache-Control": "no-store" } });
}

export async function GET(request: Request) {
  const auth = await requireOwner(request);
  if (!auth.ok) return ownerResponse(auth);
  return NextResponse.json(await getRestreamSnapshot(), { headers: { "Cache-Control": "no-store" } });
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
