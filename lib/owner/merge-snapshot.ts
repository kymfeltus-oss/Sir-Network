import type { FeedLaneState, OwnerBroadcastSnapshot } from "@/lib/owner/contracts";

/** The status refresh every few seconds checks no feeds, vMix or preflight. Laying it over the snapshot on screen keeps
    the last real check there. A result for a feed address that has since changed is dropped. */
export function mergeSnapshot(current: OwnerBroadcastSnapshot, next: OwnerBroadcastSnapshot): OwnerBroadcastSnapshot {
  if (next.checkedAt) return next;
  const lane = (before: FeedLaneState, after: FeedLaneState): FeedLaneState => before.hlsUrl === after.hlsUrl ? before : after;
  return {
    ...next,
    checkedAt: current.checkedAt,
    playback: { ...next.playback, manifestReachable: current.playback.hlsUrl === next.playback.hlsUrl ? current.playback.manifestReachable : null },
    feed: { activeSource: next.feed.activeSource, primary: lane(current.feed.primary, next.feed.primary), backup: lane(current.feed.backup, next.feed.backup) },
    preflight: current.checkedAt ? current.preflight : next.preflight,
    vmix: current.vmix,
  };
}
