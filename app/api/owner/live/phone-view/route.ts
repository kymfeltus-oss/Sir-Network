import { NextResponse } from "next/server";
import { ownerResponse, requireOwner } from "@/lib/live/auth";
import { isPhoneView } from "@/lib/live/phone-view";
import { readPhoneView, savePhoneView } from "@/lib/live/phone-view-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

/* The streamer's phone view: GET reads it, PUT { view } saves it. Viewers get it from /api/live/production. */
export async function GET(request: Request) {
  const auth = await requireOwner(request);
  if (!auth.ok) return ownerResponse(auth);
  try { return NextResponse.json({ view: await readPhoneView() }, { headers: NO_STORE }); }
  catch { return NextResponse.json({ error: "The phone view is unavailable." }, { status: 503, headers: NO_STORE }); }
}

export async function PUT(request: Request) {
  const auth = await requireOwner(request);
  if (!auth.ok) return ownerResponse(auth);
  const body = await request.json().catch(() => null) as { view?: unknown } | null;
  if (!isPhoneView(body?.view)) return NextResponse.json({ error: "Choose whole or fill." }, { status: 400 });
  try {
    await savePhoneView(body.view);
    return NextResponse.json({ view: body.view }, { headers: NO_STORE });
  } catch { return NextResponse.json({ error: "The phone view could not be saved." }, { status: 503, headers: NO_STORE }); }
}
