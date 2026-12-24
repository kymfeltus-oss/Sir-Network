import type { Metadata } from "next";
import { readPublicCountdown } from "@/lib/live/public-countdown";
import ShowCountdown from "../ShowCountdown";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Countdown overlay | SIR. NETWORK", robots: { index: false } };

export default async function CountdownOverlayPage() {
  return <>
    <style>{"html,body{color-scheme:normal!important;background:transparent!important;overflow:hidden}"}</style>
    <ShowCountdown initial={await readPublicCountdown().catch(() => null)} overlay />
  </>;
}
