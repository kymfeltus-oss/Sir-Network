import { dbGet } from "@/lib/db";
import { loadProductionConfig } from "@/lib/live/production";
import { endLapsedBrowserCameraBroadcast } from "@/lib/live/session";
import { ensureLiveState } from "@/lib/live/state";

export type PublicCountdown = {
  /** The server's clock, in epoch milliseconds, so a computer with the wrong time still counts down correctly. */
  now: number;
  isLive: boolean;
  /** The scheduled show went on air and has finished, whatever its scheduled end time. */
  ended: boolean;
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
  const isLive = Boolean(state.is_live);
  // A broadcast that ended after the start time was this show. One that ended earlier, such as a test, was not, and
  // moving the start time later puts the countdown back up.
  const started = startsAt !== null && Date.parse(startsAt) <= now;
  const ended = !isLive && started && Boolean(await dbGet("SELECT id FROM live_sessions WHERE status=? AND ended_at>=? LIMIT 1", ["ended", Date.parse(startsAt)]));
  return {
    now,
    isLive,
    ended,
    show: !ended && countdown && startsAt && endsAt && Date.parse(endsAt) > now ? { title: countdown.headline, presenter: countdown.subtitle, startsAt, endsAt } : null,
  };
}
