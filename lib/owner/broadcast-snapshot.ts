import { buildOwnerSnapshot as buildSirSnapshot } from "@/lib/live/snapshot";
import { fetchVmixSnapshot } from "@/lib/owner/vmix/client";
import type { OwnerBroadcastSnapshot } from "@/lib/owner/contracts";
import type { GoLiveMode } from "@/lib/live/broadcast";
import type { OwnerSnapshotOptions } from "@/lib/live/snapshot";

const FAST_SNAPSHOT_CACHE_MS = 1_000;
let fastSnapshotCache: { snapshot: OwnerBroadcastSnapshot; expiresAt: number } | null = null;
let fastSnapshotInFlight: Promise<OwnerBroadcastSnapshot> | null = null;

async function buildIntegratedOwnerSnapshotFresh(mode?: GoLiveMode, options: OwnerSnapshotOptions = {}): Promise<OwnerBroadcastSnapshot> {
  const checked = options.probeProviders !== false;
  const source = await buildSirSnapshot(mode, options);
  const lane = (feed: typeof source.feed.primary) => checked ? feed : { ...feed, manifestReachable: null, detail: null };
  const countdown = source.countdown;
  const currentState = source.state.current_state;
  const phase = currentState === "live" ? "live" : currentState === "scheduled" ? "scheduled" : currentState === "imminent_live" ? "preshow" : "idle";
  return {
    capturedAt: source.capturedAt,
    checkedAt: checked ? source.capturedAt : null,
    eventPhase: { phase, startTime: typeof countdown?.start_time === "string" ? countdown.start_time : null, endTime: typeof countdown?.end_time === "string" ? countdown.end_time : null, scheduleTimezone: typeof countdown?.schedule_timezone === "string" ? countdown.schedule_timezone : null },
    publish: source.publish,
    playback: checked ? source.playback : { ...source.playback, manifestReachable: null },
    feed: { activeSource: source.feed.activeSource, primary: lane(source.feed.primary), backup: lane(source.feed.backup) },
    preflight: source.preflight,
    publisherSessionId: source.state.publisher_session_id,
    publisherChannel: source.state.publisher_channel,
    vmix: checked ? await fetchVmixSnapshot() : null,
  };
}

export async function buildIntegratedOwnerSnapshot(mode?: GoLiveMode, options: OwnerSnapshotOptions = {}): Promise<OwnerBroadcastSnapshot> {
  const fast = mode === undefined && options.probeProviders === false;
  if (!fast) return buildIntegratedOwnerSnapshotFresh(mode, options);
  const now = Date.now();
  if (fastSnapshotCache && fastSnapshotCache.expiresAt > now) return fastSnapshotCache.snapshot;
  if (!fastSnapshotInFlight) {
    fastSnapshotInFlight = buildIntegratedOwnerSnapshotFresh(mode, options).then((snapshot) => {
      fastSnapshotCache = { snapshot, expiresAt: Date.now() + FAST_SNAPSHOT_CACHE_MS };
      return snapshot;
    }).finally(() => { fastSnapshotInFlight = null; });
  }
  return fastSnapshotInFlight;
}
