import { NextResponse } from "next/server";
import { ownerResponse, requireOwner } from "@/lib/live/auth";
import { isVerifiedPublisherSession } from "@/lib/live/broadcast";
import { RelayError, relayPass, relaySnapshot, startRelay } from "@/lib/live/relay";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { headers: { "Cache-Control": "no-store" } };

/* GET: how sending to the other platforms is going.
   POST { action: "join" | "start", sessionId, channel, portrait? }: the camera page's own steps. Only the page that holds
   the current camera session may take them. */
export async function GET(request: Request) {
  const auth = await requireOwner(request);
  if (!auth.ok) return ownerResponse(auth);
  try {
    return NextResponse.json(await relaySnapshot(), NO_STORE);
  } catch (error) {
    console.error("[api/owner/relay] read failed:", error instanceof Error ? error.name : "unknown");
    return NextResponse.json({ error: "The platform status is unavailable." }, { status: 503, ...NO_STORE });
  }
}

export async function POST(request: Request) {
  const auth = await requireOwner(request);
  if (!auth.ok) return ownerResponse(auth);
  const body = await request.json().catch(() => null) as { action?: unknown; sessionId?: unknown; channel?: unknown; portrait?: unknown } | null;
  try {
    if (typeof body?.sessionId !== "string" || typeof body.channel !== "string" || !(await isVerifiedPublisherSession(request, body.sessionId, body.channel))) {
      return NextResponse.json({ error: "This camera page is not the one on air." }, { status: 409, ...NO_STORE });
    }
    if (body.action === "join") return NextResponse.json(await relayPass(), NO_STORE);
    if (body.action !== "start") return NextResponse.json({ error: "Unknown action." }, { status: 400, ...NO_STORE });
    await startRelay(body.portrait === true);
    return NextResponse.json(await relaySnapshot(), NO_STORE);
  } catch (error) {
    if (error instanceof RelayError) return NextResponse.json({ error: error.message }, { status: error.status, ...NO_STORE });
    console.error("[api/owner/relay] failed:", error instanceof Error ? error.name : "unknown");
    return NextResponse.json({ error: "Sending to the platforms is unavailable." }, { status: 503, ...NO_STORE });
  }
}
