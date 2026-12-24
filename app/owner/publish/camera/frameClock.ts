/* Keeps the camera page's picture work (virtual background, recording, other platforms) from holding up the live itself.
   Viewers are connected by small messages on the same thread. A clock that ticked 30 times a second whatever the
   pictures cost let ticks pile up on a slow device, and every message then waited behind all of them, longer each second.
   Here the next picture is asked for only when the last one is done, after a rest that leaves room for everything else. */

/** Shortest rest after a picture. */
const MIN_REST_MS = 4;

/** Rest after a picture that took `workMs`, as a share of it: 0.65 means pictures take at most about 60% of the thread. */
export function restAfter(workMs: number, frameMs: number, restShare: number): number {
  return Math.max(MIN_REST_MS, frameMs - workMs, workMs * restShare);
}

const WARM_UP_FRAMES = 15;
const WINDOW_FRAMES = 30;
/** A slow device should not need 30 pictures to prove it: this much time, with at least a few pictures, is enough. */
const WINDOW_MS = 2_000;
const WINDOW_MIN_FRAMES = 4;
/** Pictures that take more than this share of their turn leave too little for the rest of the page. */
const BUSY_SHARE = 0.75;
/** Ticks this late on average mean the page is overloaded, whoever causes it. */
const LATE_MS = 60;
const CALM_SHARE = 0.4;
const CALM_BEFORE_RAISE_MS = 30_000;

/** Lowers the picture rate in steps while the device cannot keep up, and raises it again, ever more carefully. */
export class LoadGovernor {
  level = 0;
  /** Even the lowest step is too much. */
  struggling = false;
  /** What a picture took on average in the last window. */
  averageMs = 0;
  private skip = WARM_UP_FRAMES;
  private skipUntil: number | null = null;
  private frames = 0;
  private work = 0;
  private late = 0;
  private since: number | null = null;
  private calmSince: number | null = null;
  private calmNeeded = CALM_BEFORE_RAISE_MS;
  private raised = false;

  constructor(private readonly rates: readonly number[]) {}

  get frameMs() {
    return 1000 / this.rates[this.level];
  }

  /** A new model or size says nothing about its speed in its first pictures. */
  restart() {
    this.skip = WARM_UP_FRAMES;
    this.skipUntil = null;
    this.clear();
  }

  private clear() {
    this.frames = 0;
    this.work = 0;
    this.late = 0;
    this.since = null;
  }

  /** Call after every picture. "lower" and "raise" say that the level has just changed. */
  record(workMs: number, lateMs: number, now: number): "lower" | "raise" | null {
    if (this.skip > 0) {
      this.skipUntil ??= now + WINDOW_MS;
      this.skip = now >= this.skipUntil ? 0 : this.skip - 1;
      return null;
    }
    this.since ??= now;
    this.frames += 1;
    this.work += workMs;
    this.late += Math.max(0, lateMs);
    const enough = this.frames >= WINDOW_FRAMES || (now - this.since >= WINDOW_MS && this.frames >= WINDOW_MIN_FRAMES);
    if (!enough) return null;
    const average = this.work / this.frames;
    const late = this.late / this.frames;
    this.averageMs = average;
    this.clear();

    if (average > this.frameMs * BUSY_SHARE || late > LATE_MS) {
      this.calmSince = null;
      if (this.level === this.rates.length - 1) {
        this.struggling = true;
        return null;
      }
      this.level += 1;
      // Going up was a mistake: wait longer before the next try, so the picture does not swing back and forth.
      if (this.raised) this.calmNeeded *= 2;
      this.raised = false;
      return "lower";
    }
    this.struggling = false;
    if (this.level === 0 || average > (1000 / this.rates[this.level - 1]) * CALM_SHARE) {
      this.calmSince = null;
      return null;
    }
    this.calmSince ??= now;
    if (now - this.calmSince < this.calmNeeded) return null;
    this.calmSince = null;
    this.level -= 1;
    this.raised = true;
    return "raise";
  }
}

export type FrameClockOptions = {
  /** Draws one picture. `lateMs` is how long its tick waited behind other work. */
  draw: (lateMs: number) => void;
  /** Time from one picture to the next when the device keeps up. */
  frameMs: () => number;
  restShare: number;
};

export class FrameClock {
  private worker: Worker | null = null;
  private timer: number | null = null;
  private stopped = false;
  private dueAt = 0;

  constructor(private readonly options: FrameClockOptions) {
    // Page timers stop in a background tab, and the owner runs the Control Room in another tab while live.
    try {
      this.worker = new Worker("/frame-clock-worker.js");
      this.worker.onmessage = this.tick;
      this.worker.onerror = () => {
        this.worker?.terminate();
        this.worker = null;
        this.ask(options.frameMs());
      };
    } catch {
      this.worker = null;
    }
    this.ask(options.frameMs());
  }

  stop() {
    this.stopped = true;
    this.worker?.terminate();
    this.worker = null;
    if (this.timer !== null) window.clearTimeout(this.timer);
    this.timer = null;
  }

  private ask(delay: number) {
    if (this.stopped) return;
    this.dueAt = performance.now() + delay;
    if (this.worker) this.worker.postMessage(delay);
    else {
      if (this.timer !== null) window.clearTimeout(this.timer);
      this.timer = window.setTimeout(this.tick, delay);
    }
  }

  private readonly tick = () => {
    if (this.stopped) return;
    const startedAt = performance.now();
    try {
      this.options.draw(Math.max(0, startedAt - this.dueAt));
    } finally {
      this.ask(restAfter(performance.now() - startedAt, this.options.frameMs(), this.options.restShare));
    }
  };
}
