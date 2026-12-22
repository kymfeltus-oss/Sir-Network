import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { requireOwner } from "@/lib/live/auth";
import { societyLiveAccess } from "@/lib/live/society-gate";
import { ensureLiveState } from "@/lib/live/state";
import LiveRoom from "../LiveRoom";
import LiveStreamAccessEntry from "../LiveStreamAccessEntry";

export const dynamic = "force-dynamic";

/* Streamer POV (`?mode=streamer`) is owner-only, checked the same way as app/owner/layout.tsx.
   Everyone else is sent to the regular viewer room. */
export default async function LiveStreamPage({ searchParams }: { searchParams: Promise<{ [key: string]: string | string[] | undefined }> }) {
  const params = await searchParams;
  const request = new Request("http://sir-network.internal/live/stream", { headers: await headers() });
  if (params.mode !== "streamer") {
    const [state, gate] = await Promise.all([ensureLiveState(), societyLiveAccess(request)]);
    if (state.is_live && !gate.allowed) return <LiveStreamAccessEntry minTierRank={gate.minTierRank} />;
    return <LiveRoom />;
  }
  const auth = await requireOwner(request);
  if (!auth.ok) redirect("/live/stream");
  return <LiveRoom streamerPovAllowed />;
}
