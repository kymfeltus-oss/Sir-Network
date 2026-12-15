import { buildOwnerSnapshot as buildSirSnapshot } from "@/lib/live/snapshot";
import { fetchVmixSnapshot } from "@/lib/owner/vmix/client";
import type { OwnerBroadcastSnapshot } from "@/lib/owner/contracts";
import type { GoLiveMode } from "@/lib/live/broadcast";

export async function buildIntegratedOwnerSnapshot(mode?: GoLiveMode): Promise<OwnerBroadcastSnapshot> {
  const source = await buildSirSnapshot(mode);
  const countdown = source.countdown;
  const currentState = source.state.current_state;
  const phase = currentState === "live" ? "live" : currentState === "scheduled" ? "scheduled" : currentState === "imminent_live" ? "preshow" : "idle";
  return {
    capturedAt: source.capturedAt,
    eventPhase: { phase, startTime: typeof countdown?.start_time === "string" ? countdown.start_time : null, endTime: typeof countdown?.end_time === "string" ? countdown.end_time : null, scheduleTimezone: typeof countdown?.schedule_timezone === "string" ? countdown.schedule_timezone : null },
    publish: source.publish,
    playback: source.playback,
    feed: source.feed,
    preflight: source.preflight,
    publisherSessionId: source.state.publisher_session_id,
    publisherChannel: source.state.publisher_channel,
    vmix: await fetchVmixSnapshot(),
  };
}
