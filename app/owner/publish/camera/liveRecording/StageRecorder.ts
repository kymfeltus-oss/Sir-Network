import { StageMixer, type StageSource } from "./StageMixer";
import { deleteLive, putLive, putPiece, type SavedLive } from "./store";

/* Records what viewers see, as StageMixer puts it together. */

const LONG_EDGE = 1280;
const PIECE_MS = 4_000;
const VIDEO_BITS = 2_500_000;
const AUDIO_BITS = 128_000;
const SHORTEST_MS = 5_000;
const THUMBNAIL_AT_MS = 8_000;
/** At the end of a short live. The file itself is already stored by then, so a slow device gets time for its picture. */
const THUMBNAIL_WAIT_MS = 10_000;

/* H.264 with AAC first: it plays on iPhones. A plain "video/mp4" would give VP9 in Chrome, which many do not play. */
const TYPES = ["video/mp4;codecs=avc1.42E01F,mp4a.40.2", "video/mp4;codecs=avc1.640028,mp4a.40.2", "video/webm;codecs=vp8,opus", "video/webm"];

export function recorderType() {
  if (typeof MediaRecorder === "undefined" || typeof indexedDB === "undefined") return null;
  return TYPES.find((type) => MediaRecorder.isTypeSupported(type)) ?? null;
}

export class StageRecorder {
  readonly live: SavedLive;
  private readonly mixer: StageMixer;
  private recorder: MediaRecorder | null = null;
  private seq = 0;
  private startedMs = 0;
  private pausedAt = 0;
  private writes: Promise<unknown> = Promise.resolve();
  private stopping: Promise<SavedLive | null> | null = null;
  private failed = false;
  private thumbnailAsked = false;

  constructor(source: StageSource, live: Pick<SavedLive, "title" | "minTierRank">, private readonly onFailure: (message: string) => void) {
    const type = recorderType();
    if (!type) throw new Error("This browser cannot record video.");
    const now = Date.now();
    this.live = { id: crypto.randomUUID(), ...live, mime: type.split(";", 1)[0], startedAt: now, updatedAt: now, durationMs: 0, bytes: 0, status: "recording", thumbnail: null, uploaded: false, publishedAt: null, peakMs: null, stage: [] };
    const settings = source.host()?.getVideoTracks()[0]?.getSettings();
    const width = settings?.width || 1280;
    const height = settings?.height || 720;
    // Always full size: a camera can start small, and guests may be sharper than the host.
    const scale = LONG_EDGE / Math.max(width, height);
    // Even numbers: H.264 needs them.
    const size = { width: Math.round((width * scale) / 2) * 2, height: Math.round((height * scale) / 2) * 2 };
    this.mixer = new StageMixer(source, size, (guests) => this.onFrame(guests));
    const recorder = new MediaRecorder(this.mixer.stream, { mimeType: type, videoBitsPerSecond: VIDEO_BITS, audioBitsPerSecond: AUDIO_BITS });
    recorder.ondataavailable = (event) => { if (event.data.size > 0) this.save(event.data); };
    recorder.onerror = () => this.fail("Saving this live stopped because of a device error. What was saved so far is kept.");
    recorder.start(PIECE_MS);
    this.recorder = recorder;
    this.startedMs = performance.now();
  }

  /** Off air: nothing more is recorded unless the live comes back (`resume`). */
  pause() {
    if (this.pausedAt || this.recorder?.state !== "recording") return;
    this.recorder.pause();
    this.pausedAt = performance.now();
    this.mixer.paused = true;
  }

  resume() {
    if (!this.pausedAt || this.recorder?.state !== "paused") return;
    this.startedMs += performance.now() - this.pausedAt;
    this.pausedAt = 0;
    this.mixer.paused = false;
    this.recorder.resume();
  }

  /** How far into the recording this moment is, time off air left out. */
  elapsed() {
    return this.startedMs ? (this.pausedAt || performance.now()) - this.startedMs : 0;
  }

  private onFrame(guests: number) {
    const stage = this.live.stage ??= [];
    if (stage.at(-1)?.guests !== guests) stage.push({ at: this.elapsed(), guests });
    if (this.startedMs && !this.thumbnailAsked && performance.now() - this.startedMs > THUMBNAIL_AT_MS) void this.takeThumbnail();
  }

  private async takeThumbnail() {
    this.thumbnailAsked = true;
    this.live.thumbnail = await this.mixer.photo();
  }

  private save(blob: Blob) {
    const seq = this.seq++;
    this.live.bytes += blob.size;
    this.live.durationMs = this.elapsed();
    this.live.updatedAt = Date.now();
    const entry = { ...this.live };
    this.writes = this.writes.then(() => this.failed ? undefined : putPiece(entry, seq, blob)).catch((error: unknown) => {
      this.live.bytes = entry.bytes - blob.size;
      const full = error instanceof DOMException && error.name === "QuotaExceededError";
      this.fail(full ? "This device is out of space, so saving this live stopped. What was saved so far is kept." : "Saving this live stopped because this device's storage failed. What was saved so far is kept.");
    });
  }

  private fail(message: string) {
    if (this.failed) return;
    this.failed = true;
    this.onFailure(message);
    if (this.recorder && this.recorder.state !== "inactive") this.recorder.stop();
  }

  /** Finishes the file. Null when there was too little to keep. */
  stop() {
    this.stopping ??= this.finish();
    return this.stopping;
  }

  private async finish(): Promise<SavedLive | null> {
    this.mixer.stop();
    // A short live, or a browser that could not take one while it was on.
    const thumbnail = this.live.thumbnail ? null : this.takeThumbnail();
    const recorder = this.recorder;
    if (recorder && recorder.state !== "inactive") {
      await new Promise<void>((resolve) => { recorder.onstop = () => resolve(); recorder.stop(); });
    }
    await this.writes;
    await Promise.race([thumbnail, new Promise((resolve) => setTimeout(resolve, THUMBNAIL_WAIT_MS))]);
    this.mixer.close();
    if (this.live.durationMs < SHORTEST_MS || this.live.bytes <= 0) {
      await deleteLive(this.live.id);
      return null;
    }
    this.live.status = "saved";
    if (!this.live.thumbnail?.size) this.live.thumbnail = null;
    await putLive({ ...this.live });
    return this.live;
  }
}
