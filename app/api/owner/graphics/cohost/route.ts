import { NextResponse } from "next/server";
import { ownerResponse, requireOwner } from "@/lib/live/auth";
import { airLine, answerMessage, cohostFailure, CohostError, generateLine, readCohostStudio, removeLine, saveSettings, writeOwnLine } from "@/lib/live/cohost";

export const dynamic = "force-dynamic";
/** The AI writer can take up to 50 seconds before it is given up on. */
export const maxDuration = 60;

const headers = { "Cache-Control": "no-store" };

function failure(error: unknown) {
  const known = cohostFailure(error);
  if (known) return NextResponse.json({ error: known.message }, { status: known.status, headers });
  console.error("Co-host failed:", error);
  return NextResponse.json({ error: "The co-host tools are unavailable." }, { status: 503, headers });
}

export async function GET(request: Request) {
  const auth = await requireOwner(request);
  if (!auth.ok) return ownerResponse(auth);
  try { return NextResponse.json(await readCohostStudio(), { headers }); } catch (error) { return failure(error); }
}

export async function POST(request: Request) {
  const auth = await requireOwner(request);
  if (!auth.ok) return ownerResponse(auth);
  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  try {
    switch (body?.action) {
      case "settings": await saveSettings(body); break;
      case "generate": await generateLine(body); break;
      case "answer": await answerMessage(body.messageId); break;
      case "write": await writeOwnLine(body.text); break;
      case "air": await airLine(body, auth.user.email); break;
      case "remove": await removeLine(body.id); break;
      default: throw new CohostError("Unknown co-host action.");
    }
    return NextResponse.json(await readCohostStudio(), { headers });
  } catch (error) { return failure(error); }
}
