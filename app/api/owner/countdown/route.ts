import { NextResponse } from "next/server";
import { requireOwner, ownerResponse } from "@/lib/live/auth";
import { loadProductionConfig, resetCountdown, saveCountdown, setCountdownActive } from "@/lib/live/production";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const auth = await requireOwner(request);
  if (!auth.ok) return ownerResponse(auth);
  try { return NextResponse.json({ countdown: (await loadProductionConfig()).countdown }, { headers: { "Cache-Control": "no-store" } }); } catch { return NextResponse.json({ error: "Countdown state is unavailable." }, { status: 503 }); }
}

export async function POST(request: Request) {
  const auth = await requireOwner(request);
  if (!auth.ok) return ownerResponse(auth);
  try {
    const body = await request.json() as { action?: unknown } & Record<string, unknown>;
    if (body.action === "start") return NextResponse.json({ countdown: await setCountdownActive(true, auth.user.email) }, { headers: { "Cache-Control": "no-store" } });
    if (body.action === "stop") return NextResponse.json({ countdown: await setCountdownActive(false, auth.user.email) }, { headers: { "Cache-Control": "no-store" } });
    if (body.action === "reset") { await resetCountdown(auth.user.email); return NextResponse.json({ countdown: null }, { headers: { "Cache-Control": "no-store" } }); }
    return NextResponse.json({ countdown: await saveCountdown(body, auth.user.email) }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "Countdown state is unavailable." }, { status: 400 }); }
}
