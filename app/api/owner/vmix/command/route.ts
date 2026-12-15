import { NextResponse } from "next/server";
import { requireOwner, ownerResponse } from "@/lib/live/auth";
import { callVmixFunction, fetchVmixSnapshot } from "@/lib/owner/vmix/client";
import { isAllowedVmixFunction } from "@/lib/owner/vmix/config";
export const dynamic = "force-dynamic";
export async function POST(request: Request) { const auth = await requireOwner(request); if (!auth.ok) return ownerResponse(auth); const body = await request.json().catch(() => ({})) as { function?: unknown; query?: unknown }; const fn = typeof body.function === "string" ? body.function : ""; if (!isAllowedVmixFunction(fn)) return NextResponse.json({ ok: false, error: "vMix function is not allowed." }, { status: 400 }); const query = body.query && typeof body.query === "object" ? body.query as Record<string, string> : {}; const result = await callVmixFunction(fn, query); return NextResponse.json({ ...result, vmix: await fetchVmixSnapshot() }, { status: result.ok ? 200 : 503 }); }
