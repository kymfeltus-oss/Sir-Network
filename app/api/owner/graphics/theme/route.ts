import { NextResponse } from "next/server";
import { requireOwner, ownerResponse } from "@/lib/live/auth";
import { loadProductionConfig, saveGraphicsTheme } from "@/lib/live/production";
import { normalizeGraphicsTheme, type OwnerGraphicsTheme } from "@/lib/owner/graphics-data-plane";
export const dynamic = "force-dynamic";
function publicTheme(value: unknown): OwnerGraphicsTheme { return normalizeGraphicsTheme(value); }
export async function GET(request: Request) { const auth = await requireOwner(request); if (!auth.ok) return ownerResponse(auth); try { const config = await loadProductionConfig(); return NextResponse.json({ success: true, theme: publicTheme(config.graphics.theme) }, { headers: { "Cache-Control": "no-store" } }); } catch { return NextResponse.json({ success: false, error: "Graphics theme is unavailable." }, { status: 503 }); } }
export async function PATCH(request: Request) { const auth = await requireOwner(request); if (!auth.ok) return ownerResponse(auth); const body = await request.json().catch(() => ({})) as Record<string, unknown>; try { const theme = await saveGraphicsTheme({ corner_radius_px: body.cornerRadiusPx, padding_px: body.paddingPx, background_opacity_percent: body.backgroundOpacityPercent, placement_anchor: body.placementAnchor, custom_logo_url: body.customLogoUrl }, auth.user.email); return NextResponse.json({ success: true, theme: publicTheme(theme) }); } catch (error) { return NextResponse.json({ success: false, error: error instanceof Error ? error.message : "Unable to save graphics theme." }, { status: 400 }); } }
