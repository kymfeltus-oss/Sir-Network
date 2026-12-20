import { NextResponse } from "next/server";
import { ensureLiveState } from "@/lib/live/state";
import { isGraphicOnAir, loadProductionConfig } from "@/lib/live/production";
import { normalizeGraphicsPreset, normalizeGraphicsTheme } from "@/lib/owner/graphics-data-plane";

export const dynamic = "force-dynamic";

/* Public production metadata for the live room. loadProductionConfig switches expired graphics off first, and
   isGraphicOnAir drops any that expire between that write and this response; each graphic carries expiresAt so the
   room can take it down on time between reads. */
export async function GET() {
  try {
    const state = await ensureLiveState();
    const config = await loadProductionConfig();
    if (!state.is_live) return NextResponse.json({ countdown: null, graphics: [], theme: null }, { headers: { "Cache-Control": "no-store" } });
    const now = Date.now();
    return NextResponse.json({
      countdown: config.countdown?.is_active ? config.countdown : null,
      graphics: config.graphics.presets.filter((preset) => isGraphicOnAir(preset, now)).map(normalizeGraphicsPreset),
      theme: config.graphics.theme ? normalizeGraphicsTheme(config.graphics.theme) : null,
    }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("[api/live/production] production metadata read failed:", error);
    return NextResponse.json({ error: "Live production metadata is unavailable." }, { status: 503 });
  }
}
