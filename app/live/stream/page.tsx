import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { requireOwner } from "@/lib/live/auth";
import LiveRoom from "../LiveRoom";
import viewerEntry from "../viewerEntry";

export const dynamic = "force-dynamic";

/* Streamer POV (`?mode=streamer`) is owner-only, checked the same way as app/owner/layout.tsx.
   Everyone else is sent to the regular viewer room. */
export default async function LiveStreamPage({ searchParams }: { searchParams: Promise<{ [key: string]: string | string[] | undefined }> }) {
  const params = await searchParams;
  const request = new Request("http://sir-network.internal/live/stream", { headers: await headers() });
  if (params.mode !== "streamer") return viewerEntry(request);
  const auth = await requireOwner(request);
  if (!auth.ok) redirect("/live/stream");
  return <LiveRoom streamerPovAllowed />;
}
