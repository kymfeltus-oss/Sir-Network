import type { Metadata } from "next";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { requireOwner } from "@/lib/live/auth";
import { readLiveState } from "@/lib/live/state";
import LiveRoom from "../LiveRoom";
import viewerEntry from "../viewerEntry";

export const dynamic = "force-dynamic";

const CARD_IMAGE = { url: "/assets/live-share-card.jpg", width: 1200, height: 630, type: "image/jpeg", alt: "SIR. NETWORK, with Sir William G. McCray III" };

/* The card shown when the live link is shared: the show's title while it is on or scheduled, and a general one
   otherwise. No canonical address on purpose: social sites would then ignore the per-show part of the link and
   keep showing an earlier show's card (see LiveShareButton). */
export async function generateMetadata(): Promise<Metadata> {
  const state = await readLiveState().catch(() => null);
  const show = state && (state.is_live || state.current_state !== "offline") ? state : null;
  const title = show?.concert_title || "SIR. NETWORK Live";
  const host = show?.headliner_name;
  const description = host && host !== "SIR. NETWORK" ? `Watch ${host} live on SIR. NETWORK.` : "Watch live on SIR. NETWORK.";
  return {
    metadataBase: new URL(process.env.SIR_ORIGIN || "https://www.sirwilliamnetwork.live"),
    title: title.includes("SIR. NETWORK") ? title : `${title} | SIR. NETWORK Live`,
    description,
    openGraph: { title, description, siteName: "SIR. NETWORK", type: "website", images: [CARD_IMAGE] },
    twitter: { card: "summary_large_image", title, description, images: [CARD_IMAGE] },
  };
}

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
