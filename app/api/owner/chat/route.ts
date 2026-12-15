import { NextResponse } from "next/server";
import { requireOwner, ownerResponse } from "@/lib/live/auth";
import { moderateLiveChat, readOwnerChat } from "@/lib/live/chat";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const auth = await requireOwner(request);
  if (!auth.ok) return ownerResponse(auth);
  try { return NextResponse.json({ messages: await readOwnerChat() }, { headers: { "Cache-Control": "no-store" } }); } catch { return NextResponse.json({ error: "Moderation state is unavailable." }, { status: 503 }); }
}

export async function PATCH(request: Request) {
  const auth = await requireOwner(request);
  if (!auth.ok) return ownerResponse(auth);
  const body = await request.json().catch(() => ({})) as { id?: unknown; hidden?: unknown };
  const id = Number(body.id);
  if (!Number.isSafeInteger(id) || typeof body.hidden !== "boolean") return NextResponse.json({ error: "id and boolean hidden are required." }, { status: 400 });
  try { await moderateLiveChat(id, body.hidden); return NextResponse.json({ ok: true }, { headers: { "Cache-Control": "no-store" } }); } catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "Moderation failed." }, { status: 400 }); }
}
