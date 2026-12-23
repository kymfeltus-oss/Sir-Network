import { NextResponse } from "next/server";
import { storedFileLink } from "@/lib/live/recordings";
import { assetPathname, assetType, isVoiceName } from "@/lib/owner/graphics-assets";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/* A picture, video or co-host voice clip from the Graphics Studio. Open to everyone, like the live screen that shows it; the name pattern
   keeps this to studio files, never a saved live. The signed link lasts 12 hours, so sharing the answer for one hour
   always leaves a viewer plenty of time, and a full room does not sign a link each. */
export async function GET(_request: Request, context: { params: Promise<{ name: string }> }) {
  const { name } = await context.params;
  if (!assetType(name) && !isVoiceName(name)) return NextResponse.json({ error: "File not found." }, { status: 404 });
  try {
    return new Response(null, { status: 302, headers: { "Cache-Control": "public, max-age=3600, s-maxage=3600", Location: await storedFileLink(assetPathname(name)) } });
  } catch (error) {
    console.error("[graphics] file link failed:", error instanceof Error ? error.message : error);
    return NextResponse.json({ error: "This file is unavailable right now." }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
