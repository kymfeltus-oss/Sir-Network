/* What viewers see and hear, as one steady picture and one steady sound: the streamer and any guests drawn on one canvas,
   with everyone's sound mixed. Flipping the camera, changing the background or bringing on a guest never breaks it. */

import { FrameClock, LoadGovernor } from "../frameClock";
import { StageReader } from "./stageReader";

export const STAGE_FPS = 30;
/** Pictures per second, step by step, when the device cannot keep up. */
const RATES = [STAGE_FPS, 20, 12];
/** The recording and the other platforms come after the live itself: each takes at most about a sixth of the page. */
const REST_SHARE = 5;

export type StageGuest = { name: string; video: HTMLVideoElement };
export type StageSource = { host: () => MediaStream | null; guests: () => StageGuest[] };

type Box = { x: number; y: number; width: number; height: number };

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

export class StageMixer {
  readonly canvas = document.createElement("canvas");
  readonly stream: MediaStream;
  /** Nothing is drawn while true. */
  paused = false;
  private readonly context: CanvasRenderingContext2D;
  private readonly hostVideo = document.createElement("video");
  private hostStream: MediaStream | null = null;
  private readonly audio: AudioContext;
  private readonly mix: MediaStreamAudioDestinationNode;
  private readonly voices = new Map<string, MediaStreamAudioSourceNode>();
  private readonly governor = new LoadGovernor(RATES);
  private readonly clock: FrameClock;
  /** Null in browsers without OffscreenCanvas. */
  private readonly reader: StageReader | null;
  private closed = false;

  /** `onFrame` runs after each picture, with the number of guests in it. */
  constructor(private readonly source: StageSource, size: { width: number; height: number }, private readonly onFrame: (guests: number) => void = () => undefined) {
    const context = this.canvas.getContext("2d", { alpha: false });
    if (!context) throw new Error("This browser cannot draw the stage.");
    this.context = context;
    this.hostVideo.muted = true;
    this.hostVideo.playsInline = true;
    this.canvas.width = size.width;
    this.canvas.height = size.height;
    this.draw();

    this.audio = new AudioContext();
    void this.audio.resume();
    this.mix = this.audio.createMediaStreamDestination();
    this.tune();
    this.stream = new MediaStream([...this.canvas.captureStream(STAGE_FPS).getVideoTracks(), ...this.mix.stream.getAudioTracks()]);

    this.reader = StageReader.supported() ? new StageReader(this.canvas) : null;
    this.clock = new FrameClock({ draw: (lateMs) => this.tick(lateMs), frameMs: () => this.governor.frameMs, restShare: REST_SHARE });
  }

  private tick(lateMs: number) {
    if (this.closed || this.paused) return;
    const startedAt = performance.now();
    // Drawing only queues work for the graphics processor. Pictures added faster than it draws them would hold up the
    // virtual background, the viewers' video and in the end the whole page, so they wait here instead.
    if (this.reader?.ready(startedAt) !== false) {
      this.draw();
      this.reader?.drawn(performance.now());
    }
    this.tune();
    const now = performance.now();
    this.governor.record(now - startedAt, Math.max(lateMs, this.reader?.lagMs ?? 0), now);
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
    this.onFrame(guests.length);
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

  /** The picture as it is now, or null. Never holds up the page while the live is on. */
  async photo(): Promise<Blob | null> {
    if (this.reader) return this.reader.jpeg();
    return this.closed ? new Promise((resolve) => this.canvas.toBlob(resolve, "image/jpeg", 0.82)) : null;
  }

  /** Stops drawing and listening. The canvas keeps its last picture until `close`. */
  stop() {
    this.closed = true;
    this.clock.stop();
  }

  close() {
    this.stop();
    this.reader?.close();
    for (const voice of this.voices.values()) voice.disconnect();
    this.stream.getTracks().forEach((track) => track.stop());
    void this.audio.close();
    this.hostVideo.srcObject = null;
    this.canvas.width = 1;
  }
}
