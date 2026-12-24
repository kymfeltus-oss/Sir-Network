import { NextResponse } from "next/server";
import { requireOwner, ownerResponse } from "@/lib/live/auth";
import { blockLiveChatAuthor, moderateLiveChat, pinLiveChat, readOwnerChat } from "@/lib/live/chat";
import { getActiveLiveSession, getChatSettings, updateChatSettings } from "@/lib/live/session";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const auth = await requireOwner(request);
  if (!auth.ok) return ownerResponse(auth);
  try {
    const session = await getActiveLiveSession();
    // Only here do the settings include the blocked words: /api/live/session is public and always leaves them out.
    const [messages, settings] = await Promise.all([readOwnerChat(), session ? getChatSettings(session.id) : null]);
    return NextResponse.json({ messages, settings }, { headers: { "Cache-Control": "no-store" } });
  } catch { return NextResponse.json({ error: "Moderation state is unavailable." }, { status: 503 }); }
}

export async function PATCH(request: Request) {
  const auth = await requireOwner(request);
  if (!auth.ok) return ownerResponse(auth);
  const body = await request.json().catch(() => ({})) as { id?: unknown; hidden?: unknown; action?: unknown; enabled?: unknown; readOnly?: unknown; slowModeSeconds?: unknown; blockedKeywords?: unknown; blocked?: unknown; pinned?: unknown };
  if (body.action === "settings") {
    const blockedKeywords = Array.isArray(body.blockedKeywords) ? body.blockedKeywords.filter((item): item is string => typeof item === "string") : undefined;
    try {
      return NextResponse.json({ settings: await updateChatSettings(auth.user.email, { enabled: typeof body.enabled === "boolean" ? body.enabled : undefined, readOnly: typeof body.readOnly === "boolean" ? body.readOnly : undefined, slowModeSeconds: typeof body.slowModeSeconds === "number" ? body.slowModeSeconds : undefined, blockedKeywords }) }, { headers: { "Cache-Control": "no-store" } });
    } catch (error) {
      return NextResponse.json({ error: error instanceof Error ? error.message : "Chat settings update failed." }, { status: 400 });
    }
  }
  const id = Number(body.id);
  if (body.action === "block" || body.action === "pin") {
    const value = body.action === "block" ? body.blocked : body.pinned;
    if (!Number.isSafeInteger(id) || typeof value !== "boolean") return NextResponse.json({ error: `id and boolean ${body.action === "block" ? "blocked" : "pinned"} are required.` }, { status: 400 });
    try {
      if (body.action === "block") await blockLiveChatAuthor(auth.user.email, id, value);
      else await pinLiveChat(auth.user.email, id, value);
      return NextResponse.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
    } catch (error) {
      return NextResponse.json({ error: error instanceof Error ? error.message : "Moderation failed." }, { status: 400 });
    }
  }
  if (!Number.isSafeInteger(id) || typeof body.hidden !== "boolean") return NextResponse.json({ error: "id and boolean hidden are required." }, { status: 400 });
  try { await moderateLiveChat(auth.user.email, id, body.hidden); return NextResponse.json({ ok: true }, { headers: { "Cache-Control": "no-store" } }); } catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "Moderation failed." }, { status: 400 }); }
}
