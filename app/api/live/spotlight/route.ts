import { NextResponse } from "next/server";
import { activePlayback, ensureLiveState } from "@/lib/live/state";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const state = await ensureLiveState();
    return NextResponse.json({
      mode: state.is_live ? "live" : "offline",
      active: state.is_live,
      status: state.is_live ? "LIVE" : "OFFLINE",
      title: state.concert_title,
      playback_url: activePlayback(state) ?? "",
      poster_url: "",
      record_id: null,
      owner_name: state.headliner_name,
      publish_mode: state.publish_mode,
    }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ active: false, mode: "unavailable", status: "UNAVAILABLE", error: "Live state is unavailable." }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
