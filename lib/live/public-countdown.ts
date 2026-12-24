import { loadProductionConfig } from "@/lib/live/production";
import { endLapsedBrowserCameraBroadcast } from "@/lib/live/session";
import { ensureLiveState } from "@/lib/live/state";

export type PublicCountdown = {
  /** The server's clock, in epoch milliseconds, so a computer with the wrong time still counts down correctly. */
  now: number;
  isLive: boolean;
  /** null: no schedule is published, or it is over. */
  show: { title: string; presenter: string; startsAt: string; endsAt: string } | null;
};

const iso = (value: string) => { const time = Date.parse(value); return Number.isFinite(time) ? new Date(time).toISOString() : null; };

/** What /countdown and /countdown/obs show. OBS has no account, so this is public: title, presenter and times only. */
export async function readPublicCountdown(): Promise<PublicCountdown> {
  await endLapsedBrowserCameraBroadcast();
  const state = await ensureLiveState();
  const { countdown } = await loadProductionConfig(state, { expire: false, includeGraphics: false });
  const now = Date.now();
  const startsAt = countdown?.is_active ? iso(countdown.start_time) : null;
  const endsAt = countdown ? iso(countdown.end_time) : null;
  return {
    now,
    isLive: Boolean(state.is_live),
    show: countdown && startsAt && endsAt && Date.parse(endsAt) > now ? { title: countdown.headline, presenter: countdown.subtitle, startsAt, endsAt } : null,
  };
}
