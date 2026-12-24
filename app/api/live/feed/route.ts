import { NextResponse } from "next/server";
import { requireOwner } from "@/lib/live/auth";
import { eventsForViewers, getActiveLiveSession, readLiveEvents } from "@/lib/live/session";
import { readLiveFeed } from "@/lib/monetization/feed";
import { societyLiveAccess, societyLockedBody } from "@/lib/live/society-gate";
import { ensureLiveState } from "@/lib/live/state";
import { withoutBlockedAuthors } from "@/lib/live/chat";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/* GET /api/live/feed[?after=<eventsCursor>]
   The snapshot (chat, gifts, reactions, supporters, viewers) is always returned. Session events from
   live_session_events (guest requests and admissions, chat settings, ...) are cursor-based: a client passes the
   `eventsCursor` of its previous response as `after` and gets only newer events. Without `after` no event history is
   sent and the cursor starts at the server's current time. */
export async function GET(request: Request) {
  const afterParam = new URL(request.url).searchParams.get("after");
  const after = afterParam === null ? null : Number(afterParam);
  if (after !== null && (!Number.isFinite(after) || after < 0)) return NextResponse.json({ error: "after must be a non-negative number." }, { status: 400 });
  try {
    const liveState = await ensureLiveState();
    const gate = await societyLiveAccess(request);
    // The session closes a moment after the picture goes off air, and stays members-only until it has.
    if (!gate.allowed && (liveState.is_live || await getActiveLiveSession())) {
      const serverTime = Date.now();
      return NextResponse.json({
        ...societyLockedBody(gate),
        live: true,
        isLive: true,
        active: true,
        status: "LIVE",
        serverTime,
        fetchedAt: serverTime,
      }, { headers: { "Cache-Control": "no-store" } });
    }
    const feed = await readLiveFeed();
    const shown = await withoutBlockedAuthors(request, feed.pinned ? [...feed.chat, feed.pinned] : feed.chat);
    const pinned = feed.pinned && shown.includes(feed.pinned) ? feed.pinned : null;
    const chat = shown.filter((message) => message !== feed.pinned);
    const events = after !== null && feed.sessionId ? await readLiveEvents(feed.sessionId, after) : [];
    // Only the host's page gets the details of events. Checked only when there is an event.
    const detailed = events.length > 0 && (await requireOwner(request)).ok;
    const lastEvent = events.at(-1);
    const eventsCursor = lastEvent ? Date.parse(lastEvent.createdAt) : after ?? feed.serverTime;
    return NextResponse.json({
      ...feed,
      isLive: feed.live,
      chat,
      pinned,
      messages: chat,
      giftEvents: feed.gifts,
      recentGifts: feed.gifts,
      fetchedAt: feed.serverTime,
      viewerCountApproximate: false,
      events: detailed ? events : eventsForViewers(events),
      eventsCursor,
    }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("[api/live/feed] live feed read failed:", error);
    return NextResponse.json({ error: "Live feed is unavailable." }, { status: 503 });
  }
}
