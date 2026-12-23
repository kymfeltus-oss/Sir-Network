import { deleteLive, putLive, putPiece, type SavedLive } from "./store";

/* Records what viewers see: the streamer and any guests drawn on one canvas, with everyone's sound mixed. One steady
   picture and one steady sound, so flipping the camera, changing the background or bringing on a guest never breaks the file. */

const FPS = 30;
const LONG_EDGE = 1280;
const PIECE_MS = 4_000;
const VIDEO_BITS = 2_500_000;
const AUDIO_BITS = 128_000;
const SHORTEST_MS = 5_000;
const THUMBNAIL_AT_MS = 8_000;

/* H.264 with AAC first: it plays on iPhones. A plain "video/mp4" would give VP9 in Chrome, which many do not play. */
const TYPES = ["video/mp4;codecs=avc1.42E01F,mp4a.40.2", "video/mp4;codecs=avc1.640028,mp4a.40.2", "video/webm;codecs=vp8,opus", "video/webm"];

export type StageGuest = { name: string; video: HTMLVideoElement };
export type StageSource = { host: () => MediaStream | null; guests: () => StageGuest[] };

type Box = { x: number; y: number; width: number; height: number };

export function recorderType() {
  if (typeof MediaRecorder === "undefined" || typeof indexedDB === "undefined") return null;
  return TYPES.find((type) => MediaRecorder.isTypeSupported(type)) ?? null;
}

/** Where everyone goes, close to the viewer page: side by side with one guest, then guests in a block beside the host. */
export function stageBoxes(width: number, height: number, guests: number): Box[] {
  if (guests === 0) return [{ x: 0, y: 0, width, height }];
  if (height > width) {
    const top = Math.round(height * 0.6);
    const each = width / guests;
    return [{ x: 0, y: 0, width, height: top }, ...Array.from({ length: guests }, (_, i) => ({ x: i * each, y: top, width: each, height: height - top }))];
  }
  if (guests === 1) return [{ x: 0, y: 0, width: width / 2, height }, { x: width / 2, y: 0, width: width / 2, height }];
  const columns = guests > 2 ? 2 : 1;
  const left = guests > 2 ? width / 2 : (width * 2) / 3;
  const each = (width - left) / columns;
  return [{ x: 0, y: 0, width: left, height }, ...Array.from({ length: guests }, (_, i) => ({ x: left + (i % columns) * each, y: Math.floor(i / columns) * (height / 2), width: each, height: height / 2 }))];
}

export class StageRecorder {
  readonly live: SavedLive;
  private readonly canvas = document.createElement("canvas");
  private readonly context: CanvasRenderingContext2D;
  private readonly hostVideo = document.createElement("video");
  private hostStream: MediaStream | null = null;
  private audio: AudioContext | null = null;
  private mix: MediaStreamAudioDestinationNode | null = null;
  private readonly voices = new Map<string, MediaStreamAudioSourceNode>();
  private recorder: MediaRecorder | null = null;
  private worker: Worker | null = null;
  private timer: number | null = null;
  private seq = 0;
  private startedMs = 0;
  private pausedAt = 0;
  private writes: Promise<unknown> = Promise.resolve();
  private stopping: Promise<SavedLive | null> | null = null;
  private failed = false;

  constructor(private readonly source: StageSource, live: Pick<SavedLive, "title" | "minTierRank">, private readonly onFailure: (message: string) => void) {
    const context = this.canvas.getContext("2d", { alpha: false });
    const type = recorderType();
    if (!context || !type) throw new Error("This browser cannot record video.");
    this.context = context;
    const now = Date.now();
    this.live = { id: crypto.randomUUID(), ...live, mime: type.split(";", 1)[0], startedAt: now, updatedAt: now, durationMs: 0, bytes: 0, status: "recording", thumbnail: null, uploaded: false, publishedAt: null, peakMs: null, stage: [] };
    this.hostVideo.muted = true;
    this.hostVideo.playsInline = true;
    const settings = source.host()?.getVideoTracks()[0]?.getSettings();
    const width = settings?.width || 1280;
    const height = settings?.height || 720;
    // Always full size: a camera can start small, and guests may be sharper than the host.
    const scale = LONG_EDGE / Math.max(width, height);
    // Even numbers: H.264 needs them.
    this.canvas.width = Math.round((width * scale) / 2) * 2;
    this.canvas.height = Math.round((height * scale) / 2) * 2;
    this.draw();

    this.audio = new AudioContext();
    void this.audio.resume();
    this.mix = this.audio.createMediaStreamDestination();
    this.tune();
    const recorder = new MediaRecorder(new MediaStream([...this.canvas.captureStream(FPS).getVideoTracks(), ...this.mix.stream.getAudioTracks()]), { mimeType: type, videoBitsPerSecond: VIDEO_BITS, audioBitsPerSecond: AUDIO_BITS });
    recorder.ondataavailable = (event) => { if (event.data.size > 0) this.save(event.data); };
    recorder.onerror = () => this.fail("Saving this live stopped because of a device error. What was saved so far is kept.");
    recorder.start(PIECE_MS);
    this.recorder = recorder;
    this.startedMs = performance.now();

    // The page's own timers slow down in a background tab, and the Control Room is often in front during a live.
    const tick = () => this.tick();
    const pageTimer = () => { this.worker = null; this.timer ??= window.setInterval(tick, 1000 / FPS); };
    try {
      this.worker = new Worker("/publisher-heartbeat-worker.js");
      this.worker.onmessage = tick;
      this.worker.onerror = pageTimer;
      this.worker.postMessage(1000 / FPS);
    } catch { pageTimer(); }
  }

