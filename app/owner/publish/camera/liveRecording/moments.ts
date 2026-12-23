/* Finds the busiest stretch of a live from its chat, gifts and reactions, so a teaser can open just before it. */

const BUCKET_MS = 5_000;
const WINDOW_BUCKETS = 4;
/** People greet each other in the first two minutes; that rush is not a highlight. */
const OPENING_MS = 120_000;
/** Less than this is a stray message or two. */
const QUIET = 3;
/** People react to something that has already happened. */
const LEAD_IN_MS = 20_000;

export const TEASER_MS = 60_000;
export const WEIGHTS = { gift: 4, chat: 1, reaction: 0.25 } as const;

/** One sign of interest from the audience. `at` is the server's clock, used only to space out items that arrive together. */
export type Activity = { id: string; weight: number; at: number };

export class Moments {
  private readonly buckets = new Map<number, number>();

  /** `atMs` is the place in the recording. */
  add(atMs: number, weight: number) {
    if (atMs < OPENING_MS) return;
    const bucket = Math.floor(atMs / BUCKET_MS);
    this.buckets.set(bucket, (this.buckets.get(bucket) ?? 0) + weight);
  }

  /** Where the busiest 20 seconds begin, or null when it was quiet throughout. */
  peak(): number | null {
    let best: number | null = null;
    let most = 0;
    for (const bucket of this.buckets.keys()) {
      let score = 0;
      for (let i = 0; i < WINDOW_BUCKETS; i++) score += this.buckets.get(bucket + i) ?? 0;
      if (score >= QUIET && score > most) { most = score; best = bucket * BUCKET_MS; }
    }
    return best;
  }
}

/** The latest a teaser can start and still be full length. */
export const lastStart = (durationMs: number) => Math.max(0, Math.floor((durationMs - TEASER_MS) / 1000) * 1000);

/** Just before the peak; without one, past the opening, or the beginning of a short live. */
export function suggestedStart({ durationMs, peakMs }: { durationMs: number; peakMs?: number | null }) {
  const wanted = peakMs != null ? peakMs - LEAD_IN_MS : durationMs > OPENING_MS ? OPENING_MS : 0;
  return Math.min(lastStart(durationMs), Math.max(0, wanted));
}
