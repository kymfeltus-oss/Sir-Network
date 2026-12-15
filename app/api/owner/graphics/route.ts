import { NextResponse } from "next/server";
import { requireOwner, ownerResponse } from "@/lib/live/auth";
import { loadProductionConfig, saveGraphicPreset, saveGraphicsTheme, setGraphicActive } from "@/lib/live/production";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const auth = await requireOwner(request);
  if (!auth.ok) return ownerResponse(auth);
  try { return NextResponse.json({ graphics: (await loadProductionConfig()).graphics }, { headers: { "Cache-Control": "no-store" } }); } catch { return NextResponse.json({ error: "Graphics state is unavailable." }, { status: 503 }); }
}

export async function POST(request: Request) {
  const auth = await requireOwner(request);
  if (!auth.ok) return ownerResponse(auth);
  const body = await request.json().catch(() => ({})) as { kind?: unknown; preset?: Record<string, unknown>; theme?: Record<string, unknown>; presetId?: unknown; active?: unknown };
  try {
    if (body.kind === "visibility" && typeof body.presetId === "string" && typeof body.active === "boolean") { await setGraphicActive(body.presetId, body.active, auth.user.email); return NextResponse.json({ ok: true }, { headers: { "Cache-Control": "no-store" } }); }
    if (body.kind === "theme" && body.theme) return NextResponse.json({ theme: await saveGraphicsTheme(body.theme, auth.user.email) }, { headers: { "Cache-Control": "no-store" } });
    if (body.preset) return NextResponse.json({ preset: await saveGraphicPreset(body.preset, auth.user.email) }, { status: 201, headers: { "Cache-Control": "no-store" } });
    return NextResponse.json({ error: "A preset or theme payload is required." }, { status: 400 });
  } catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "Graphics state is unavailable." }, { status: 400 }); }
}
