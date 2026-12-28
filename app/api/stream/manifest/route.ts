import { NextRequest, NextResponse } from "next/server";
import { requireOwner } from "@/lib/live/auth";
import { relayUrl } from "@/lib/live/hls-relay";
import { activePlayback, ensureLiveState, validPlaybackUrl } from "@/lib/live/state";
import { societyLiveAccess, societyRequiredBody } from "@/lib/live/society-gate";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const experience = request.nextUrl.searchParams.get("experience")?.trim() || "main_stage";
  if (!/^[a-z0-9_-]{1,40}$/i.test(experience)) return NextResponse.json({ success: false, error: "Invalid stream experience." }, { status: 400 });
  try {
    const state = await ensureLiveState();
    const gate = await societyLiveAccess(request);
    if (state.is_live && !gate.allowed) return NextResponse.json(societyRequiredBody(gate), { status: 403, headers: { "Cache-Control": "no-store" } });
    const playbackUrl = activePlayback(state);
    if (!state.is_live || state.publish_mode === "browser_camera" || !validPlaybackUrl(playbackUrl)) {
      return NextResponse.json({ success: false, error: "Live stream is offline or has no active HLS playback URL." }, { status: 404, headers: { "Cache-Control": "no-store" } });
    }
    // The provider's address opens every show it ever carries, so only production accounts get it.
    const address = (await requireOwner(request)).ok ? playbackUrl : relayUrl(playbackUrl);
    return NextResponse.json({ success: true, activeExperience: experience, activeSource: state.active_source, playbackUrl: address }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ success: false, error: "Live state is unavailable." }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
