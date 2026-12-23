import { NextResponse } from "next/server";
import { currentUser } from "@/lib/auth";
import { askToJoin, cancelJoinRequest, joinRequestState, LiveSessionError } from "@/lib/live/session";
import { societyLiveAccess, societyRequiredBody } from "@/lib/live/society-gate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

function errorResponse(error: unknown) {
  if (error instanceof LiveSessionError) return NextResponse.json({ error: error.message }, { status: error.status, headers: NO_STORE });
  console.error("[api/live/join]", error);
  return NextResponse.json({ error: "Requests to join are unavailable. Try again shortly." }, { status: 503, headers: NO_STORE });
}

/* A viewer's own request to join the stage. GET reads it (polled only while one is open, which also keeps its place in
   the queue); POST { action: "ask" | "cancel" } changes it and returns the same state. */
export async function GET(request: Request) {
  try {
    const gate = await societyLiveAccess(request);
    if (!gate.allowed) return NextResponse.json(societyRequiredBody(gate), { status: 403, headers: NO_STORE });
    const user = await currentUser(request);
    return NextResponse.json(await joinRequestState(user?.id ?? null, true), { headers: NO_STORE });
  } catch (error) { return errorResponse(error); }
}

export async function POST(request: Request) {
  try {
    const user = await currentUser(request);
    if (!user) return NextResponse.json({ error: "Sign in to ask to join." }, { status: 401, headers: NO_STORE });
    const gate = await societyLiveAccess(request);
    if (!gate.allowed) return NextResponse.json(societyRequiredBody(gate), { status: 403, headers: NO_STORE });
    const body = await request.json().catch(() => null) as { action?: unknown } | null;
    if (body?.action === "ask") await askToJoin(user.id);
    else if (body?.action === "cancel") await cancelJoinRequest(user.id);
    else return NextResponse.json({ error: "Unsupported request." }, { status: 400, headers: NO_STORE });
    return NextResponse.json(await joinRequestState(user.id), { headers: NO_STORE });
  } catch (error) { return errorResponse(error); }
}
