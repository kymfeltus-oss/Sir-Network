import { NextResponse } from "next/server";
import { requireOwner, ownerResponse } from "@/lib/live/auth";
import { buildIntegratedOwnerSnapshot } from "@/lib/owner/broadcast-snapshot";
import { updateLiveState } from "@/lib/live/state";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const auth = await requireOwner(request);
  if (!auth.ok) return ownerResponse(auth);
  // ?check=1 also checks the feeds, vMix and preflight, which takes seconds; the page's regular refresh does not ask for it.
  const probeProviders = new URL(request.url).searchParams.get("check") === "1";
  try {
    return NextResponse.json({ snapshot: await buildIntegratedOwnerSnapshot(undefined, { probeProviders }) }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ error: "Production state is unavailable." }, { status: 503 });
  }
}

export async function PATCH(request: Request) {
  const auth = await requireOwner(request);
  if (!auth.ok) return ownerResponse(auth);
  const body = await request.json().catch(() => ({})) as { title?: unknown; headliner?: unknown };
  const title = typeof body.title === "string" ? body.title.trim() : "";
  const headliner = typeof body.headliner === "string" ? body.headliner.trim() : "";
  if (!title || title.length > 160 || !headliner || headliner.length > 160) return NextResponse.json({ error: "Title and headliner are required and must be 160 characters or fewer." }, { status: 400 });
  try { return NextResponse.json({ ok: true, state: await updateLiveState({ concert_title: title, headliner_name: headliner, updated_by: auth.user.email }) }, { headers: { "Cache-Control": "no-store" } }); } catch { return NextResponse.json({ error: "Stream metadata is unavailable." }, { status: 503 }); }
}
