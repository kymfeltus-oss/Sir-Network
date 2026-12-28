import { NextResponse } from "next/server";
import { listLiveCatalogVideos } from "@/lib/live/catalog";
import { relayUrl } from "@/lib/live/hls-relay";
import { activePlayback, ensureLiveState, validPlaybackUrl } from "@/lib/live/state";
import { societyLiveAccess, societyLockedBody } from "@/lib/live/society-gate";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const state = await ensureLiveState();
    const livePlayback = activePlayback(state);
    const gate = state.is_live ? await societyLiveAccess(request) : null;
    const catalog = state.is_live ? [] : await listLiveCatalogVideos({ includeDrafts: false });
    const featured = catalog.find((video) => video.featured) ?? catalog[0] ?? null;
    const catalogPlayback = featured?.playbackUrl ?? "";
    const result = {
      mode: state.is_live ? "live" : featured ? "catalog" : "offline",
      active: state.is_live,
      status: state.is_live ? "LIVE" : featured ? "CATALOG" : "OFFLINE",
      title: featured?.title ?? state.concert_title,
      ...(gate?.allowed === false ? {} : { playback_url: validPlaybackUrl(livePlayback) ? relayUrl(livePlayback) : catalogPlayback, poster_url: featured?.thumbnailUrl ?? "" }),
      record_id: featured?.id ?? null,
      source_type: featured?.sourceType ?? (state.is_live ? "hls" : ""),
      category: featured?.category ?? "",
      description: featured?.description ?? "",
      duration_label: featured?.durationLabel ?? "",
      owner_name: state.headliner_name,
      publish_mode: state.publish_mode,
      ...(gate?.allowed === false ? societyLockedBody(gate) : {}),
    };
    return NextResponse.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ active: false, mode: "unavailable", status: "UNAVAILABLE", error: "Live state is unavailable." }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
