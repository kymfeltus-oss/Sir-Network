import { NextResponse } from "next/server";
import { readPublicCountdown } from "@/lib/live/public-countdown";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    return NextResponse.json(await readPublicCountdown(), { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ error: "The countdown is unavailable." }, { status: 503 });
  }
}
