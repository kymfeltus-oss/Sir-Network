import type { ImageSegmenter } from "@mediapipe/tasks-vision";
import { VirtualBackgroundCompositor, type BackgroundPlacement, type CameraCrop } from "./compositor";
import { MAX_OFFSET, studioPictures, usesPicture, type VirtualBackgroundSettings } from "./settings";

/* The owner camera's virtual background, entirely in this browser: MediaPipe finds the streamer in each camera frame,
   the compositor puts them over the chosen background, and the canvas becomes the video track that is published.
   The engine exists only while a background is on; Off publishes the camera's own track. */

// Same pinned library and hosts as app/live/overlay/faceTracker.ts (allowed by the policy in proxy.ts).
const MEDIAPIPE_VERSION = "1.5.0";
const WASM_BASE = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MEDIAPIPE_VERSION}/wasm`;
const MODEL_URL = "https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter/float16/1/selfie_segmenter.tflite";

const FPS = 30;
const FRAME_MS = 1000 / FPS;
/** The model's own input size: feeding it directly keeps the mask read-back tiny. */
const MASK_SIZE = 256;
const CURRENT_MASK_WEIGHT = 0.75;
/** How far auto-centring may zoom in to move the streamer to the middle, and how quickly it follows them. */
const MAX_CENTER_ZOOM = 1.35;
const CENTER_FOLLOW_MS = 700;
/** Movement smaller than this share of the frame is ignored, so the picture is still while the streamer talks. */
const CENTER_DEAD_ZONE = 0.02;
/** How far off the chair the streamer may be, as a share of the frame, before the chair moves to them. */
const CHAIR_TOLERANCE = 0.05;
/** About a second of frames in a row that could not be processed. */
const MAX_FAILED_FRAMES = 30;

async function createSegmenter(canvas: HTMLCanvasElement): Promise<ImageSegmenter> {
  const { FilesetResolver, ImageSegmenter } = await import("@mediapipe/tasks-vision");
  const fileset = await FilesetResolver.forVisionTasks(WASM_BASE);
  const options = (delegate: "GPU" | "CPU") => ({
    baseOptions: { modelAssetPath: MODEL_URL, delegate },
    canvas,
    runningMode: "VIDEO" as const,
    outputConfidenceMasks: true,
    outputCategoryMask: false,
  });
  try {
    return await ImageSegmenter.createFromOptions(fileset, options("GPU"));
  } catch {
    return ImageSegmenter.createFromOptions(fileset, options("CPU"));
  }
}

async function fetchImage(url: string): Promise<ImageBitmap | null> {
  try {
    const response = await fetch(url);
    return response.ok ? await createImageBitmap(await response.blob()) : null;
  } catch {
    return null;
  }
}

export type VirtualBackgroundEngineOptions = {
  /** Plays the raw camera. The engine only reads it, so switching cameras needs nothing here. */
  video: HTMLVideoElement;
  /** What the streamer sees; painted here because it differs from what viewers get (see renderFrame). */
  preview: HTMLCanvasElement;
  settings: VirtualBackgroundSettings;
  customImage: Blob | null;
  mirrorPreview: boolean;
  /** The engine can no longer produce pictures; the caller has to publish something else. */
  onFailure: (error: Error) => void;
};

export class VirtualBackgroundEngine {
  readonly track: MediaStreamTrack;
  private readonly video: HTMLVideoElement;
  private readonly preview: CanvasRenderingContext2D;
  private readonly output: CanvasRenderingContext2D;
  private readonly onFailure: (error: Error) => void;
  private readonly sampler: CanvasRenderingContext2D;
  private readonly mask = new Uint8Array(MASK_SIZE * MASK_SIZE);
  private readonly smoothed = new Float32Array(MASK_SIZE * MASK_SIZE);
  private hasMask = false;
  /** Where the streamer is across the camera frame, 0-1: the goal, and the smoothed value in use. */
  private centerGoal = 0.5;
  private center: number | null = null;
  private centeredAt = 0;
  private settings: VirtualBackgroundSettings;
  private customImage: Blob | null;
  private mirrorPreview: boolean;
  private imageKey: unknown = null;
  private worker: Worker | null = null;
  private timer: number | null = null;
  private lastFrameAt = 0;
  private lastTimestamp = 0;
  private failedFrames = 0;
  private destroyed = false;

  static async create(options: VirtualBackgroundEngineOptions): Promise<VirtualBackgroundEngine> {
    const segmenterCanvas = document.createElement("canvas");
    const segmenter = await createSegmenter(segmenterCanvas);
    let compositor: VirtualBackgroundCompositor | null = null;
    let engine: VirtualBackgroundEngine | null = null;
    try {
      compositor = new VirtualBackgroundCompositor();
      engine = new VirtualBackgroundEngine(segmenter, segmenterCanvas, compositor, options);
      await engine.loadBackground();
      // The first picture is drawn before anyone gets the track, so it never opens on a black frame.
      engine.renderFrame();
      engine.start();
      return engine;
    } catch (error) {
      if (engine) engine.destroy();
      else {
        segmenter.close();
        compositor?.destroy();
      }
      throw error;
    }
  }

  private constructor(
    private readonly segmenter: ImageSegmenter,
    private readonly segmenterCanvas: HTMLCanvasElement,
    private readonly compositor: VirtualBackgroundCompositor,
    options: VirtualBackgroundEngineOptions,
  ) {
    this.video = options.video;
    this.settings = options.settings;
    this.customImage = options.customImage;
    this.mirrorPreview = options.mirrorPreview;
    this.onFailure = options.onFailure;
    const sampler = document.createElement("canvas");
    sampler.width = MASK_SIZE;
    sampler.height = MASK_SIZE;
    const samplerContext = sampler.getContext("2d", { alpha: false });
    const previewContext = options.preview.getContext("2d", { alpha: false });
    const outputContext = document.createElement("canvas").getContext("2d", { alpha: false });
    if (!samplerContext || !previewContext || !outputContext) throw new Error("This browser could not open a canvas.");
    this.sampler = samplerContext;
    this.preview = previewContext;
    this.output = outputContext;
    // Sized before capture starts, so the track never reports a default 300 x 150 picture.
    outputContext.canvas.width = this.video.videoWidth || 1280;
    outputContext.canvas.height = this.video.videoHeight || 720;
    const track = outputContext.canvas.captureStream(FPS).getVideoTracks()[0];
    if (!track) throw new Error("This browser cannot capture the composited picture.");
    track.contentHint = "motion";
    this.track = track;
    compositor.canvas.addEventListener("webglcontextlost", this.handleContextLost);
    segmenterCanvas.addEventListener("webglcontextlost", this.handleContextLost);
  }

  update(changes: { settings?: VirtualBackgroundSettings; customImage?: Blob | null; mirrorPreview?: boolean }) {
    if (changes.settings) this.settings = changes.settings;
    if (changes.customImage !== undefined) this.customImage = changes.customImage;
    if (changes.mirrorPreview !== undefined) this.mirrorPreview = changes.mirrorPreview;
    void this.loadBackground();
  }

  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    this.worker?.terminate();
    this.worker = null;
    if (this.timer !== null) window.clearInterval(this.timer);
    this.timer = null;
    this.compositor.canvas.removeEventListener("webglcontextlost", this.handleContextLost);
    this.segmenterCanvas.removeEventListener("webglcontextlost", this.handleContextLost);
    this.track.stop();
    try {
      this.segmenter.close();
    } catch {
      // Already torn down with its WebGL context.
    }
    this.segmenterCanvas.getContext("webgl2")?.getExtension("WEBGL_lose_context")?.loseContext();
    this.compositor.destroy();
    this.sampler.canvas.width = 1;
    this.output.canvas.width = 1;
    this.output.canvas.height = 1;
    this.preview.canvas.width = 1;
    this.preview.canvas.height = 1;
  }

  private readonly handleContextLost = (event: Event) => {
    event.preventDefault();
    this.fail(new Error("The graphics processor was reset."));
  };

  private fail(error: Error) {
    if (this.destroyed) return;
    this.destroy();
    this.onFailure(error);
  }

  private start() {
    // Page timers and animation frames stop in a background tab, and the owner runs the Control Room in another tab
    // while live. The same worker clock as the publisher heartbeat keeps the picture moving there.
    const tick = () => this.tick();
    const startPageTimer = () => { if (this.timer === null && !this.destroyed) this.timer = window.setInterval(tick, FRAME_MS); };
    try {
      this.worker = new Worker("/publisher-heartbeat-worker.js");
      this.worker.onmessage = tick;
      this.worker.onerror = () => { this.worker?.terminate(); this.worker = null; startPageTimer(); };
      this.worker.postMessage(FRAME_MS);
    } catch {
      this.worker = null;
      startPageTimer();
    }
  }

  private tick() {
    if (this.destroyed) return;
    const now = performance.now();
    // Ticks that queued up behind a slow frame are dropped instead of run back to back.
    if (now - this.lastFrameAt < FRAME_MS * 0.6) return;
    this.lastFrameAt = now;
    try {
      this.renderFrame();
      this.failedFrames = 0;
    } catch (error) {
      this.failedFrames += 1;
      if (this.failedFrames >= MAX_FAILED_FRAMES) this.fail(error instanceof Error ? error : new Error("The virtual background stopped."));
    }
  }

  private renderFrame() {
    const { video, settings, compositor } = this;
    if (video.readyState < 2 || !video.videoWidth || !video.videoHeight) return;
    // Rotating a phone turns the camera frame; the studio picture follows.
    void this.loadBackground();
    this.updateMask();

    const useImage = usesPicture(settings.mode) && compositor.hasImage;
    const crop = this.cameraCrop(useImage && settings.autoCenter);
    // Someone sitting too far over to centre completely: the chair moves the rest of the way to them.
    // A small remainder is left alone, because moving the picture also crops the signs at its edges.
    const remainder = settings.autoCenter ? ((this.center ?? 0.5) - crop.centerX) * crop.zoom : 0;
    const leftOver = Math.sign(remainder) * Math.max(0, Math.abs(remainder) - CHAIR_TOLERANCE);
    const chairX = Math.min(MAX_OFFSET, Math.max(-MAX_OFFSET, settings.offsetX + (this.mirrorPreview ? -leftOver : leftOver)));
    const placement = (mirrored: boolean): BackgroundPlacement | null => useImage ? {
      offsetX: mirrored ? -chairX : chairX,
      offsetY: settings.offsetY,
      zoom: settings.zoom,
    } : null;

    compositor.prepare(video, this.mask, MASK_SIZE, MASK_SIZE, !useImage);
    // The preview shows the streamer as in a mirror, but never the background: its sign stays readable. Viewers get
    // the unmirrored camera, so there the shift is flipped and the chair stays behind the same shoulders.
    compositor.compose([
      { mirror: this.mirrorPreview, placement: placement(false) },
      { mirror: false, placement: placement(this.mirrorPreview) },
    ], crop);
    compositor.copyTo(this.preview, 0);
    compositor.copyTo(this.output, 1);
  }

  /** Follows the streamer's head smoothly. The crop never leaves the camera frame, so moving over costs some zoom. */
  private cameraCrop(enabled: boolean): CameraCrop {
    const now = performance.now();
    const goal = enabled ? this.centerGoal : 0.5;
    if (this.center === null) this.center = goal;
    else this.center += (goal - this.center) * (1 - Math.exp(-(now - this.centeredAt) / CENTER_FOLLOW_MS));
    this.centeredAt = now;
    const reach = 0.5 - 0.5 / MAX_CENTER_ZOOM;
    const shift = Math.min(reach, Math.max(-reach, this.center - 0.5));
    const zoom = 1 / (1 - 2 * Math.abs(shift));
    // Zoom from a little above the middle, about where a face is, so the head keeps its height.
    return { centerX: 0.5 + shift, centerY: 0.4 + 0.1 / zoom, zoom };
  }

  /** Finds the middle of the head: the median column of the mask's top part, which a raised hand barely moves. */
  private findCenter() {
    const { mask } = this;
    let top = -1;
    for (let y = 0; y < MASK_SIZE && top < 0; y += 2) {
      let count = 0;
      for (let x = 0; x < MASK_SIZE; x += 2) if (mask[y * MASK_SIZE + x] > 127) count += 1;
      if (count >= MASK_SIZE * 0.03) top = y;
    }
    if (top < 0) return;
    const columns = new Uint32Array(MASK_SIZE);
    let total = 0;
    const bottom = Math.min(MASK_SIZE, top + Math.round(MASK_SIZE * 0.25));
    for (let y = top; y < bottom; y += 2) {
      for (let x = 0; x < MASK_SIZE; x += 2) {
        if (mask[y * MASK_SIZE + x] > 127) {
          columns[x] += 1;
          total += 1;
        }
      }
    }
    let seen = 0;
    for (let x = 0; x < MASK_SIZE; x += 2) {
      seen += columns[x];
      if (seen * 2 < total) continue;
      const found = (x + 1) / MASK_SIZE;
      if (Math.abs(found - this.centerGoal) > CENTER_DEAD_ZONE) this.centerGoal = found;
      return;
    }
  }

  private updateMask() {
    this.sampler.drawImage(this.video, 0, 0, MASK_SIZE, MASK_SIZE);
    // VIDEO mode needs strictly increasing timestamps.
    this.lastTimestamp = Math.max(this.lastTimestamp + 1, performance.now());
    let usable = false;
    this.segmenter.segmentForVideo(this.sampler.canvas, this.lastTimestamp, (result) => {
      const current = result.confidenceMasks?.[0]?.getAsFloat32Array();
      if (!current || current.length !== this.smoothed.length) return;
      usable = true;
      const weight = this.hasMask ? CURRENT_MASK_WEIGHT : 1;
      for (let i = 0; i < current.length; i += 1) {
        const value = current[i] * weight + this.smoothed[i] * (1 - weight);
        this.smoothed[i] = value;
        this.mask[i] = value * 255;
      }
      this.hasMask = true;
    });
    if (!usable) throw new Error("The person mask was not usable.");
    this.findCenter();
  }

  /** Loads the picture for the current mode and orientation, once; the previous one stays up until it is ready. */
  private async loadBackground() {
    if (!usesPicture(this.settings.mode)) return;
    const portrait = this.video.videoHeight > this.video.videoWidth;
    const pictures = studioPictures(this.settings.mode);
    const key = this.settings.mode === "custom" && this.customImage ? this.customImage : portrait ? pictures.portrait : pictures.landscape;
    if (this.imageKey === key) return;
    this.imageKey = key;
    let image: ImageBitmap | null = null;
    if (key instanceof Blob) image = await createImageBitmap(key).catch(() => null);
    else image = await fetchImage(key) ?? (portrait ? await fetchImage(pictures.landscape) : null);
    if (!image) {
      console.warn("[owner-camera] virtual background picture could not be loaded; blurring the room instead");
      return;
    }
    if (!this.destroyed && this.imageKey === key) this.compositor.setImage(image);
    image.close();
  }
}
