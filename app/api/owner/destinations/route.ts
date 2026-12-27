import { NextResponse } from "next/server";
import { isOwnerAccount, ownerResponse, requireOwner } from "@/lib/live/auth";
import { createDestination, deleteDestination, DestinationError, listDestinations, updateDestination } from "@/lib/live/destinations";
import { RelayError, relayIsUsing, syncRelayDestinations } from "@/lib/live/relay";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { headers: { "Cache-Control": "no-store" } };

const ON_AIR = "This platform is on air. Turn it off first, then change it.";

/** Turning a platform on or off takes effect at once, also during a live. Its address and key stay as they are while it is on air. */
async function changeDestination(actorId: number, body: Record<string, unknown>) {
  if ((body.serverUrl !== undefined || body.streamKey) && await relayIsUsing(Number(body.id))) throw new DestinationError(ON_AIR, 409);
  await updateDestination(actorId, body);
  if (typeof body.active !== "boolean") return;
  try {
    await syncRelayDestinations(body.active);
  } catch (error) {
    // The switch must show what is really being sent.
    await updateDestination(actorId, { id: body.id, active: !body.active });
    throw new DestinationError(error instanceof RelayError ? error.message : "The platform could not be switched during the live.", 502);
  }
}

async function removeDestination(actorId: number, body: Record<string, unknown>) {
  if (await relayIsUsing(Number(body.id))) throw new DestinationError(ON_AIR, 409);
  await deleteDestination(actorId, body.id);
}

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
    return NextResponse.json({ ...await listDestinations(), canTestLiveKit: isOwnerAccount(auth.user) }, NO_STORE);
  } catch (error) {
    if (error instanceof DestinationError) return NextResponse.json({ error: error.message }, { status: error.status, ...NO_STORE });
    // Name only: a database error can carry the values of the failed statement.
    console.error("[api/owner/destinations] failed:", error instanceof Error ? error.name : "unknown");
    return NextResponse.json({ error: change ? "The destination was not saved." : "Stream destinations are unavailable." }, { status: 503, ...NO_STORE });
  }
}

export const GET = (request: Request) => answer(request);
export const POST = (request: Request) => answer(request, createDestination);
export const PATCH = (request: Request) => answer(request, changeDestination);
export const DELETE = (request: Request) => answer(request, removeDestination);
