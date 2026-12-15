"use client";
import { useEventCountdown } from "@/lib/experience/useEventCountdown";
import { useEventPhase } from "@/lib/live/useEventPhase";
import { useCountdownConfig } from "@/lib/useCountdownConfig";
import { shouldShowCountdownTimer } from "@/lib/experience/countdown-display";
import type { CountdownParts } from "@/lib/live/event-lobby";
import type { EventCountdownConfig } from "@/lib/live/countdown-config";
export function useLobbyCountdown(options: { initialConfig?: EventCountdownConfig; initialCountdown?: CountdownParts } = {}) { const { config, isLoading } = useCountdownConfig({ initialConfig: options.initialConfig }); const countdown = useEventCountdown(config.start_time, options.initialCountdown); const eventPhase = useEventPhase(config.start_time, config.end_time); return { config, countdown, eventPhase, isLoading, showTimer: shouldShowCountdownTimer(config, isLoading) }; }
