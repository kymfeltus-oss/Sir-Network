export const EVENT_LOBBY = { targetIso: "" } as const;
export function getNextDefaultEventStartIso(): string { return ""; }
export type CountdownParts = { days: number; hours: number; minutes: number; seconds: number; isComplete: boolean };
export function computeCountdown(targetIso: string, nowMs = Date.now()): CountdownParts {
  const diffMs = new Date(targetIso).getTime() - nowMs;
  if (!Number.isFinite(diffMs) || diffMs <= 0) return { days: 0, hours: 0, minutes: 0, seconds: 0, isComplete: true };
  const totalSeconds = Math.floor(diffMs / 1_000);
  return { days: Math.floor(totalSeconds / 86_400), hours: Math.floor((totalSeconds % 86_400) / 3_600), minutes: Math.floor((totalSeconds % 3_600) / 60), seconds: totalSeconds % 60, isComplete: false };
}
