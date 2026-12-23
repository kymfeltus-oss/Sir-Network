/* The Live Gift Goal and like counter: shapes, formatting and milestone maths shared by the viewer room, the cockpit
   and the server. Client-safe; the database side is lib/live/goal-store.ts. */

export type LiveGame = {
  goalTitle: string | null;
  goalTargetCents: number;
  goalCurrentCents: number;
  topGifterName: string | null;
  topGifterCents: number;
  latestGifterName: string | null;
  latestGiftCents: number;
  likeCount: number;
};

export const EMPTY_LIVE_GAME: LiveGame = { goalTitle: null, goalTargetCents: 0, goalCurrentCents: 0, topGifterName: null, topGifterCents: 0, latestGifterName: null, latestGiftCents: 0, likeCount: 0 };

/* Gifts are paid in coins. A coin counts as one cent toward the goal, the price of the starter bundle (100 for $0.99);
   bonus coins count in full, so the bar shows the gifts' value rather than cash received. */
export const CENTS_PER_COIN = 1;

export const GOAL_MILESTONES = [25, 50, 100] as const;
export type GoalMilestone = (typeof GOAL_MILESTONES)[number];
export const GOAL_TITLE_MAX = 60;
export const GOAL_TARGET_MIN_CENTS = 100;
export const GOAL_TARGET_MAX_CENTS = 100_000_000;
export const LIKE_MILESTONE_STEP = 500;
/** The most likes one batch may add; a batch covers LIKE_FLUSH_MS of tapping. */
export const MAX_LIKES_PER_BATCH = 60;
export const LIKE_FLUSH_MS = 3_000;

function count(value: unknown) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(0, Math.floor(number)) : 0;
}

function name(value: unknown) {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

/** Reads a `game` object from an API response; anything missing is empty. */
export function normalizeLiveGame(value: unknown): LiveGame {
  const row = value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
  return {
    goalTitle: name(row.goalTitle),
    goalTargetCents: count(row.goalTargetCents),
    goalCurrentCents: count(row.goalCurrentCents),
    topGifterName: name(row.topGifterName),
    topGifterCents: count(row.topGifterCents),
    latestGifterName: name(row.latestGifterName),
    latestGiftCents: count(row.latestGiftCents),
    likeCount: count(row.likeCount),
  };
}

export function hasGoal(game: LiveGame) {
  return Boolean(game.goalTitle) && game.goalTargetCents > 0;
}

/** Whole percent, rounded down so 100% never shows early. It can pass 100. */
export function goalPercent(currentCents: number, targetCents: number) {
  return targetCents > 0 ? Math.floor(currentCents * 100 / targetCents) : 0;
}

/** $150, or $12.50 when there are cents. */
export function formatDollars(cents: number) {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: cents % 100 ? 2 : 0 }).format(cents / 100);
}

/** 999, 1.4K, 12K, 2.1M; rounded down, so a milestone never shows before it is reached. */
export function formatCount(value: number) {
  const short = (scaled: number, unit: string) => `${scaled < 10 ? Math.floor(scaled * 10) / 10 : Math.floor(scaled)}${unit}`;
  if (value >= 1_000_000) return short(value / 1_000_000, 'M');
  if (value >= 1_000) return short(value / 1_000, 'K');
  return String(value);
}

export function nextLikeMilestone(likes: number) {
  return (Math.floor(likes / LIKE_MILESTONE_STEP) + 1) * LIKE_MILESTONE_STEP;
}

/** "$1,250.50" -> 125050; null when it is not a dollar amount. */
export function parseDollars(value: string) {
  const clean = value.trim().replace(/^\$/, '').replace(/,/g, '');
  return /^\d{1,9}(\.\d{1,2})?$/.test(clean) ? Math.round(Number(clean) * 100) : null;
}

type GoalGift = { id: number; sender: string; coinsTotal: number };

/**
 * The highest milestone the goal passed between two reads, and whose gift did it. Null when nothing was passed or the
 * goal itself changed (a new title or target, or a reset), since no gift caused that.
 */
export function milestonePassed(previous: LiveGame, next: LiveGame, gifts: GoalGift[]): { percent: GoalMilestone; sender: string | null } | null {
  if (!hasGoal(next) || previous.goalTitle !== next.goalTitle || previous.goalTargetCents !== next.goalTargetCents || next.goalCurrentCents <= previous.goalCurrentCents) return null;
  const reached = (cents: number, percent: number) => cents * 100 >= next.goalTargetCents * percent;
  const percent = [...GOAL_MILESTONES].reverse().find(mark => reached(next.goalCurrentCents, mark) && !reached(previous.goalCurrentCents, mark));
  if (!percent) return null;
  // Walk back from the newest gift to the one that carried the total over the mark.
  let running = next.goalCurrentCents;
  for (const gift of [...gifts].sort((left, right) => right.id - left.id)) {
    const before = running - gift.coinsTotal * CENTS_PER_COIN;
    if (!reached(before, percent)) return { percent, sender: gift.sender };
    running = before;
  }
  return { percent, sender: next.latestGifterName };
}
