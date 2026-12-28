import { get } from "@vercel/blob";
import { NextResponse } from "next/server";
import { SOUNDS } from "@/app/owner/publish/camera/soundboard/sounds";
import { ownerResponse, requireOwner } from "@/lib/live/auth";
import { recordingStorageReady } from "@/lib/live/recordings";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "private, no-store" };

/* One soundboard sound, for accounts that can go live. The files are kept in the private store as sounds/<id>.mp3, never in
   the public folder, and are sent through here so no link to them is ever handed out. */
export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const auth = await requireOwner(request);
    if (!auth.ok) return ownerResponse(auth);
    const { id } = await context.params;
    if (!SOUNDS.some((sound) => sound.id === id)) return NextResponse.json({ error: "Sound not found." }, { status: 404, headers: NO_STORE });
    if (!recordingStorageReady()) return NextResponse.json({ error: "Sound storage is not connected." }, { status: 503, headers: NO_STORE });
    const file = await get(`sounds/${id}.mp3`, { access: "private" });
    if (file?.statusCode !== 200) return NextResponse.json({ error: "Sound not found." }, { status: 404, headers: NO_STORE });
    return new Response(file.stream, { headers: { ...NO_STORE, "Content-Type": "audio/mpeg", "X-Content-Type-Options": "nosniff" } });
  } catch (error) {
    console.error("[sounds] read failed:", error instanceof Error ? error.message : error);
    return NextResponse.json({ error: "This sound is unavailable right now." }, { status: 503, headers: NO_STORE });
  }
}
