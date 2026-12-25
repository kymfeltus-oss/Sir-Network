import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { currentUser, requestCookie } from "@/lib/auth";
import { activeCameraChannel, isVerifiedPublisherSession, readSignals, storeSignal } from "@/lib/live/broadcast";
import { VIEWER_KEY_HEADER } from "@/lib/live/direct-camera";
import { isActiveGuestMediaChannel, isVerifiedGuestPublisher } from "@/lib/live/session";
import { checkSignal, isReservedSignalId } from "@/lib/live/signal-rules";
import { societyLiveAccess, societyRequiredBody } from "@/lib/live/society-gate";
import { claimLiveSignalPeer, revokeLiveSignalPeer, takeRevokedLiveSignalPeers } from "@/lib/live/signal-peers";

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
    // The page's own key first: it stays the same when the visitor signs in or out in another tab.
    keys: pageKey ? [`anonymous:${anonymousToken}`, ...(user ? [`user:${user.id}`] : [])] : [user ? `user:${user.id}` : `anonymous:${anonymousToken}`],
    cookieValue: anonymousToken,
    setCookie: !existing && !pageKey,
  };
}

function withViewerCookie(response: NextResponse, identity: ReturnType<typeof viewerIdentity>) {
  if (identity.setCookie) response.headers.append("Set-Cookie", `sir_live_viewer=${identity.cookieValue}; Path=/; Max-Age=86400; HttpOnly; SameSite=Lax`);
  return response;
}

const NO_STORE = { "Cache-Control": "no-store" };

function refuse(error: string, status: number) {
  return NextResponse.json({ error }, { status, headers: NO_STORE });
}

/** The camera this request may speak for on `channel`: the host's own current camera session, or the admitted guest's own
    channel. A session id alone proves nothing, so both also need the signed-in account it belongs to. */
async function publisherOf(request: Request, user: Awaited<ReturnType<typeof currentUser>>, channel: string, sessionId: string | null | undefined) {
  if (!user || !sessionId) return null;
  if (await isVerifiedPublisherSession(request, sessionId, channel)) return "host" as const;
  return await isVerifiedGuestPublisher(user.id, sessionId, channel) ? "guest" as const : null;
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
      await revokeLiveSignalPeer(channel, targetId, identity.keys);
      return withViewerCookie(NextResponse.json(societyRequiredBody(gate), { status: 403, headers: NO_STORE }), identity);
    }
    const publisher = await publisherOf(request, user, channel, sessionId);
    if (publisher) {
      const signals = await readSignals(channel, afterRaw, targetId, "publisher", publisher === "host" ? sessionId : undefined);
      return NextResponse.json({ signals, revokedViewerIds: await takeRevokedLiveSignalPeers(request, channel) }, { headers: NO_STORE });
    }
    if (isReservedSignalId(targetId, "viewer") || !(await claimLiveSignalPeer(channel, targetId, identity.userId, identity.keys))) return refuse("This viewer id is not yours.", 403);
    return withViewerCookie(NextResponse.json({ signals: await readSignals(channel, afterRaw, targetId, "viewer"), revokedViewerIds: [] }, { headers: NO_STORE }), identity);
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
  const signal = body.payload as Record<string, unknown>;
  if (signal.type === "diag" && signal.debug !== true) return NextResponse.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
  try {
    const user = await currentUser(request);
    const identity = viewerIdentity(request, user);
    const gate = await societyLiveAccess(request);
    if (!gate.allowed) {
      await revokeLiveSignalPeer(channel, senderId, identity.keys);
      return withViewerCookie(NextResponse.json(societyRequiredBody(gate), { status: 403, headers: NO_STORE }), identity);
    }
    const publisher = await publisherOf(request, user, channel, sessionId);
    if (!publisher && (await activeCameraChannel()) !== channel && !(await isActiveGuestMediaChannel(channel))) return refuse("Camera signaling channel is unavailable.", 403);
    const checked = checkSignal(publisher ? "publisher" : "viewer", senderId, targetId, signal);
    if (!checked.ok) return refuse(checked.error, checked.status);
    // Diagnostics sent before the page has picked its viewer id all share one name.
    const unnamed = signal.type === "diag" && senderId === "viewer-pending";
    if (!publisher && !unnamed && (isReservedSignalId(senderId, "viewer") || !(await claimLiveSignalPeer(channel, senderId, identity.userId, identity.keys)))) return refuse("This viewer id is not yours.", 403);
    await storeSignal(randomUUID(), channel, senderId, checked.targetId, checked.payload);
    const response = NextResponse.json({ ok: true }, { headers: NO_STORE });
    return publisher ? response : withViewerCookie(response, identity);
  } catch {
    return NextResponse.json({ error: "Camera signaling is unavailable." }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
