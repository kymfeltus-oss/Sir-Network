import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { dbAll, dbBool, dbGet, dbRun } from "@/lib/db";
import { requireOwner, ownerResponse } from "@/lib/live/auth";
import { cleanCreatorTemplate } from "@/lib/owner/creator-templates";
import { clearMotion, readMotion } from "@/lib/live/motion";
import { loadProductionConfig, saveGraphicPreset, setGraphicActive } from "@/lib/live/production";
import {
  cleanGraphicsText, decodeGraphicsPresetMetadata, encodeGraphicsPresetMetadata, graphicsBuilderKindToPresetType,
  cleanGraphicsImageUrl, cleanGraphicsMediaUrl,
  normalizeDurationSeconds, normalizeGraphicsBuilderKind, normalizeGraphicLayoutMode, normalizeGraphicPositionAnchor,
  normalizeGraphicPercent, normalizeGraphicsPreset, normalizeGraphicZIndex, type OwnerGraphicsPreset, type OwnerGraphicsPresetMetadata,
} from "@/lib/owner/graphics-data-plane";

export const dynamic = "force-dynamic";

function publicPreset(row: Record<string, unknown>): OwnerGraphicsPreset {
  return { id: String(row.id), event_id: "current_event", type: String(row.type) as OwnerGraphicsPreset["type"], content_primary: String(row.content_primary ?? ""), content_secondary: row.content_secondary == null ? null : String(row.content_secondary), is_active_on_stream: row.is_active_on_stream === true || row.is_active_on_stream === 1, duration_seconds: Number(row.duration_seconds) || 0, expires_at: row.expires_at == null ? null : String(row.expires_at), created_at: String(row.created_at ?? "") };
}
function metadata(body: Record<string, unknown>, existing?: OwnerGraphicsPreset): OwnerGraphicsPresetMetadata {
  const previous = existing ? decodeGraphicsPresetMetadata(existing) : undefined;
  const kind = normalizeGraphicsBuilderKind(body.type ?? previous?.builderKind) ?? previous?.builderKind ?? "LOWER_THIRD";
  const base = previous ?? decodeGraphicsPresetMetadata({ type: graphicsBuilderKindToPresetType(kind), content_secondary: null });
  const mediaUrl = Object.prototype.hasOwnProperty.call(body, "mediaUrl") ? cleanGraphicsMediaUrl(body.mediaUrl) : base.mediaUrl;
  const imageUrl = Object.prototype.hasOwnProperty.call(body, "imageUrl") ? cleanGraphicsImageUrl(body.imageUrl) : base.imageUrl;
  return { secondaryText: cleanGraphicsText(body.contentSecondary ?? base.secondaryText ?? "", 260) || null, builderKind: kind, layoutMode: normalizeGraphicLayoutMode(body.layoutMode ?? base.layoutMode, kind), positionAnchor: normalizeGraphicPositionAnchor(body.positionAnchor ?? base.positionAnchor), xPercent: normalizeGraphicPercent(body.xPercent, base.xPercent), yPercent: normalizeGraphicPercent(body.yPercent, base.yPercent), widthPercent: normalizeGraphicPercent(body.widthPercent, base.widthPercent, 5, 100), heightPercent: normalizeGraphicPercent(body.heightPercent, base.heightPercent, 5, 100), zIndex: normalizeGraphicZIndex(body.zIndex ?? base.zIndex), mediaUrl, imageUrl, sponsorText: base.sponsorText, template: Object.prototype.hasOwnProperty.call(body, "template") ? cleanCreatorTemplate(body.template) : base.template };
}

export async function GET(request: Request) {
  const auth = await requireOwner(request); if (!auth.ok) return ownerResponse(auth);
  try { const config = await loadProductionConfig(); const motion = await readMotion(config.graphics.presets.map(normalizeGraphicsPreset)).catch(() => null); return NextResponse.json({ success: true, motion, presets: config.graphics.presets.map((row) => publicPreset(row as Record<string, unknown>)) }, { headers: { "Cache-Control": "no-store" } }); }
  catch { return NextResponse.json({ success: false, error: "Graphics presets are unavailable." }, { status: 503 }); }
}

