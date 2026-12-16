import { NextResponse } from "next/server";
import { readLiveFeed } from "@/lib/monetization/feed";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const feed = await readLiveFeed();
    return NextResponse.json({
      ...feed,
      isLive: feed.live,
      messages: feed.chat,
      giftEvents: feed.gifts,
      recentGifts: feed.gifts,
      fetchedAt: feed.serverTime,
      viewerCountApproximate: false,
      events: [],
    }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ error: "Live feed is unavailable." }, { status: 503 });
  }
}

