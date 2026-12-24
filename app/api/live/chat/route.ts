import { NextResponse } from "next/server";
import { currentUser } from "@/lib/auth";
import { readLiveChat, withoutBlockedAuthors, writeLiveChat } from "@/lib/live/chat";
import { societyLiveAccess, societyLockedBody, societyRequiredBody, societySendRefusal } from "@/lib/live/society-gate";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const gate = await societyLiveAccess(request);
    if (!gate.allowed) return NextResponse.json({ ...societyLockedBody(gate), messages: [] }, { headers: { "Cache-Control": "no-store" } });
    return NextResponse.json({ messages: await withoutBlockedAuthors(request, await readLiveChat()) }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ error: "Live chat is unavailable." }, { status: 503 });
  }
}

export async function POST(request: Request) {
  try {
    const user = await currentUser(request);
    const refusal = user ? await societySendRefusal(request, user.id) : null;
    if (refusal) return NextResponse.json(societyRequiredBody(refusal), { status: 403, headers: { "Cache-Control": "no-store" } });
    const result = await writeLiveChat(request, await request.json());
    return NextResponse.json(result.result, { status: result.status, headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ error: "Live chat is unavailable." }, { status: 503 });
  }
}
