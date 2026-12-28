import { NextResponse } from "next/server";
import { requireOwner } from "@/lib/live/auth";
import { isRecordingId } from "@/lib/live/recording-url";
import { readRecording, recordingLink, recordingPublished } from "@/lib/live/recordings";
import { societyReplayAccess } from "@/lib/live/society-gate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "private, no-store" };

/* A saved live. Checks who is asking, then sends them to a signed link that runs out, so the video itself never passes
   through the server. `?check=1` answers with the decision instead, for the player's message. */
export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await context.params;
    const row = isRecordingId(id) ? await readRecording(id) : null;
    if (!row) return NextResponse.json({ error: "Video not found." }, { status: 404, headers: NO_STORE });
    const minTierRank = Number(row.min_tier_rank);
    const published = await recordingPublished(id);
    const allowed = (published && await societyReplayAccess(request, minTierRank)) || (await requireOwner(request)).ok;
    if (!allowed && !published) return NextResponse.json({ error: "Video not found." }, { status: 404, headers: NO_STORE });
    if (new URL(request.url).searchParams.has("check")) return NextResponse.json({ allowed, minTierRank }, { headers: NO_STORE });
    if (!allowed) return NextResponse.json({ error: "This replay is for SIR Society members." }, { status: 403, headers: NO_STORE });
    return new Response(null, { status: 302, headers: { ...NO_STORE, Location: await recordingLink(row, published && minTierRank === 0) } });
  } catch (error) {
    console.error("[recordings] playback failed:", error instanceof Error ? error.message : error);
    return NextResponse.json({ error: "This video is unavailable right now." }, { status: 503, headers: NO_STORE });
  }
}
