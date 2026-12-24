import { NextResponse } from "next/server";
import { currentUser } from "@/lib/auth";
import { authRequired, handleError, readJson } from "@/lib/http";
import { listLiveGifts, liveMonetizationEarnings, sendLiveGift } from "@/lib/monetization/gifts";
import { requireOwner, ownerResponse } from "@/lib/live/auth";
import { societyLiveAccess, societyLockedBody, societyRequiredBody, societySendRefusal } from "@/lib/live/society-gate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const view = new URL(request.url).searchParams.get("view")?.trim().toLowerCase();
  if (view === "earnings") {
    const auth = await requireOwner(request);
    if (!auth.ok) return ownerResponse(auth);
    try {
      return NextResponse.json({ earnings: await liveMonetizationEarnings(auth.user.id) }, { headers: { "Cache-Control": "no-store" } });
    } catch (error) {
      return handleError(error);
    }
  }
  try {
    const gate = await societyLiveAccess(request);
    if (!gate.allowed) return NextResponse.json({ ...societyLockedBody(gate), gifts: [] }, { headers: { "Cache-Control": "no-store" } });
    return NextResponse.json({ gifts: await listLiveGifts() }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return handleError(error);
  }
}

export async function POST(request: Request) {
  try {
    const user = authRequired(await currentUser(request));
    // Before anything is read or charged: a member below the level never spends coins in a room they cannot see.
    const refusal = await societySendRefusal(request, user.id);
    if (refusal) return NextResponse.json(societyRequiredBody(refusal), { status: 403, headers: { "Cache-Control": "no-store" } });
    const body = await readJson(request);
    return NextResponse.json(await sendLiveGift(user, body), { status: 201, headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return handleError(error);
  }
}

