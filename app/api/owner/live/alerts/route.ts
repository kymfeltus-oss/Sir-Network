import { NextResponse } from "next/server";
import { ownerResponse, requireOwner } from "@/lib/live/auth";
import { alertsOverview, setAlertsEnabled } from "@/lib/live/alert-sender";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

/* The live alert switch for the camera page: GET reads it with the list sizes and the last send, PUT { enabled } saves it. */
export async function GET(request: Request) {
  const auth = await requireOwner(request);
  if (!auth.ok) return ownerResponse(auth);
  try { return NextResponse.json(await alertsOverview(), { headers: NO_STORE }); }
  catch { return NextResponse.json({ error: "Live alerts are unavailable." }, { status: 503, headers: NO_STORE }); }
}

export async function PUT(request: Request) {
  const auth = await requireOwner(request);
  if (!auth.ok) return ownerResponse(auth);
  const body = await request.json().catch(() => ({})) as { enabled?: unknown };
  if (typeof body.enabled !== "boolean") return NextResponse.json({ error: "Choose on or off." }, { status: 400 });
  try {
    await setAlertsEnabled(body.enabled);
    return NextResponse.json(await alertsOverview(), { headers: NO_STORE });
  } catch { return NextResponse.json({ error: "Live alerts could not be saved." }, { status: 503, headers: NO_STORE }); }
}
