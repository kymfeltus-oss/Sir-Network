import type { ImageSegmenter } from "@mediapipe/tasks-vision";
import { VirtualBackgroundCompositor, type BackgroundPlacement, type CameraCrop, type MaskBox } from "./compositor";
import { studioPictures, usesPicture, type VirtualBackgroundSettings } from "./settings";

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
/** A mask pixel that changes by more than this is movement, not flicker, and is taken as it is: averaging it with the
    last frame would leave a trail of the real room behind the streamer. */
const MOVEMENT = 0.25;
/** How far "Center me" may zoom in to move the streamer to the middle. */
const MAX_CENTER_ZOOM = 1.35;
const IMAGE_RETRY_MS = 3_000;
/** The model loses hands, dark hair and clothes in a dim room, so it is shown a brighter copy. Viewers never see it. */
const TARGET_BRIGHTNESS = 95;
const MAX_GAIN = 3;
const LIGHT_CHECK_MS = 500;
const LIGHT_SIZE = 16;
/** Upright video only: how much of the frame's height, from the bottom, the model may be shown. Less height leaves more
    of its fixed input for the width, which is what separates a raised arm from a face. Below 0.85 it starts to lose
    hands, as it has less of the body to go by. */
const REACHES = [0.85, 1];
/** Room kept above the streamer, and how long they must stay lower before the model looks closer again. */
const HEADROOM = 0.12;
const CLOSER_AFTER_MS = 1_000;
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

/** The fixed part of the camera that puts personX in the middle. It never leaves the camera frame, so moving over costs
    some zoom. */
function cameraCrop(personX: number, personTop: number): CameraCrop {
  const reach = 0.5 - 0.5 / MAX_CENTER_ZOOM;
  const shift = Math.min(reach, Math.max(-reach, personX - 0.5));
  const zoom = 1 / (1 - 2 * Math.abs(shift));
  // Zooms from the top of the head, which stays exactly where it was and so is never cut off.
  return { centerX: 0.5 + shift, centerY: personTop + (0.5 - personTop) / zoom, zoom };
}

/** The camera frame inside the model's square input, undistorted: squashed people lose parts of themselves. It stands
    on the bottom edge, as the streamer does in the picture. A reach below 1 leaves out the top of an upright frame. */
