import { NextResponse } from "next/server";
import { ownerResponse, requireOwner } from "@/lib/live/auth";
import { getRestreamHealth } from "@/lib/owner/restream";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const auth = await requireOwner(request);
  if (!auth.ok) return ownerResponse(auth);
  return NextResponse.json({ health: await getRestreamHealth() }, { headers: { "Cache-Control": "no-store" } });
}
