import { ensureLiveState, updateLiveState } from "@/lib/live/state";
import { loadProductionConfig, saveCountdown } from "@/lib/live/production";

export type LowerThirdTheme = "NEON_PURPLE_SLIDE" | "MINIMAL_GLASS_FADE" | "CYAN_GLOW";
export type LowerThirdAsset = { id: string; primaryText: string; secondaryText: string; theme: LowerThirdTheme };
export type ProgramSegment = { id: string; title: string; description: string; durationMinutes: number };
export type AccessTier = "PAYWALL" | "FREE_REGISTRATION" | "PUBLIC";
export type ShowSetupState = {
  showTitle: string; presenterName: string; hostNames: string[]; eventLocation: string; livestreamAvailability: string; targetDateTime: string; gateControl: "LOCKED" | "EARLY_ACCESS"; primaryIngestEndpoint: string; streamKey: string; fallbackAssetPath: string; lowerThirds: LowerThirdAsset[]; programFlow: ProgramSegment[]; monetizationEnabled: boolean; gateType: AccessTier; accessTiers: AccessTier[]; ticketPricingGA: number; ticketPricingVIP: number; chatEnabled: boolean; chatSlowMode: boolean; dvrBufferEnabled: boolean; verboseTelemetry: boolean; restreamDestinations: { twitch: boolean; youtube: boolean; facebook: boolean }; updatedAt: string | null; updatedBy: string | null;
};

const SETUP_KEY = "show_setup";
function asRecord(value: unknown): Record<string, unknown> { return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {}; }
function text(value: unknown): string { return typeof value === "string" ? value.trim().replace(/<[^>]*>/g, "").slice(0, 240) : ""; }
function bool(value: unknown) { return value === true; }
function setupFromState(state: Awaited<ReturnType<typeof ensureLiveState>>, countdown: Record<string, unknown> | null): ShowSetupState {
  const stored = asRecord(asRecord(state.audio_master_presets)[SETUP_KEY]);
  const destinations = asRecord(stored.restreamDestinations);
  return {
    showTitle: state.concert_title || "", presenterName: state.headliner_name || "", hostNames: Array.isArray(stored.hostNames) ? stored.hostNames.filter((item): item is string => typeof item === "string").slice(0, 8) : [], eventLocation: text(stored.eventLocation), livestreamAvailability: text(stored.livestreamAvailability), targetDateTime: text(countdown?.start_time), gateControl: stored.gateControl === "LOCKED" ? "LOCKED" : "EARLY_ACCESS", primaryIngestEndpoint: state.primary_rtmp_ingest_url || "", streamKey: "", fallbackAssetPath: text(stored.fallbackAssetPath), lowerThirds: Array.isArray(stored.lowerThirds) ? stored.lowerThirds as LowerThirdAsset[] : [], programFlow: Array.isArray(stored.programFlow) ? stored.programFlow as ProgramSegment[] : [], monetizationEnabled: bool(stored.monetizationEnabled), gateType: stored.gateType === "PAYWALL" || stored.gateType === "FREE_REGISTRATION" ? stored.gateType : "PUBLIC", accessTiers: Array.isArray(stored.accessTiers) ? stored.accessTiers.filter((item): item is AccessTier => item === "PAYWALL" || item === "FREE_REGISTRATION" || item === "PUBLIC") : [], ticketPricingGA: typeof stored.ticketPricingGA === "number" ? stored.ticketPricingGA : 0, ticketPricingVIP: typeof stored.ticketPricingVIP === "number" ? stored.ticketPricingVIP : 0, chatEnabled: stored.chatEnabled !== false, chatSlowMode: bool(stored.chatSlowMode), dvrBufferEnabled: bool(stored.dvrBufferEnabled), verboseTelemetry: bool(stored.verboseTelemetry), restreamDestinations: { twitch: destinations.twitch === true, youtube: destinations.youtube === true, facebook: destinations.facebook === true }, updatedAt: state.updated_at || null, updatedBy: state.updated_by || null,
  };
}

export async function loadShowSetupState(): Promise<ShowSetupState> {
  const [state, production] = await Promise.all([ensureLiveState(), loadProductionConfig()]);
  return setupFromState(state, production.countdown);
}

export async function saveShowSetupState(input: Record<string, unknown>, updatedBy: string): Promise<ShowSetupState> {
  const current = await loadShowSetupState();
  const showTitle = text(input.showTitle) || current.showTitle;
  const presenterName = text(input.presenterName) || current.presenterName;
  const targetDateTime = text(input.targetDateTime) || current.targetDateTime;
  if (!showTitle || !presenterName || !targetDateTime || !Number.isFinite(new Date(targetDateTime).getTime())) throw new Error("Show title, presenter, and a valid schedule are required.");
  const existing = await ensureLiveState();
  const existingPresets = asRecord(existing.audio_master_presets);
  const destinations = asRecord(input.restreamDestinations);
  await saveCountdown({ headline: showTitle, eyebrow: current.showTitle ? "LIVE EVENT" : "LIVE", subtitle: presenterName, start_time: targetDateTime, end_time: new Date(new Date(targetDateTime).getTime() + 4 * 60 * 60 * 1_000).toISOString(), schedule_timezone: "America/Chicago", status_label: "WAITING FOR LIVE SIGNAL", cta_label_waiting: "WAITING FOR LIVE", cta_label_live: "ENTER LIVE", helper_text: "Schedule persisted in SIR.", is_active: true }, updatedBy);
  await updateLiveState({ concert_title: showTitle, headliner_name: presenterName, current_state: "scheduled", audio_master_presets: { ...existingPresets, [SETUP_KEY]: { hostNames: Array.isArray(input.hostNames) ? input.hostNames.filter((item): item is string => typeof item === "string").slice(0, 8) : current.hostNames, eventLocation: text(input.eventLocation) || current.eventLocation, livestreamAvailability: text(input.livestreamAvailability) || current.livestreamAvailability, gateControl: input.gateControl === "LOCKED" ? "LOCKED" : current.gateControl, restreamDestinations: { twitch: destinations.twitch === true, youtube: destinations.youtube === true, facebook: destinations.facebook === true }, updatedBy } }, updated_by: updatedBy });
  return loadShowSetupState();
}