function maskBox(video: HTMLVideoElement, reach: number): MaskBox {
  const side = Math.max(video.videoWidth, video.videoHeight * reach);
  const width = video.videoWidth / side;
  const height = video.videoHeight / side;
  return { left: (1 - width) / 2, top: 1 - height, width, height };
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
  private readonly light: CanvasRenderingContext2D;
  /** 0 until the first look at the light. */
  private gain = 0;
  private reach = 1;
  private lowSince: number | null = null;
  private lightCheckedAt = -LIGHT_CHECK_MS;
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
    const light = document.createElement("canvas");
    light.width = LIGHT_SIZE;
    light.height = LIGHT_SIZE;
    const lightContext = light.getContext("2d", { alpha: false, willReadFrequently: true });
    if (!lightContext || !samplerContext || !previewContext || !outputContext) throw new Error("This browser could not open a canvas.");
    this.light = lightContext;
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
    compositor.capture(video);
    this.updateMask();

    // The picture's place depends only on the settings, never on where the streamer is.
    const useImage = usesPicture(settings.mode) && compositor.hasImage;
    const placement = (mirrored: boolean): BackgroundPlacement | null => useImage ? {
      offsetX: mirrored ? -settings.offsetX : settings.offsetX,
      offsetY: settings.offsetY,
      zoom: settings.zoom,
    } : null;

    compositor.prepare(this.mask, MASK_SIZE, maskBox(video, this.reach), !useImage);
    // The preview shows the streamer as in a mirror, but never the background: its sign stays readable. Viewers get
    // the unmirrored camera, so there the shift is flipped and the chair stays behind the same shoulders.
    compositor.compose([
      { mirror: this.mirrorPreview, placement: placement(false) },
      { mirror: false, placement: placement(this.mirrorPreview) },
    ], useImage ? cameraCrop(settings.personX, settings.personTop) : cameraCrop(0.5, 0));
    compositor.copyTo(this.preview, 0);
    compositor.copyTo(this.output, 1);
  }

  /** Where the middle and the top of the head are in the camera frame, 0-1, or null when nobody is in it. The middle is the median column of
      the mask's top part, which a raised hand barely moves. */
  findPerson(): { x: number; top: number } | null {
    const { mask } = this;
    let top = -1;
    for (let y = 0; y < MASK_SIZE && top < 0; y += 2) {
      let count = 0;
      for (let x = 0; x < MASK_SIZE; x += 2) if (mask[y * MASK_SIZE + x] > 127) count += 1;
      if (count >= MASK_SIZE * 0.03) top = y;
    }
    if (top < 0) return null;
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
      const box = maskBox(this.video, this.reach);
      const inFrame = (value: number) => Math.min(1, Math.max(0, value));
      return { x: inFrame(((x + 1) / MASK_SIZE - box.left) / box.width), top: inFrame((top / MASK_SIZE - box.top) / box.height) };
    }
    return null;
  }

  /** Follows the room's light slowly, so the outline does not flicker with it. */
  private updateGain() {
    const now = performance.now();
    if (now - this.lightCheckedAt < LIGHT_CHECK_MS) return;
    this.lightCheckedAt = now;
    this.light.drawImage(this.video, 0, 0, LIGHT_SIZE, LIGHT_SIZE);
    const { data } = this.light.getImageData(0, 0, LIGHT_SIZE, LIGHT_SIZE);
    let sum = 0;
    for (let i = 0; i < data.length; i += 4) sum += data[i] + data[i + 1] + data[i + 2];
    const goal = Math.min(MAX_GAIN, Math.max(1, TARGET_BRIGHTNESS / Math.max(1, sum / (data.length * 0.75))));
    this.gain = this.gain === 0 ? goal : this.gain + (goal - this.gain) * 0.3;
  }

  private drawSample() {
    const { sampler, video } = this;
    const box = maskBox(video, this.reach);
    const draw = () => sampler.drawImage(video, box.left * MASK_SIZE, box.top * MASK_SIZE, box.width * MASK_SIZE, box.height * MASK_SIZE);
    sampler.fillStyle = "#000";
    sampler.fillRect(0, 0, MASK_SIZE, MASK_SIZE);
    draw();
    // Brightens by adding the frame to itself: canvas filters do not work in every Safari.
    sampler.globalCompositeOperation = "lighter";
    for (let extra = this.gain - 1; extra > 0.02; extra -= 1) {
      sampler.globalAlpha = Math.min(1, extra);
      draw();
    }
    sampler.globalAlpha = 1;
    sampler.globalCompositeOperation = "source-over";
  }

  /** Decides how much of an upright frame the next mask covers. Reaching higher happens at once, so a hand going up is
      never cut off; looking closer waits until the streamer has stayed low. */
  private updateReach() {
    let reach = 1;
    if (this.video.videoHeight > this.video.videoWidth) {
      const top = this.findPerson()?.top;
      const covered = 1 - this.reach;
      // Someone at the very top of what the model sees may continue above it.
      if (top !== undefined && (this.reach === 1 || top > covered + 0.02)) {
        reach = REACHES.find((option) => option >= 1 - top + HEADROOM) ?? 1;
      }
    }
    if (reach >= this.reach) {
      this.lowSince = null;
    } else {
      const now = performance.now();
      this.lowSince ??= now;
      if (now - this.lowSince < CLOSER_AFTER_MS) return;
      this.lowSince = null;
    }
    if (reach === this.reach) return;
    this.reach = reach;
    // The last mask covers another part of the frame and cannot be blended with the next one.
    this.hasMask = false;
  }

  private updateMask() {
    if (this.hasMask) this.updateReach();
    this.updateGain();
    this.drawSample();
    // VIDEO mode needs strictly increasing timestamps.
    this.lastTimestamp = Math.max(this.lastTimestamp + 1, performance.now());
    let usable = false;
    this.segmenter.segmentForVideo(this.sampler.canvas, this.lastTimestamp, (result) => {
      const current = result.confidenceMasks?.[0]?.getAsFloat32Array();
      if (!current || current.length !== this.smoothed.length) return;
      usable = true;
      for (let i = 0; i < current.length; i += 1) {
        const previous = this.smoothed[i];
        const steady = this.hasMask && Math.abs(current[i] - previous) < MOVEMENT;
        const value = steady ? current[i] * CURRENT_MASK_WEIGHT + previous * (1 - CURRENT_MASK_WEIGHT) : current[i];
        this.smoothed[i] = value;
        this.mask[i] = value * 255;
      }
      this.hasMask = true;
    });
    if (!usable) throw new Error("The person mask was not usable.");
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
      console.warn("[owner-camera] virtual background picture could not be loaded; trying again shortly");
      window.setTimeout(() => { if (this.imageKey === key) this.imageKey = null; }, IMAGE_RETRY_MS);
      return;
    }
    if (!this.destroyed && this.imageKey === key) this.compositor.setImage(image);
    image.close();
  }
}
