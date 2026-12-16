import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { activeCameraChannel, isCurrentPublisherSession, readSignals, storeSignal } from "@/lib/live/broadcast";
import { isActiveGuestMediaChannel } from "@/lib/live/session";

export const dynamic = "force-dynamic";

function safeString(value: unknown, max = 200) {
  return typeof value === "string" && value.trim().length > 0 && value.length <= max ? value.trim() : null;
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const channel = safeString(url.searchParams.get("channel"), 160);
  const targetId = safeString(url.searchParams.get("targetId"), 160);
  const sessionId = safeString(url.searchParams.get("sessionId"), 160) ?? undefined;
  const afterRaw = Number(url.searchParams.get("after") || 0);
  if (!channel || !targetId || !Number.isFinite(afterRaw)) return NextResponse.json({ error: "channel, targetId, and after are required." }, { status: 400 });
  try {
    return NextResponse.json({ signals: await readSignals(channel, afterRaw, targetId, sessionId) }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ error: "Camera signaling channel is unavailable." }, { status: 403 });
  }
}

export async function POST(request: Request) {
  const body = await request.json().catch(() => null) as { channel?: unknown; senderId?: unknown; targetId?: unknown; payload?: unknown; sessionId?: unknown } | null;
  const channel = safeString(body?.channel, 160);
  const senderId = safeString(body?.senderId, 160);
  const targetId = safeString(body?.targetId, 160);
  const sessionId = safeString(body?.sessionId, 160);
  if (!channel || !senderId || !body?.payload || typeof body.payload !== "object") return NextResponse.json({ error: "Invalid camera signal." }, { status: 400 });
  try {
    const currentChannel = await activeCameraChannel();
    const publisher = sessionId ? await isCurrentPublisherSession(sessionId, channel) : false;
    const guestChannel = currentChannel !== channel && await isActiveGuestMediaChannel(channel);
    if (currentChannel !== channel && !publisher && !guestChannel) return NextResponse.json({ error: "Camera signaling channel is unavailable." }, { status: 403 });
    await storeSignal(randomUUID(), channel, senderId, targetId, body.payload);
    return NextResponse.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ error: "Camera signaling is unavailable." }, { status: 503 });
  }
}
