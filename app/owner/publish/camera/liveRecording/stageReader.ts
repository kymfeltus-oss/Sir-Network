/* Looks at the stage canvas without ever making the page wait for the graphics processor (public/stage-worker.js). */

/** How often the graphics processor is asked whether it has caught up. */
const ASK_EVERY_MS = 250;
/** Behind by more than this, nothing new is drawn until it has caught up. */
export const MAX_BEHIND_MS = 200;
const PROBE_SIZE = 16;

export class StageReader {
  /** How far behind the graphics processor was at the last answer. */
  lagMs = 0;
  private readonly worker: Worker;
  private readonly waiting = new Map<number, (blob: Blob | null) => void>();
  private nextId = 1;
  private askedAt: number | null = null;
  private lastAsk = 0;
  private closed = false;

  static supported() {
    return typeof Worker !== "undefined" && typeof OffscreenCanvas !== "undefined" && typeof createImageBitmap === "function";
  }

  constructor(private readonly canvas: HTMLCanvasElement) {
    this.worker = new Worker("/stage-worker.js");
    this.worker.onmessage = ({ data }: MessageEvent<{ id: number; blob: Blob | null }>) => {
      this.waiting.get(data.id)?.(data.blob);
      this.waiting.delete(data.id);
    };
    this.worker.onerror = () => this.close();
  }

  /** False while the graphics processor is still busy with earlier pictures. */
  ready(now: number) {
    if (this.closed || this.askedAt === null) return true;
    const behind = now - this.askedAt;
    this.lagMs = Math.max(this.lagMs, behind);
    return behind <= MAX_BEHIND_MS;
  }

  /** Call after a picture has been drawn. */
  drawn(now: number) {
    if (this.closed || this.askedAt !== null || now - this.lastAsk < ASK_EVERY_MS) return;
    this.askedAt = now;
    this.lastAsk = now;
    void this.read(createImageBitmap(this.canvas, 0, 0, PROBE_SIZE, PROBE_SIZE), PROBE_SIZE, PROBE_SIZE, false).then(() => {
      this.lagMs = performance.now() - now;
      this.askedAt = null;
    });
  }

  /** The picture as it is now, as a JPEG; null when it could not be read. */
  jpeg(): Promise<Blob | null> {
    if (this.closed) return Promise.resolve(null);
    return this.read(createImageBitmap(this.canvas), this.canvas.width, this.canvas.height, true);
  }

  private async read(source: Promise<ImageBitmap>, width: number, height: number, jpeg: boolean): Promise<Blob | null> {
    try {
      const picture = await source;
      if (this.closed) {
        picture.close();
        return null;
      }
      const id = this.nextId++;
      return await new Promise<Blob | null>((resolve) => {
        this.waiting.set(id, resolve);
        this.worker.postMessage({ id, picture, width, height, jpeg }, [picture]);
      });
    } catch {
      return null;
    }
  }

  close() {
    this.closed = true;
    this.askedAt = null;
    this.worker.terminate();
    for (const resolve of this.waiting.values()) resolve(null);
    this.waiting.clear();
  }
}
