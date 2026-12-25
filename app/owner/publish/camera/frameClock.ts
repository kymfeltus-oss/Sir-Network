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

export type FrameClockOptions = {
  /** Draws one picture. */
  draw: () => void;
  /** Time from one picture to the next when the device keeps up. */
  frameMs: number;
  restShare: number;
};

export class FrameClock {
  private worker: Worker | null = null;
  private timer: number | null = null;
  private stopped = false;

  constructor(private readonly options: FrameClockOptions) {
    // Page timers stop in a background tab, and the owner runs the Control Room in another tab while live.
    try {
      this.worker = new Worker("/frame-clock-worker.js");
      this.worker.onmessage = this.tick;
      this.worker.onerror = () => {
        this.worker?.terminate();
        this.worker = null;
        this.ask(options.frameMs);
      };
    } catch {
      this.worker = null;
    }
    this.ask(options.frameMs);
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
      this.options.draw();
    } finally {
      this.ask(restAfter(performance.now() - startedAt, this.options.frameMs, this.options.restShare));
    }
  };
}
