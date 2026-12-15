import { NextResponse } from "next/server";
import { requireOwner, ownerResponse } from "@/lib/live/auth";
import { endBroadcast } from "@/lib/live/broadcast";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const auth = await requireOwner(request);
  if (!auth.ok) return ownerResponse(auth);
  try {
    return NextResponse.json({ ok: true, state: await endBroadcast(auth.user.email) }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ error: "Broadcast stop is unavailable." }, { status: 503 });
  }
}
