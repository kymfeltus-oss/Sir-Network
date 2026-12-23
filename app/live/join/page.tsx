import { headers } from "next/headers";
import viewerEntry from "../viewerEntry";

export const dynamic = "force-dynamic";

export default async function LiveJoinPage() {
  return viewerEntry(new Request("http://sir-network.internal/live/join", { headers: await headers() }));
}
