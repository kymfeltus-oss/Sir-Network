import { societyLiveAccess } from "@/lib/live/society-gate";
import { ensureLiveState } from "@/lib/live/state";
import { isNativeAppShell } from "@/lib/native-shell";
import LiveRoom from "./LiveRoom";
import LiveStreamAccessEntry from "./LiveStreamAccessEntry";

/* What Join Live opens (/live/join and /live/stream): the stream when a broadcast is on, the Society screen when it is
   for members the visitor is not one of, and the offline welcome otherwise. */
export default async function viewerEntry(request: Request) {
  const [state, gate] = await Promise.all([ensureLiveState(), societyLiveAccess(request)]);
  if (state.is_live && !gate.allowed) return <LiveStreamAccessEntry minTierRank={gate.minTierRank} nativeApp={isNativeAppShell(request)} />;
  return <LiveRoom initialLive={state.is_live} />;
}
