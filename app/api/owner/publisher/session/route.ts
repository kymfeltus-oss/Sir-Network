import { NextResponse } from "next/server";
import { requireOwner, ownerResponse } from "@/lib/live/auth";
import { activatePublisherSession, clearPublisherSession, createPublisherSession } from "@/lib/live/broadcast";
import { resolvePublisherBrowserChannel } from "@/lib/owner-channel";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const auth = await requireOwner(request);
  if (!auth.ok) return ownerResponse(auth);
  try {
    const result = await createPublisherSession(auth.user.email);
    if (!result.session) return NextResponse.json({ error: result.error }, { status: 409 });
    return NextResponse.json({ session: result.session ? { ...result.session, browserChannel: resolvePublisherBrowserChannel(result.session.channel) } : null }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ error: "Publisher session is unavailable." }, { status: 503 });
  }
}

export async function PATCH(request: Request) {
  const auth = await requireOwner(request);
  if (!auth.ok) return ownerResponse(auth);
  const body = await request.json().catch(() => ({})) as { sessionId?: unknown };
  if (typeof body.sessionId !== "string" || !body.sessionId.trim()) return NextResponse.json({ error: "sessionId is required." }, { status: 400 });
  try {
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
  try {
    return NextResponse.json({ ok: true, state: await clearPublisherSession(typeof body.sessionId === "string" ? body.sessionId : null, auth.user.email) }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ error: "Publisher session cleanup is unavailable." }, { status: 503 });
  }
}
