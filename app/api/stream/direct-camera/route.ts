import { NextResponse } from "next/server";
import { activeCameraChannel } from "@/lib/live/broadcast";
import { societyLiveAccess, societyRequiredBody } from "@/lib/live/society-gate";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const gate = await societyLiveAccess(request);
    if (!gate.allowed) return NextResponse.json(societyRequiredBody(gate), { status: 403, headers: { "Cache-Control": "no-store" } });
    const channel = await activeCameraChannel();
    return NextResponse.json({ active: Boolean(channel), channel }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ active: false, channel: null, error: "Live camera state is unavailable." }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
