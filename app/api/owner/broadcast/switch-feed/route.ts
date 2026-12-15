import { NextResponse } from "next/server";
import { requireOwner, ownerResponse } from "@/lib/live/auth";
import { switchFeed } from "@/lib/live/broadcast";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const auth = await requireOwner(request);
  if (!auth.ok) return ownerResponse(auth);
  const body = await request.json().catch(() => ({})) as { source?: unknown };
  if (body.source !== "primary" && body.source !== "backup") return NextResponse.json({ error: "source must be primary or backup." }, { status: 400 });
  try {
    const result = await switchFeed(body.source, auth.user.email);
    return NextResponse.json(result, { status: result.ok ? 200 : 409, headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ error: "Feed switch is unavailable." }, { status: 503 });
  }
}
