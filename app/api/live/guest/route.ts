import { NextResponse } from "next/server";
import { currentUser } from "@/lib/auth";
import { keepGuestSpot, LiveSessionError, previewGuestInvite, requestGuestJoin, updateGuestConnection } from "@/lib/live/session";

export const dynamic = "force-dynamic";

function errorResponse(error: unknown) {
  const status = error instanceof LiveSessionError ? error.status : 503;
  return NextResponse.json({ error: error instanceof Error ? error.message : "Guest session is unavailable." }, { status });
}

export async function GET(request: Request) {
  const token = new URL(request.url).searchParams.get("token")?.trim() || "";
  if (!token || token.length > 200) return NextResponse.json({ error: "A guest invite token is required." }, { status: 400 });
  // The guest page polls this while waiting and on stage, even after the invite expires, so it is also its check-in.
  await currentUser(request).then((user) => user ? keepGuestSpot(user.id) : undefined).catch((error) => console.error("[api/live/guest] check-in failed:", error));
  try { return NextResponse.json(await previewGuestInvite(token), { headers: { "Cache-Control": "no-store" } }); } catch (error) { return errorResponse(error); }
}

export async function POST(request: Request) {
  const user = await currentUser(request);
  if (!user) return NextResponse.json({ error: "Sign in required to join as a guest." }, { status: 401 });
  const body = await request.json().catch(() => ({})) as { action?: unknown; token?: unknown; participantId?: unknown; clientId?: unknown };
  const action = typeof body.action === "string" ? body.action : "request";
  try {
    if (action === "request") {
      if (typeof body.token !== "string" || !body.token.trim()) return NextResponse.json({ error: "token is required." }, { status: 400 });
      return NextResponse.json(await requestGuestJoin(body.token.trim(), user.id), { status: 201, headers: { "Cache-Control": "no-store" } });
    }
    if (action === "connected" || action === "leave") {
      if (typeof body.participantId !== "string" || !body.participantId.trim()) return NextResponse.json({ error: "participantId is required." }, { status: 400 });
      const clientId = typeof body.clientId === "string" && body.clientId.trim() ? body.clientId.trim().slice(0, 160) : "guest-client";
      return NextResponse.json({ participant: await updateGuestConnection(user.id, body.participantId.trim(), clientId, action === "connected") }, { headers: { "Cache-Control": "no-store" } });
    }
    return NextResponse.json({ error: "Unsupported guest action." }, { status: 400 });
  } catch (error) { return errorResponse(error); }
}
