import { NextResponse } from "next/server";
import { readLiveChat, withoutBlockedAuthors, writeLiveChat } from "@/lib/live/chat";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    return NextResponse.json({ messages: await withoutBlockedAuthors(request, await readLiveChat()) }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ error: "Live chat is unavailable." }, { status: 503 });
  }
}

export async function POST(request: Request) {
  try {
    const result = await writeLiveChat(request, await request.json());
    return NextResponse.json(result.result, { status: result.status, headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ error: "Live chat is unavailable." }, { status: 503 });
  }
}
