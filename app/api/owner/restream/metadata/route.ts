import { NextResponse } from "next/server";
import { ownerResponse, requireOwner } from "@/lib/live/auth";
import { RestreamError, updateRestreamChannelMetadata } from "@/lib/owner/restream";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function failure(error: unknown) {
  if (error instanceof RestreamError) return NextResponse.json({ error: error.message }, { status: error.status, headers: { "Cache-Control": "no-store" } });
  return NextResponse.json({ error: "Restream metadata is unavailable right now." }, { status: 503, headers: { "Cache-Control": "no-store" } });
}

export async function PATCH(request: Request) {
  const auth = await requireOwner(request);
  if (!auth.ok) return ownerResponse(auth);
  const body = await request.json().catch(() => ({})) as { channelId?: unknown; title?: unknown; description?: unknown };
  const channelId = Number(body.channelId);
  if (!Number.isSafeInteger(channelId) || channelId <= 0 || typeof body.title !== "string") {
    return NextResponse.json({ error: "channelId and title are required." }, { status: 400 });
  }
  try {
    return NextResponse.json({ ok: true, metadata: await updateRestreamChannelMetadata(channelId, body.title, typeof body.description === "string" ? body.description : undefined) }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return failure(error);
  }
}
