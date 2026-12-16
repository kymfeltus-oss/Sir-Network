import { NextResponse } from "next/server";
import { requireOwner, ownerResponse } from "@/lib/live/auth";
import { admitGuest, LiveSessionError, removeGuest, setGuestMute } from "@/lib/live/session";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ participantId: string }> };

function errorResponse(error: unknown) {
  const status = error instanceof LiveSessionError ? error.status : 503;
  return NextResponse.json({ error: error instanceof Error ? error.message : "Guest control is unavailable." }, { status });
}

export async function PATCH(request: Request, context: Context) {
  const auth = await requireOwner(request);
  if (!auth.ok) return ownerResponse(auth);
  const { participantId } = await context.params;
  const body = await request.json().catch(() => ({})) as { action?: unknown; muted?: unknown };
  try {
    if (body.action === "admit") return NextResponse.json({ participant: await admitGuest(auth.user.email, participantId) }, { headers: { "Cache-Control": "no-store" } });
    if (body.action === "remove") return NextResponse.json({ participant: await removeGuest(auth.user.email, participantId) }, { headers: { "Cache-Control": "no-store" } });
    if (body.action === "mute") return NextResponse.json({ participant: await setGuestMute(auth.user.email, participantId, body.muted === true) }, { headers: { "Cache-Control": "no-store" } });
    return NextResponse.json({ error: "Unsupported guest control." }, { status: 400 });
  } catch (error) { return errorResponse(error); }
}

export async function DELETE(request: Request, context: Context) {
  const auth = await requireOwner(request);
  if (!auth.ok) return ownerResponse(auth);
  const { participantId } = await context.params;
  try { return NextResponse.json({ participant: await removeGuest(auth.user.email, participantId) }, { headers: { "Cache-Control": "no-store" } }); } catch (error) { return errorResponse(error); }
}
