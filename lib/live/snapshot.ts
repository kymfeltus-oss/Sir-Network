import { buildPreflight, type GoLiveMode } from "@/lib/live/broadcast";
import { activePlayback, configuredFeedUrls, ensureLiveState, probeHlsManifest } from "@/lib/live/state";
import type { OwnerBroadcastSnapshot } from "@/lib/live/types";
import { loadProductionConfig } from "@/lib/live/production";

export async function buildOwnerSnapshot(requestedMode?: GoLiveMode): Promise<OwnerBroadcastSnapshot> {
  const state = await ensureLiveState();
  const mode = requestedMode ?? (state.publish_mode === "none" ? "external_hls" : state.publish_mode);
  const directCamera = mode === "browser_camera" || state.publish_mode === "browser_camera";
  const primary = directCamera ? null : state.primary_playback_url ?? configuredFeedUrls().primary;
  const backup = directCamera ? null : state.backup_playback_url ?? configuredFeedUrls().backup;
  const [primaryProbe, backupProbe] = directCamera
    ? [
        { reachable: false, detail: "Not used in direct camera mode." },
        { reachable: false, detail: "Not used in direct camera mode." },
      ]
    : await Promise.all([probeHlsManifest(primary), probeHlsManifest(backup)]);
  const playbackUrl = activePlayback(state);
  const playbackProbe = state.is_live && playbackUrl ? await probeHlsManifest(playbackUrl) : { reachable: false, detail: "Live playback is not active." };
  const preflight = await buildPreflight(mode);
  const production = await loadProductionConfig();

  return {
    capturedAt: new Date().toISOString(),
    state: { ...state, primary_playback_url: state.primary_playback_url ?? primary, backup_playback_url: state.backup_playback_url ?? backup },
    publish: { mode: state.publish_mode, status: state.publish_status, errorMessage: state.publish_error_message },
    playback: { status: state.playback_status, hlsUrl: playbackUrl, manifestReachable: playbackProbe.reachable, errorMessage: state.playback_error_message },
    feed: {
      activeSource: state.active_source,
      primary: { hlsUrl: primary, manifestReachable: primaryProbe.reachable, detail: primaryProbe.detail },
      backup: { hlsUrl: backup, manifestReachable: backupProbe.reachable, detail: backupProbe.detail },
    },
    preflight,
    countdown: production.countdown,
    graphics: production.graphics,
  };
}
