import { NextResponse } from "next/server";
import { ownerResponse, requireOwner } from "@/lib/live/auth";
import { createDestination, deleteDestination, DestinationError, listDestinations, updateDestination } from "@/lib/live/destinations";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { headers: { "Cache-Control": "no-store" } };

/* The platforms a live is sent to. Every answer is the whole list, and never holds a stream key. */
async function answer(request: Request, change?: (actorId: number, body: Record<string, unknown>) => Promise<void>) {
  const auth = await requireOwner(request);
  if (!auth.ok) return ownerResponse(auth);
  try {
    if (change) {
      const body: unknown = await request.json().catch(() => null);
      if (!body || typeof body !== "object" || Array.isArray(body)) throw new DestinationError("The request is not valid.");
      await change(auth.user.id, body as Record<string, unknown>);
    }
    return NextResponse.json(await listDestinations(), NO_STORE);
  } catch (error) {
    if (error instanceof DestinationError) return NextResponse.json({ error: error.message }, { status: error.status, ...NO_STORE });
    // Name only: a database error can carry the values of the failed statement.
    console.error("[api/owner/destinations] failed:", error instanceof Error ? error.name : "unknown");
    return NextResponse.json({ error: change ? "The destination was not saved." : "Stream destinations are unavailable." }, { status: 503, ...NO_STORE });
  }
}

export const GET = (request: Request) => answer(request);
export const POST = (request: Request) => answer(request, createDestination);
export const PATCH = (request: Request) => answer(request, updateDestination);
export const DELETE = (request: Request) => answer(request, (actorId, body) => deleteDestination(actorId, body.id));
