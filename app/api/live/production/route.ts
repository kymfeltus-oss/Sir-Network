import { NextResponse } from "next/server";
import { ensureLiveState } from "@/lib/live/state";
import { loadProductionConfig } from "@/lib/live/production";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const state = await ensureLiveState();
    const config = await loadProductionConfig();
    if (!state.is_live) return NextResponse.json({ countdown: null, graphics: [] }, { headers: { "Cache-Control": "no-store" } });
    return NextResponse.json({ countdown: config.countdown?.is_active ? config.countdown : null, graphics: config.graphics.presets.filter((preset) => preset.is_active_on_stream) }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ error: "Live production metadata is unavailable." }, { status: 503 });
  }
}