export async function POST(request: Request) {
  const auth = await requireOwner(request); if (!auth.ok) return ownerResponse(auth);
  const body = await request.json().catch(() => ({})) as Record<string, unknown>;
  const kind = normalizeGraphicsBuilderKind(body.type); const primary = cleanGraphicsText(body.contentPrimary, 180);
  if (!kind || !primary) return NextResponse.json({ success: false, error: "Graphic type and primary content are required." }, { status: 400 });
  try { const saved = await saveGraphicPreset({ type: graphicsBuilderKindToPresetType(kind), content_primary: primary, content_secondary: encodeGraphicsPresetMetadata(metadata(body)), duration_seconds: normalizeDurationSeconds(body.durationSeconds), is_active_on_stream: false }, auth.user.email); return NextResponse.json({ success: true, preset: publicPreset(saved as unknown as Record<string, unknown>) }, { status: 201 }); }
  catch (error) { return NextResponse.json({ success: false, error: error instanceof Error ? error.message : "Unable to save graphic preset." }, { status: 400 }); }
}

export async function PATCH(request: Request) {
  const auth = await requireOwner(request); if (!auth.ok) return ownerResponse(auth);
  const body = await request.json().catch(() => ({})) as Record<string, unknown>; const id = typeof body.id === "string" ? body.id.trim() : "";
  if (!id) return NextResponse.json({ success: false, error: "Graphic id is required." }, { status: 400 });
  try {
    const row = await dbGet<Record<string, unknown>>("SELECT * FROM owner_graphics_presets WHERE id=?", [id]); if (!row) return NextResponse.json({ success: false, error: "Graphic preset was not found." }, { status: 404 });
    const current = publicPreset(row);
    if (typeof body.isActiveOnStream === "boolean" && Object.keys(body).length <= 2) await setGraphicActive(id, body.isActiveOnStream, auth.user.email);
    else { const next = metadata(body, current); const kind = normalizeGraphicsBuilderKind(body.type ?? next.builderKind) ?? next.builderKind; await dbRun("UPDATE owner_graphics_presets SET type=?,content_primary=?,content_secondary=?,duration_seconds=?,updated_by=? WHERE id=?", [graphicsBuilderKindToPresetType(kind), cleanGraphicsText(body.contentPrimary ?? current.content_primary, 180), encodeGraphicsPresetMetadata(next), normalizeDurationSeconds(body.durationSeconds ?? current.duration_seconds), auth.user.email, id]); if (typeof body.isActiveOnStream === "boolean") await setGraphicActive(id, body.isActiveOnStream, auth.user.email); }
    const updated = await dbGet<Record<string, unknown>>("SELECT * FROM owner_graphics_presets WHERE id=?", [id]); return NextResponse.json({ success: true, preset: publicPreset(updated ?? row) });
  } catch (error) { return NextResponse.json({ success: false, error: error instanceof Error ? error.message : "Unable to update graphic preset." }, { status: 400 }); }
}

export async function DELETE(request: Request) {
  const auth = await requireOwner(request); if (!auth.ok) return ownerResponse(auth);
  const body = await request.json().catch(() => ({})) as { id?: unknown };
  try { if (typeof body.id === "string" && body.id.trim()) { await dbRun("DELETE FROM owner_graphics_presets WHERE id=?", [body.id.trim()]); return NextResponse.json({ success: true, clearedCount: 1 }); } const result = await dbRun("UPDATE owner_graphics_presets SET is_active_on_stream=?,updated_by=? WHERE is_active_on_stream=?", [dbBool(false), auth.user.email, dbBool(true)]); await clearMotion(auth.user.email); return NextResponse.json({ success: true, clearedCount: Number((result as { count?: number })?.count ?? 0) }); }
  catch { return NextResponse.json({ success: false, error: "Unable to clear graphics." }, { status: 400 }); }
}
