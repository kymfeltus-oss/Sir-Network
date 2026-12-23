import { NextResponse } from "next/server";
import { ownerResponse, requireOwner } from "@/lib/live/auth";
import { setJoinRequestsOpen } from "@/lib/live/join-requests";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/* Turns viewers' "Request to join" on or off: PUT { open }. GET /api/owner/live/guests reads it back. */
export async function PUT(request: Request) {
  const auth = await requireOwner(request);
  if (!auth.ok) return ownerResponse(auth);
  const body = await request.json().catch(() => null) as { open?: unknown } | null;
  if (typeof body?.open !== "boolean") return NextResponse.json({ error: "Choose on or off." }, { status: 400 });
  try {
    await setJoinRequestsOpen(body.open);
    return NextResponse.json({ joinRequestsOpen: body.open }, { headers: { "Cache-Control": "no-store" } });
  } catch { return NextResponse.json({ error: "The setting could not be saved." }, { status: 503 }); }
}
