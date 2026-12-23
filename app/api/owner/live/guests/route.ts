import { NextResponse } from "next/server";
import { requireOwner, ownerResponse } from "@/lib/live/auth";
import { joinRequestsOpen } from "@/lib/live/join-requests";
import { createGuestInvite, listOwnerParticipants, LiveSessionError } from "@/lib/live/session";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const auth = await requireOwner(request);
  if (!auth.ok) return ownerResponse(auth);
  try { const [roster, open] = await Promise.all([listOwnerParticipants(auth.user.email), joinRequestsOpen()]); return NextResponse.json({ ...roster, joinRequestsOpen: open }, { headers: { "Cache-Control": "no-store" } }); } catch (error) { const status = error instanceof LiveSessionError ? error.status : 503; return NextResponse.json({ error: error instanceof Error ? error.message : "Guest state is unavailable." }, { status }); }
}

export async function POST(request: Request) {
  const auth = await requireOwner(request);
  if (!auth.ok) return ownerResponse(auth);
  const body = await request.json().catch(() => ({})) as { ttlSeconds?: unknown };
  const ttlSeconds = typeof body.ttlSeconds === "number" ? body.ttlSeconds : 30 * 60;
  try { return NextResponse.json(await createGuestInvite(auth.user.email, ttlSeconds), { status: 201, headers: { "Cache-Control": "no-store" } }); } catch (error) { const status = error instanceof LiveSessionError ? error.status : 503; return NextResponse.json({ error: error instanceof Error ? error.message : "Guest invite is unavailable." }, { status }); }
}
