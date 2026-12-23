import { NextResponse } from "next/server";
import { cohostSpeaker } from "@/lib/ai/cohost-voice";
import { ownerResponse, requireOwner } from "@/lib/live/auth";
import { cohostFailure, readCohostStudio, speakLine } from "@/lib/live/cohost";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const headers = { "Cache-Control": "no-store" };

/** Which voice service is connected, if any. */
export async function GET(request: Request) {
  const auth = await requireOwner(request);
  if (!auth.ok) return ownerResponse(auth);
  return NextResponse.json({ voice: cohostSpeaker()?.provider ?? null }, { headers });
}

/** Makes the voice for one line in the approval box, for the owner to hear. Nothing goes on air here. */
export async function POST(request: Request) {
  const auth = await requireOwner(request);
  if (!auth.ok) return ownerResponse(auth);
  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  try {
    await speakLine(body ?? {});
    return NextResponse.json(await readCohostStudio(), { headers });
  } catch (error) {
    const known = cohostFailure(error);
    if (known) return NextResponse.json({ error: known.message }, { status: known.status, headers });
    console.error("Co-host voice failed:", error);
    return NextResponse.json({ error: "The co-host voice is unavailable." }, { status: 503, headers });
  }
}