  /** Off air: nothing more is recorded unless the live comes back (`resume`). */
  pause() {
    if (this.pausedAt || this.recorder?.state !== "recording") return;
    this.recorder.pause();
    this.pausedAt = performance.now();
  }

  resume() {
    if (!this.pausedAt || this.recorder?.state !== "paused") return;
    this.startedMs += performance.now() - this.pausedAt;
    this.pausedAt = 0;
    this.recorder.resume();
  }

  /** How far into the recording this moment is, time off air left out. */
  elapsed() {
    return this.startedMs ? (this.pausedAt || performance.now()) - this.startedMs : 0;
  }

  private tick() {
    if (this.stopping || this.pausedAt) return;
    this.draw();
    this.tune();
    if (!this.live.thumbnail && performance.now() - this.startedMs > THUMBNAIL_AT_MS) this.takeThumbnail();
  }

  private draw() {
    const { context, canvas, hostVideo } = this;
    const stream = this.source.host();
    // During a camera flip there is briefly no stream: the last picture stays.
    if (stream && stream !== this.hostStream) {
      this.hostStream = stream;
      hostVideo.srcObject = stream;
      void hostVideo.play().catch(() => undefined);
    }
    const guests = this.source.guests();
    const stage = this.live.stage ??= [];
    if (stage.at(-1)?.guests !== guests.length) stage.push({ at: this.elapsed(), guests: guests.length });
    const boxes = stageBoxes(canvas.width, canvas.height, guests.length);
    if (hostVideo.readyState >= 2) this.place(hostVideo, boxes[0], guests.length > 0);
    guests.forEach((guest, index) => {
      const box = boxes[index + 1];
      if (!this.place(guest.video, box, true)) { context.fillStyle = "#101014"; context.fillRect(box.x, box.y, box.width, box.height); }
      context.font = "bold 18px Arial, sans-serif";
      const name = guest.name.slice(0, 24);
      context.fillStyle = "rgba(0,0,0,.6)";
      context.fillRect(box.x + 10, box.y + 10, context.measureText(name).width + 20, 30);
      context.fillStyle = "#fff";
      context.fillText(name, box.x + 20, box.y + 31);
    });
  }

  private place(video: HTMLVideoElement, box: Box, fill: boolean) {
    const { videoWidth, videoHeight } = video;
    if (video.readyState < 2 || !videoWidth || !videoHeight) return false;
    const scale = (fill ? Math.max : Math.min)(box.width / videoWidth, box.height / videoHeight);
    const width = videoWidth * scale;
    const height = videoHeight * scale;
    this.context.save();
    this.context.beginPath();
    this.context.rect(box.x, box.y, box.width, box.height);
    this.context.clip();
    if (width < box.width - 1 || height < box.height - 1) { this.context.fillStyle = "#000"; this.context.fillRect(box.x, box.y, box.width, box.height); }
    this.context.drawImage(video, box.x + (box.width - width) / 2, box.y + (box.height - height) / 2, width, height);
    this.context.restore();
    return true;
  }

  /** Mixes in the microphones of whoever is on stage now, and lets go of those who left. */
  private tune() {
    if (!this.audio || !this.mix) return;
    if (this.audio.state === "suspended") void this.audio.resume();
    const tracks = [this.source.host(), ...this.source.guests().map((guest) => guest.video.srcObject)]
      .flatMap((stream) => stream instanceof MediaStream ? stream.getAudioTracks().slice(0, 1) : [])
      .filter((track) => track.readyState === "live");
    const wanted = new Set(tracks.map((track) => track.id));
    for (const [id, voice] of this.voices) if (!wanted.has(id)) { voice.disconnect(); this.voices.delete(id); }
    for (const track of tracks) {
      if (this.voices.has(track.id)) continue;
      const voice = this.audio.createMediaStreamSource(new MediaStream([track]));
      voice.connect(this.mix);
      this.voices.set(track.id, voice);
    }
  }

  private takeThumbnail() {
    this.live.thumbnail = new Blob();
    this.canvas.toBlob((blob) => { this.live.thumbnail = blob; }, "image/jpeg", 0.82);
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
    if (!this.live.thumbnail) this.takeThumbnail();
    this.worker?.terminate();
    if (this.timer !== null) window.clearInterval(this.timer);
    const recorder = this.recorder;
    if (recorder && recorder.state !== "inactive") {
      await new Promise<void>((resolve) => { recorder.onstop = () => resolve(); recorder.stop(); });
    }
    await this.writes;
    for (const voice of this.voices.values()) voice.disconnect();
    void this.audio?.close();
    this.hostVideo.srcObject = null;
    this.canvas.width = 1;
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
