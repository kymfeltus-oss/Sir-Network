import { NextResponse } from "next/server";
import { feedName, relayPlaylist } from "@/lib/live/hls-relay";
import { societyLiveAccess, societyRequiredBody } from "@/lib/live/society-gate";
import { activePlayback, ensureLiveState, validPlaybackUrl } from "@/lib/live/state";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "private, no-store" };

/* The live's playlists (lib/live/hls-relay.ts). Players ask for one every few seconds, and each time the viewer's
   SIR. Society level is checked again, so losing it stops the video. */
export async function GET(request: Request, context: { params: Promise<{ feed: string; file: string }> }) {
  try {
    const { feed, file } = await context.params;
    const [state, gate] = await Promise.all([ensureLiveState(), societyLiveAccess(request)]);
    if (state.is_live && !gate.allowed) return NextResponse.json(societyRequiredBody(gate), { status: 403, headers: NO_STORE });
    const url = activePlayback(state);
    const playlist = validPlaybackUrl(url) && feedName(url) === feed ? await relayPlaylist(url, file, new URL(request.url).searchParams) : null;
    if (playlist === null) return NextResponse.json({ error: "Live stream is offline." }, { status: 404, headers: NO_STORE });
    return new Response(playlist, { headers: { ...NO_STORE, "Content-Type": "application/vnd.apple.mpegurl" } });
  } catch (error) {
    console.error("[stream/hls] playlist failed:", error instanceof Error ? error.message : error);
    return NextResponse.json({ error: "Live video is unavailable right now." }, { status: 502, headers: NO_STORE });
  }
}
