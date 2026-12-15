import { NextResponse } from "next/server";
import { activeCameraChannel } from "@/lib/live/broadcast";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const channel = await activeCameraChannel();
    return NextResponse.json({ active: Boolean(channel), channel }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ active: false, channel: null, error: "Live camera state is unavailable." }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
