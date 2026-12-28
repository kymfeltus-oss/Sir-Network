import { NextResponse } from "next/server";
import { ensureLiveState } from "@/lib/live/state";
import { readOnAir } from "@/lib/live/on-air";
import { societyLiveAccess, societyLockedBody } from "@/lib/live/society-gate";

export const dynamic = "force-dynamic";

/* Production metadata for the live room, for viewers whose SIR. Society level opens the live. readOnAir switches expired graphics off first, and
   drops any that expire between that write and this response; each graphic carries expiresAt so the
   room can take it down on time between reads. */
export async function GET(request: Request) {
  try {
    const state = await ensureLiveState();
    const gate = await societyLiveAccess(request);
    if (state.is_live && !gate.allowed) return NextResponse.json({ ...societyLockedBody(gate), countdown: null, graphics: [], theme: null, motion: null }, { headers: { "Cache-Control": "no-store" } });
    const onAir = await readOnAir();
    if (!state.is_live) return NextResponse.json({ countdown: null, graphics: [], theme: null, motion: null }, { headers: { "Cache-Control": "no-store" } });
    return NextResponse.json(onAir, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("[api/live/production] production metadata read failed:", error);
    return NextResponse.json({ error: "Live production metadata is unavailable." }, { status: 503 });
  }
}
