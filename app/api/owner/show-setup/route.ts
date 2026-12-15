import { NextResponse } from "next/server";
import { requireOwner, ownerResponse } from "@/lib/live/auth";
import { loadShowSetupState, saveShowSetupState } from "@/lib/owner/show-setup-state";
export const dynamic = "force-dynamic";
export async function GET(request: Request) { const auth = await requireOwner(request); if (!auth.ok) return ownerResponse(auth); try { return NextResponse.json({ ok: true, state: await loadShowSetupState() }, { headers: { "Cache-Control": "no-store" } }); } catch { return NextResponse.json({ error: "Show setup is unavailable." }, { status: 503 }); } }
export async function POST(request: Request) { const auth = await requireOwner(request); if (!auth.ok) return ownerResponse(auth); const body = await request.json().catch(() => ({})) as Record<string, unknown>; try { return NextResponse.json({ ok: true, state: await saveShowSetupState(body, auth.user.email), message: "Show setup persisted in SIR." }, { headers: { "Cache-Control": "no-store" } }); } catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "Show setup could not be saved." }, { status: 400 }); } }
