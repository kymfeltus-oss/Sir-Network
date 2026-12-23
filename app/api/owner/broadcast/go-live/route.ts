import { after, NextResponse } from "next/server";
import { requireOwner, ownerResponse } from "@/lib/live/auth";
import { announceBroadcast } from "@/lib/live/alert-sender";
import { runGoLive, type GoLiveMode } from "@/lib/live/broadcast";

export const dynamic = "force-dynamic";
/* The live alerts go out after the response, a minute into the broadcast. */
export const maxDuration = 300;

function parseMode(value: unknown): GoLiveMode | null {
  return value === "external_hls" || value === "rtmp_encoder" || value === "browser_camera" ? value : null;
}

export async function POST(request: Request) {
  const auth = await requireOwner(request);
  if (!auth.ok) return ownerResponse(auth);
  const body = await request.json().catch(() => ({})) as { mode?: unknown };
  const mode = parseMode(body.mode);
  if (!mode) return NextResponse.json({ error: "A supported broadcast mode is required." }, { status: 400 });
  try {
    const result = await runGoLive(mode, auth.user.email);
    if (result.ok) after(() => announceBroadcast(request));
    return NextResponse.json({ ok: result.ok, state: result.state, message: result.message }, { status: result.ok ? 200 : 409, headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ error: "Broadcast start is unavailable." }, { status: 503 });
  }
}
