import { NextResponse } from "next/server";
import { requireOwner, ownerResponse } from "@/lib/live/auth";
import { buildPreflight, type GoLiveMode } from "@/lib/live/broadcast";
import { buildIntegratedOwnerSnapshot } from "@/lib/owner/broadcast-snapshot";

export const dynamic = "force-dynamic";

function parseMode(value: unknown): GoLiveMode {
  return value === "rtmp_encoder" || value === "browser_camera" ? value : "external_hls";
}

export async function POST(request: Request) {
  const auth = await requireOwner(request);
  if (!auth.ok) return ownerResponse(auth);
  const body = await request.json().catch(() => ({})) as { mode?: unknown };
  try {
    const mode = parseMode(body.mode);
    const checks = await buildPreflight(mode);
    const failures = checks.filter((check) => check.status === "fail");
    const blocked = failures.length > 0;
    return NextResponse.json({
      blocked,
      message: blocked ? failures.map((check) => check.detail).join(" ") : "Preflight passed.",
      snapshot: await buildIntegratedOwnerSnapshot(mode),
    }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ error: "Preflight is unavailable." }, { status: 503 });
  }
}
