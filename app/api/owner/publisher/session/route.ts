import { NextResponse } from "next/server";
import { requireOwner, ownerResponse } from "@/lib/live/auth";
import { activatePublisherSession, clearPublisherSession, createPublisherSession, renewPublisherSession } from "@/lib/live/broadcast";
import { resolvePublisherBrowserChannel } from "@/lib/owner-channel";

export const dynamic = "force-dynamic";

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
  if (!auth.ok) return ownerResponse(auth);
  if (new URL(request.url).searchParams.get("action") === "end") {
    const body = await request.text().then((text) => JSON.parse(text) as { sessionId?: unknown }).catch(() => ({} as { sessionId?: unknown }));
    if (typeof body.sessionId !== "string" || !body.sessionId.trim()) return NextResponse.json({ error: "sessionId is required." }, { status: 400 });
    return clearResponse(body.sessionId, auth.user.email);
  }
  try {
    const result = await createPublisherSession(auth.user.email);
    if (!result.session) return NextResponse.json({ error: result.error }, { status: 409 });
    return NextResponse.json({ session: result.session ? { ...result.session, browserChannel: resolvePublisherBrowserChannel(result.session.channel) } : null }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ error: "Publisher session is unavailable." }, { status: 503 });
  }
}

/* PATCH activates the session once the camera is publishing; PATCH { action: "heartbeat" } renews its lease. */
export async function PATCH(request: Request) {
  const auth = await requireOwner(request);
  if (!auth.ok) return ownerResponse(auth);
  const body = await request.json().catch(() => ({})) as { sessionId?: unknown; action?: unknown };
  if (typeof body.sessionId !== "string" || !body.sessionId.trim()) return NextResponse.json({ error: "sessionId is required." }, { status: 400 });
  try {
    if (body.action === "heartbeat") {
      const renewed = await renewPublisherSession(body.sessionId);
      return renewed.expiresAt ? NextResponse.json({ ok: true, expiresAt: new Date(renewed.expiresAt).toISOString() }, { headers: { "Cache-Control": "no-store" } }) : NextResponse.json({ error: renewed.error }, { status: 409 });
    }
    const result = await activatePublisherSession(body.sessionId, auth.user.email);
    return result.state ? NextResponse.json({ ok: true }, { headers: { "Cache-Control": "no-store" } }) : NextResponse.json({ error: result.error }, { status: 409 });
  } catch {
    return NextResponse.json({ error: "Publisher session is unavailable." }, { status: 503 });
  }
}

export async function DELETE(request: Request) {
  const auth = await requireOwner(request);
  if (!auth.ok) return ownerResponse(auth);
  const body = await request.json().catch(() => ({})) as { sessionId?: unknown };
  return clearResponse(body.sessionId, auth.user.email);
}
