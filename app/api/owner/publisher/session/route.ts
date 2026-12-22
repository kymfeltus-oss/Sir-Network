import { NextResponse } from "next/server";
import { requireOwner, ownerResponse, type OwnerAuth } from "@/lib/live/auth";
import { activatePublisherSession, clearPublisherSession, createPublisherSession, renewPublisherSession } from "@/lib/live/broadcast";
import { resolvePublisherBrowserChannel } from "@/lib/owner-channel";
import { ensureLiveState } from "@/lib/live/state";

export const dynamic = "force-dynamic";

async function logPublisherRejection(method: string, status: number, reason: string, auth: OwnerAuth | null, sessionId?: unknown) {
  let publishStatus: string | null = null;
  try {
    publishStatus = (await ensureLiveState()).publish_status;
  } catch {
    publishStatus = null;
  }
  const actor = auth && !auth.ok && "user" in auth ? auth.user : auth?.ok ? auth.user : null;
  console.error("[owner-publisher-session]", JSON.stringify({
    method,
    status,
    reason,
    sessionId: typeof sessionId === "string" ? sessionId : null,
    actorRole: actor ? (actor.role || (Boolean(actor.admin) ? "admin" : "member")) : null,
    publishStatus,
  }));
}

async function clearResponse(sessionId: unknown, actor: string) {
  try {
    return NextResponse.json({ ok: true, state: await clearPublisherSession(typeof sessionId === "string" ? sessionId : null, actor) }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ error: "Publisher session cleanup is unavailable." }, { status: 503 });
  }
}

/* POST creates a camera session. POST ?action=end is the camera page's pagehide teardown: navigator.sendBeacon can
   only send POST, with a text body, so it parses the body as text. It does what DELETE does. */
export async function POST(request: Request) {
  const auth = await requireOwner(request);
  if (!auth.ok) {
    await logPublisherRejection("POST", auth.status, auth.message, auth);
    return ownerResponse(auth);
  }
  if (new URL(request.url).searchParams.get("action") === "end") {
    const body = await request.text().then((text) => JSON.parse(text) as { sessionId?: unknown }).catch(() => ({} as { sessionId?: unknown }));
    if (typeof body.sessionId !== "string" || !body.sessionId.trim()) {
      await logPublisherRejection("POST", 400, "sessionId is required.", auth, body.sessionId);
      return NextResponse.json({ error: "sessionId is required." }, { status: 400 });
    }
    return clearResponse(body.sessionId, auth.user.email);
  }
  try {
    const result = await createPublisherSession(auth.user.email, auth.user.id);
    if (!result.session) {
      await logPublisherRejection("POST", 409, result.error ?? "Publisher session could not be created.", auth);
      return NextResponse.json({ error: result.error }, { status: 409 });
    }
    return NextResponse.json({ session: result.session ? { ...result.session, browserChannel: resolvePublisherBrowserChannel(result.session.channel) } : null }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    await logPublisherRejection("POST", 503, error instanceof Error ? error.message : "Publisher session is unavailable.", auth);
    return NextResponse.json({ error: "Publisher session is unavailable." }, { status: 503 });
  }
}

/* PATCH activates the session once the camera is publishing; PATCH { action: "heartbeat" } renews its lease. */
export async function PATCH(request: Request) {
  const auth = await requireOwner(request);
  if (!auth.ok) {
    await logPublisherRejection("PATCH", auth.status, auth.message, auth);
    return ownerResponse(auth);
  }
  const body = await request.json().catch(() => ({})) as { sessionId?: unknown; action?: unknown };
  if (typeof body.sessionId !== "string" || !body.sessionId.trim()) {
    await logPublisherRejection("PATCH", 400, "sessionId is required.", auth, body.sessionId);
    return NextResponse.json({ error: "sessionId is required." }, { status: 400 });
  }
  try {
    if (body.action === "heartbeat") {
      const renewed = await renewPublisherSession(body.sessionId);
      if (!renewed.expiresAt) {
        await logPublisherRejection("PATCH", 409, renewed.error ?? "Publisher session is no longer active.", auth, body.sessionId);
        return NextResponse.json({ error: renewed.error }, { status: 409 });
      }
      return NextResponse.json({ ok: true, expiresAt: new Date(renewed.expiresAt).toISOString() }, { headers: { "Cache-Control": "no-store" } });
    }
    const result = await activatePublisherSession(body.sessionId, auth.user.email, auth.user.id);
    if (!result.state) {
      await logPublisherRejection("PATCH", 409, result.error ?? "Publisher session is no longer active.", auth, body.sessionId);
      return NextResponse.json({ error: result.error, reason: "PUBLISHER_SESSION_NOT_ACTIVE" }, { status: 409, headers: { "Cache-Control": "no-store" } });
    }
    return NextResponse.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    await logPublisherRejection("PATCH", 503, error instanceof Error ? error.message : "Publisher session is unavailable.", auth, body.sessionId);
    return NextResponse.json({ error: "Publisher session is unavailable." }, { status: 503 });
  }
}

export async function DELETE(request: Request) {
  const auth = await requireOwner(request);
  if (!auth.ok) {
    await logPublisherRejection("DELETE", auth.status, auth.message, auth);
    return ownerResponse(auth);
  }
  const body = await request.json().catch(() => ({})) as { sessionId?: unknown };
  return clearResponse(body.sessionId, auth.user.email);
}
