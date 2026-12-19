import { NextResponse } from "next/server";
import { listLiveCatalogVideos } from "@/lib/live/catalog";
import { activePlayback, ensureLiveState } from "@/lib/live/state";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const state = await ensureLiveState();
    const livePlayback = activePlayback(state);
    const catalog = state.is_live ? [] : await listLiveCatalogVideos({ includeDrafts: false });
    const featured = catalog.find((video) => video.featured) ?? catalog[0] ?? null;
    const catalogPlayback = featured?.playbackUrl ?? "";
    return NextResponse.json({
      mode: state.is_live ? "live" : featured ? "catalog" : "offline",
      active: state.is_live,
      status: state.is_live ? "LIVE" : featured ? "CATALOG" : "OFFLINE",
      title: featured?.title ?? state.concert_title,
      playback_url: livePlayback ?? catalogPlayback,
      poster_url: featured?.thumbnailUrl ?? "",
      record_id: featured?.id ?? null,
      source_type: featured?.sourceType ?? (state.is_live ? "hls" : ""),
      category: featured?.category ?? "",
      description: featured?.description ?? "",
      duration_label: featured?.durationLabel ?? "",
      owner_name: state.headliner_name,
      publish_mode: state.publish_mode,
    }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ active: false, mode: "unavailable", status: "UNAVAILABLE", error: "Live state is unavailable." }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
