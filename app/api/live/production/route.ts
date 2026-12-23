import { NextResponse } from "next/server";
import { ensureLiveState } from "@/lib/live/state";
import { DEFAULT_PHONE_VIEW } from "@/lib/live/phone-view";
import { readPhoneView } from "@/lib/live/phone-view-store";
import { readMotion } from "@/lib/live/motion";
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
    if (!state.is_live) return NextResponse.json({ countdown: null, graphics: [], theme: null, motion: null }, { headers: { "Cache-Control": "no-store" } });
    // Only a preference: the graphics still go out if it cannot be read.
    const phoneView = await readPhoneView().catch(() => DEFAULT_PHONE_VIEW);
    const graphics = config.graphics.presets.map(normalizeGraphicsPreset);
    const motion = await readMotion(graphics).catch((error) => { console.error("[api/live/production] motion read failed:", error); return null; });
    const now = Date.now();
    return NextResponse.json({
      countdown: config.countdown?.is_active ? config.countdown : null,
      graphics: graphics.filter((_, index) => isGraphicOnAir(config.graphics.presets[index], now)),
      theme: config.graphics.theme ? normalizeGraphicsTheme(config.graphics.theme) : null,
      phoneView,
      motion,
    }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("[api/live/production] production metadata read failed:", error);
    return NextResponse.json({ error: "Live production metadata is unavailable." }, { status: 503 });
  }
}
