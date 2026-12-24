import type { Metadata } from "next";
import { readPublicCountdown } from "@/lib/live/public-countdown";
import ShowCountdown from "./ShowCountdown";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Countdown | SIR. NETWORK" };

export default async function CountdownPage() {
  return <ShowCountdown initial={await readPublicCountdown().catch(() => null)} />;
}
