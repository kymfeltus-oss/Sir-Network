import { NextResponse } from "next/server";
import { configuredIceServers } from "@/lib/live/ice-config";

export const dynamic = "force-dynamic";

/** ICE servers for the browser-camera peers. Viewers need TURN too, so this is readable by anyone who can watch. */
export async function GET() {
  return NextResponse.json(configuredIceServers(), { headers: { "Cache-Control": "no-store" } });
}
