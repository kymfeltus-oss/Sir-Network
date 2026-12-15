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

export async function PATCH(request: Request) {
  const auth = await requireOwner(request);
  if (!auth.ok) return ownerResponse(auth);
  const body = await request.json().catch(() => ({})) as { offsetSeconds?: unknown };
  const offset = typeof body.offsetSeconds === "number" && Number.isFinite(body.offsetSeconds) ? Math.trunc(body.offsetSeconds) : 0;
  if (!offset) return NextResponse.json({ ok: true, message: "No countdown adjustment requested." });
  try {
    const current = (await loadProductionConfig()).countdown;
    if (!current) return NextResponse.json({ error: "No persisted countdown schedule exists." }, { status: 409 });
    const start = new Date(new Date(current.start_time).getTime() + offset * 1_000).toISOString();
    const end = new Date(new Date(current.end_time).getTime() + offset * 1_000).toISOString();
    const countdown = await saveCountdown({ ...current, start_time: start, end_time: end }, auth.user.email);
    return NextResponse.json({ ok: true, countdown, message: "Countdown schedule adjusted." }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Countdown adjustment failed." }, { status: 400 });
  }
}
