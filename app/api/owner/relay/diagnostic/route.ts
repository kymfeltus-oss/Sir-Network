import { NextResponse } from "next/server";
import type { LiveKitDiagnostic } from "@/lib/live/diagnostic-types";
import { isOwnerAccount, ownerResponse, requireOwner } from "@/lib/live/auth";
import { readDiagnostic, runDiagnostic } from "@/lib/live/livekit-diagnostic";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { headers: { "Cache-Control": "no-store" } };

/* For the owner only, not other staff. GET: what is known without contacting LiveKit. POST: tests the connection once. */
async function answer(request: Request, work: (actorId: number) => Promise<LiveKitDiagnostic>) {
  const auth = await requireOwner(request);
  if (!auth.ok) return ownerResponse(auth);
  if (!isOwnerAccount(auth.user)) return NextResponse.json({ error: "Only the owner can test the LiveKit connection." }, { status: 403, ...NO_STORE });
  try {
    return NextResponse.json(await work(auth.user.id), NO_STORE);
  } catch (error) {
    console.error("[api/owner/relay/diagnostic] failed:", error instanceof Error ? error.name : "unknown");
    return NextResponse.json({ error: "The LiveKit check is unavailable." }, { status: 503, ...NO_STORE });
  }
}

export const GET = (request: Request) => answer(request, readDiagnostic);
export const POST = (request: Request) => answer(request, runDiagnostic);
