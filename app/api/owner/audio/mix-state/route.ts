import { NextResponse } from "next/server";
import { requireOwner, ownerResponse } from "@/lib/live/auth";
import { DEFAULT_AUDIO_LEVEL_TRACKS, type OwnerAudioTelemetry } from "@/lib/owner/audio-contracts";
import { fetchVmixSnapshot } from "@/lib/owner/vmix/client";
export const dynamic = "force-dynamic";
export async function GET(request: Request) { const auth = await requireOwner(request); if (!auth.ok) return ownerResponse(auth); const vmix = await fetchVmixSnapshot(); const telemetry: OwnerAudioTelemetry = { capturedAt: vmix.fetchedAt, tracks: vmix.connection === "reachable" ? [{ ...DEFAULT_AUDIO_LEVEL_TRACKS[0], levelDb: vmix.masterMeterF1, peakDb: vmix.masterMeterF1 }, { ...DEFAULT_AUDIO_LEVEL_TRACKS[1], levelDb: vmix.masterMeterF2, peakDb: vmix.masterMeterF2 }, ...DEFAULT_AUDIO_LEVEL_TRACKS.slice(2)] : DEFAULT_AUDIO_LEVEL_TRACKS, mediaNodeStatus: vmix.connection === "reachable" ? "online" : vmix.configured ? "degraded" : "offline", mediaNodeDetail: vmix.message }; return NextResponse.json({ ok: true, telemetry }, { headers: { "Cache-Control": "no-store" } }); }
