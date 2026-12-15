import { NextResponse } from "next/server";
import { requireOwner, ownerResponse } from "@/lib/live/auth";
import { fetchVmixSnapshot } from "@/lib/owner/vmix/client";
export const dynamic = "force-dynamic";
export async function GET(request: Request) { const auth = await requireOwner(request); if (!auth.ok) return ownerResponse(auth); return NextResponse.json({ ok: true, vmix: await fetchVmixSnapshot() }, { headers: { "Cache-Control": "no-store" } }); }
