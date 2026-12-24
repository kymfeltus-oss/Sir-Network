import { after, NextResponse } from "next/server";
import { requireOwner, ownerResponse, type OwnerAuth } from "@/lib/live/auth";
import { activatePublisherSession, clearPublisherSession, createPublisherSession, renewPublisherSession } from "@/lib/live/broadcast";
import { resolvePublisherBrowserChannel } from "@/lib/owner-channel";
import { readLiveState } from "@/lib/live/state";

export const dynamic = "force-dynamic";

/** The camera page waits for PATCH before it shows itself connected, so a stalled database gets an answer instead of silence. */
const SESSION_TIMEOUT_MS = 5_000;
class SessionTimeout extends Error {}

async function withinTimeLimit<T>(work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([work, new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new SessionTimeout("The database did not answer in time.")), SESSION_TIMEOUT_MS); })]);
  } finally {
    clearTimeout(timer);
  }
}

/** Written after the response is sent: the log line reads the live state, and the page must not wait for that. */
function logPublisherRejection(...details: Parameters<typeof writePublisherRejection>) {
  after(() => writePublisherRejection(...details));
}

async function writePublisherRejection(method: string, status: number, reason: string, auth: OwnerAuth | null, sessionId?: unknown) {
  let publishStatus: string | null = null;
  try {
    publishStatus = (await readLiveState())?.publish_status ?? null;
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
    logPublisherRejection("POST", auth.status, auth.message, auth);
    return ownerResponse(auth);
  }
  if (new URL(request.url).searchParams.get("action") === "end") {
    const body = await request.text().then((text) => JSON.parse(text) as { sessionId?: unknown }).catch(() => ({} as { sessionId?: unknown }));
    if (typeof body.sessionId !== "string" || !body.sessionId.trim()) {
      logPublisherRejection("POST", 400, "sessionId is required.", auth, body.sessionId);
      return NextResponse.json({ error: "sessionId is required." }, { status: 400 });
    }
    return clearResponse(body.sessionId, auth.user.email);
  }
  try {
    const result = await createPublisherSession(auth.user.email, auth.user.id);
    if (!result.session) {
      logPublisherRejection("POST", 409, result.error ?? "Publisher session could not be created.", auth);
      return NextResponse.json({ error: result.error }, { status: 409 });
    }
    return NextResponse.json({ session: result.session ? { ...result.session, browserChannel: resolvePublisherBrowserChannel(result.session.channel) } : null }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    logPublisherRejection("POST", 503, error instanceof Error ? error.message : "Publisher session is unavailable.", auth);
    return NextResponse.json({ error: "Publisher session is unavailable." }, { status: 503 });
  }
}

/* PATCH activates the session once the camera is publishing; PATCH { action: "heartbeat" } renews its lease. */
export async function PATCH(request: Request) {
  const body = await request.json().catch(() => ({})) as { sessionId?: unknown; action?: unknown };
  let auth: OwnerAuth | null = null;
  const refuse = (status: number, error: string, reason?: string) => {
    logPublisherRejection("PATCH", status, error, auth, body.sessionId);
    return NextResponse.json({ error, reason }, { status, headers: { "Cache-Control": "no-store" } });
  };
  try {
    return await withinTimeLimit((async () => {
      const owner = await requireOwner(request);
      auth = owner;
      if (!owner.ok) {
        logPublisherRejection("PATCH", owner.status, owner.message, owner);
        return ownerResponse(owner);
      }
      if (typeof body.sessionId !== "string" || !body.sessionId.trim()) return refuse(400, "sessionId is required.");
      if (body.action === "heartbeat") {
        const renewed = await renewPublisherSession(body.sessionId);
        if (!renewed.expiresAt) return refuse(409, renewed.error ?? "Publisher session is no longer active.");
        return NextResponse.json({ ok: true, expiresAt: new Date(renewed.expiresAt).toISOString() }, { headers: { "Cache-Control": "no-store" } });
      }
      const result = await activatePublisherSession(body.sessionId, owner.user.email, owner.user.id);
      if (!result.ok) return refuse(409, result.error ?? "Publisher session is no longer active.", "PUBLISHER_SESSION_NOT_ACTIVE");
      return NextResponse.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
    })());
  } catch (error) {
    logPublisherRejection("PATCH", 503, error instanceof Error ? error.message : "Publisher session is unavailable.", auth, body.sessionId);
    return error instanceof SessionTimeout
      ? NextResponse.json({ error: "The site took too long to connect the camera. Try again in a moment.", reason: "PUBLISHER_SESSION_TIMEOUT" }, { status: 503, headers: { "Cache-Control": "no-store" } })
      : NextResponse.json({ error: "Publisher session is unavailable." }, { status: 503 });
  }
}

export async function DELETE(request: Request) {
  const auth = await requireOwner(request);
  if (!auth.ok) {
    logPublisherRejection("DELETE", auth.status, auth.message, auth);
    return ownerResponse(auth);
  }
  const body = await request.json().catch(() => ({})) as { sessionId?: unknown };
  return clearResponse(body.sessionId, auth.user.email);
}
