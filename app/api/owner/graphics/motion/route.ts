import { NextResponse } from "next/server";
import { requireOwner, ownerResponse } from "@/lib/live/auth";
import { changeMotion, MotionError, readMotionStudio } from "@/lib/live/motion";
import { loadProductionConfig } from "@/lib/live/production";
import { ensureLiveState } from "@/lib/live/state";
import { canLoop } from "@/lib/owner/broadcast-motion";
import { normalizeGraphicsPreset, normalizeGraphicsTheme } from "@/lib/owner/graphics-data-plane";

export const dynamic = "force-dynamic";

const headers = { "Cache-Control": "no-store" };

async function load() {
  const [state, config] = await Promise.all([ensureLiveState(), loadProductionConfig()]);
  return { live: state.is_live, graphics: config.graphics.presets.map(normalizeGraphicsPreset), theme: config.graphics.theme ? normalizeGraphicsTheme(config.graphics.theme) : null };
}

async function reply({ live, graphics, theme }: Awaited<ReturnType<typeof load>>) {
  return NextResponse.json({ state: await readMotionStudio(graphics, live), loopable: graphics.filter(canLoop), theme }, { headers });
}

function failure(error: unknown) {
  if (error instanceof MotionError) return NextResponse.json({ error: error.message }, { status: 400, headers });
  console.error("Broadcast motion failed:", error);
  return NextResponse.json({ error: "The motion controls are unavailable." }, { status: 503, headers });
}

export async function GET(request: Request) {
  const auth = await requireOwner(request);
  if (!auth.ok) return ownerResponse(auth);
  try { return await reply(await load()); } catch (error) { return failure(error); }
}

export async function POST(request: Request) {
  const auth = await requireOwner(request);
  if (!auth.ok) return ownerResponse(auth);
  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  try {
    const current = await load();
    await changeMotion(body ?? {}, current.graphics, auth.user.email);
    return await reply(current);
  } catch (error) { return failure(error); }
}
