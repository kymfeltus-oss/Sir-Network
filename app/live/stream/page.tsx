import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { requireOwner } from "@/lib/live/auth";
import LiveRoom from "../LiveRoom";

export const dynamic = "force-dynamic";

/* Streamer POV (`?mode=streamer`) is owner-only, checked the same way as app/owner/layout.tsx.
   Everyone else is sent to the regular viewer room. */
export default async function LiveStreamPage({ searchParams }: { searchParams: Promise<{ [key: string]: string | string[] | undefined }> }) {
  if ((await searchParams).mode !== "streamer") return <LiveRoom />;
  const auth = await requireOwner(new Request("http://sir-network.internal/live/stream", { headers: await headers() }));
  if (!auth.ok) redirect("/live/stream");
  return <LiveRoom streamerPovAllowed />;
}
