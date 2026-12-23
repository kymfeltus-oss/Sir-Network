import { NextResponse } from "next/server";
import { requireOwner, ownerResponse } from "@/lib/live/auth";
import { airReactorItem, clearReactorCard, draftReactorItem, queueChatMessage, queueOwnQuestion, ReactorError, readReactor, removeReactorItem, setReactorLimit } from "@/lib/live/prompt-reactor";

export const dynamic = "force-dynamic";
/** An AI answer can take up to 50 seconds before it is given up on. */
export const maxDuration = 60;

const headers = { "Cache-Control": "no-store" };

function failure(error: unknown) {
  if (error instanceof ReactorError) return NextResponse.json({ error: error.message }, { status: error.status, headers });
  console.error("Prompt Reactor failed:", error);
  return NextResponse.json({ error: "The Prompt Reactor is unavailable." }, { status: 503, headers });
}

export async function GET(request: Request) {
  const auth = await requireOwner(request);
  if (!auth.ok) return ownerResponse(auth);
  try { return NextResponse.json(await readReactor(), { headers }); } catch (error) { return failure(error); }
}

export async function POST(request: Request) {
  const auth = await requireOwner(request);
  if (!auth.ok) return ownerResponse(auth);
  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  const actor = String(auth.user.name || auth.user.handle || auth.user.email);
  try {
    let id: string | undefined;
    switch (body?.action) {
      case "queue": id = await queueChatMessage(body.messageId, actor); break;
      case "ask": id = await queueOwnQuestion(body.question, actor); break;
      case "draft": await draftReactorItem(body.id, actor); break;
      case "air": await airReactorItem(body, actor, auth.user.email); break;
      case "clear": await clearReactorCard(actor); break;
      case "remove": await removeReactorItem(body.id, actor); break;
      case "limit": await setReactorLimit(body.dollars); break;
      default: throw new ReactorError("Unknown Prompt Reactor action.");
    }
    return NextResponse.json({ ok: true, id, state: await readReactor() }, { headers });
  } catch (error) { return failure(error); }
}
