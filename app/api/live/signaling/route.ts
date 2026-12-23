import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { currentUser, requestCookie } from "@/lib/auth";
import { activeCameraChannel, isVerifiedPublisherSession, readSignals, storeSignal } from "@/lib/live/broadcast";
import { VIEWER_KEY_HEADER } from "@/lib/live/direct-camera";
import { isActiveGuestMediaChannel, isVerifiedGuestPublisher } from "@/lib/live/session";
import { societyLiveAccess, societyRequiredBody } from "@/lib/live/society-gate";
import { noteLiveSignalPeer, revokeLiveSignalPeer, takeRevokedLiveSignalPeers } from "@/lib/live/signal-peers";

export const dynamic = "force-dynamic";

function safeString(value: unknown, max = 200) {
  return typeof value === "string" && value.trim().length > 0 && value.length <= max ? value.trim() : null;
}

/** A key the viewer page makes up once and sends with every request. The cookie alone is not enough: the first requests
    of a new visitor leave together, before there is one, and some browsers never keep it. */
function viewerPageKey(request: Request) {
  const key = request.headers.get(VIEWER_KEY_HEADER) ?? "";
  return /^[\w-]{32,64}$/.test(key) ? key : null;
}

function viewerIdentity(request: Request, user: Awaited<ReturnType<typeof currentUser>>) {
  const existing = requestCookie(request, "sir_live_viewer");
  const pageKey = viewerPageKey(request);
  const anonymousToken = pageKey ? `page:${pageKey}` : existing || randomUUID();
  return {
    userId: user?.id ?? null,
    key: user ? `user:${user.id}` : `anonymous:${anonymousToken}`,
    cookieValue: anonymousToken,
    setCookie: !existing && !pageKey,
  };
}

function withViewerCookie(response: NextResponse, identity: ReturnType<typeof viewerIdentity>) {
  if (identity.setCookie) response.headers.append("Set-Cookie", `sir_live_viewer=${identity.cookieValue}; Path=/; Max-Age=86400; HttpOnly; SameSite=Lax`);
  return response;
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const channel = safeString(url.searchParams.get("channel"), 160);
  const targetId = safeString(url.searchParams.get("targetId"), 160);
  const sessionId = safeString(url.searchParams.get("sessionId"), 160) ?? undefined;
  const afterRaw = Number(url.searchParams.get("after") || 0);
  if (!channel || !targetId || !Number.isFinite(afterRaw)) return NextResponse.json({ error: "channel, targetId, and after are required." }, { status: 400 });
  try {
    const user = await currentUser(request);
    const identity = viewerIdentity(request, user);
    const gate = await societyLiveAccess(request);
    if (!gate.allowed) {
      await revokeLiveSignalPeer(channel, targetId, identity.key);
      return withViewerCookie(NextResponse.json(societyRequiredBody(gate), { status: 403, headers: { "Cache-Control": "no-store" } }), identity);
    }
    const verifiedPublisherSession = sessionId && await isVerifiedPublisherSession(request, sessionId, channel) ? sessionId : undefined;
    const verifiedGuestPublisher = !verifiedPublisherSession && user && sessionId ? await isVerifiedGuestPublisher(user.id, sessionId, channel) : false;
    if (!verifiedPublisherSession && !verifiedGuestPublisher) await noteLiveSignalPeer(channel, targetId, identity.userId, identity.key);
    const response = NextResponse.json({ signals: await readSignals(channel, afterRaw, targetId, verifiedPublisherSession), revokedViewerIds: verifiedPublisherSession || verifiedGuestPublisher ? await takeRevokedLiveSignalPeers(request, channel) : [] }, { headers: { "Cache-Control": "no-store" } });
    return verifiedPublisherSession || verifiedGuestPublisher ? response : withViewerCookie(response, identity);
  } catch {
    return NextResponse.json({ error: "Camera signaling channel is unavailable." }, { status: 403, headers: { "Cache-Control": "no-store" } });
  }
}

export async function POST(request: Request) {
  const body = await request.json().catch(() => null) as { channel?: unknown; senderId?: unknown; targetId?: unknown; payload?: unknown; sessionId?: unknown } | null;
  const channel = safeString(body?.channel, 160);
  const senderId = safeString(body?.senderId, 160);
  const targetId = safeString(body?.targetId, 160);
  const sessionId = safeString(body?.sessionId, 160);
  if (!channel || !senderId || !body?.payload || typeof body.payload !== "object") return NextResponse.json({ error: "Invalid camera signal." }, { status: 400 });
  // Pages opened before diagnostics became opt-in still send one per camera event: accept them without touching the database.
  const signal = body.payload as { type?: unknown; debug?: unknown };
  if (signal.type === "diag" && signal.debug !== true) return NextResponse.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
  try {
    const user = await currentUser(request);
    const identity = viewerIdentity(request, user);
    const gate = await societyLiveAccess(request);
    if (!gate.allowed) {
      await revokeLiveSignalPeer(channel, senderId, identity.key);
      return withViewerCookie(NextResponse.json(societyRequiredBody(gate), { status: 403, headers: { "Cache-Control": "no-store" } }), identity);
    }
    const currentChannel = await activeCameraChannel();
    const publisher = sessionId ? await isVerifiedPublisherSession(request, sessionId, channel) : false;
    const guestChannel = currentChannel !== channel && await isActiveGuestMediaChannel(channel);
    if (currentChannel !== channel && !publisher && !guestChannel) return NextResponse.json({ error: "Camera signaling channel is unavailable." }, { status: 403, headers: { "Cache-Control": "no-store" } });
    if (!publisher) await noteLiveSignalPeer(channel, senderId, identity.userId, identity.key);
    await storeSignal(randomUUID(), channel, senderId, targetId, body.payload);
    return withViewerCookie(NextResponse.json({ ok: true }, { headers: { "Cache-Control": "no-store" } }), identity);
  } catch {
    return NextResponse.json({ error: "Camera signaling is unavailable." }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
