import { NextResponse } from "next/server";
import { handleError } from "@/lib/http";
import { ensureGiftCatalog, listGiftCatalog } from "@/lib/monetization/gifts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    return NextResponse.json({ gifts: await listGiftCatalog() }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return handleError(error);
  }
}

export async function HEAD() {
  try {
    await ensureGiftCatalog();
    return new Response(null, { status: 200, headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return handleError(error);
  }
}

