import { NextResponse } from "next/server";
import { requireOwner } from "@/lib/live/auth";
import { isFileOnAir } from "@/lib/live/on-air";
import { storedFileLink } from "@/lib/live/recordings";
import { societyLiveAccess, societyRequiredBody } from "@/lib/live/society-gate";
import { ensureLiveState } from "@/lib/live/state";
import { assetPathname, assetType, isVoiceName } from "@/lib/owner/graphics-assets";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "private, no-store" };
/** A picture or voice clip is fetched as soon as its link arrives. */
const LINK_MS = 60_000;
/** A looping video keeps asking its link for more; GraphicsRenderer asks here again when one runs out. */
const VIDEO_LINK_MS = 10 * 60_000;

const links = new Map<string, { url: string; until: number }>();

/** Signs a link, or reuses one with at least half its time left, so a full room does not sign a link each. */
async function fileLink(name: string) {
  const known = links.get(name);
  if (known && known.until > Date.now()) return known.url;
  const lasts = assetType(name)?.startsWith("video/") ? VIDEO_LINK_MS : LINK_MS;
  const url = await storedFileLink(assetPathname(name), lasts);
  if (links.size >= 500) links.delete(links.keys().next().value as string);
  links.set(name, { url, until: Date.now() + lasts / 2 });
  return url;
}

/* A picture, video or co-host voice clip from the Graphics Studio. Production accounts get any of them, for the studio's
   previews. Everyone else gets only a file that is on air, and only while their SIR. Society level opens the live.
   The name pattern keeps this to studio files, never a saved live. */
export async function GET(request: Request, context: { params: Promise<{ name: string }> }) {
  const { name } = await context.params;
  if (!assetType(name) && !isVoiceName(name)) return NextResponse.json({ error: "File not found." }, { status: 404, headers: NO_STORE });
  try {
    if (!(await requireOwner(request)).ok) {
      const state = await ensureLiveState();
      if (state.is_live) {
        const gate = await societyLiveAccess(request);
        if (!gate.allowed) return NextResponse.json(societyRequiredBody(gate), { status: 403, headers: NO_STORE });
      }
      if (!state.is_live || !await isFileOnAir(`/api/live/graphics/${name}`)) return NextResponse.json({ error: "File not found." }, { status: 404, headers: NO_STORE });
    }
    return new Response(null, { status: 302, headers: { ...NO_STORE, Location: await fileLink(name) } });
  } catch (error) {
    console.error("[graphics] file link failed:", error instanceof Error ? error.message : error);
    return NextResponse.json({ error: "This file is unavailable right now." }, { status: 503, headers: NO_STORE });
  }
}
