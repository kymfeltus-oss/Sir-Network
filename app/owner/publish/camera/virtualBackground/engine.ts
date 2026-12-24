import type { ImageSegmenter } from "@mediapipe/tasks-vision";
import { VirtualBackgroundCompositor, type BackgroundPlacement, type MaskBox, type Side } from "./compositor";
import { FrameClock, LoadGovernor } from "../frameClock";
import { studioPictures, usesPicture, type VirtualBackgroundSettings } from "./settings";

/* The owner camera's virtual background, entirely in this browser: MediaPipe finds the streamer in each camera frame,
   the compositor puts them over the chosen background, and the canvas becomes the video track that is published.
   The engine exists only while a background is on; Off publishes the camera's own track. */

// Same pinned library and hosts as app/live/overlay/faceTracker.ts (allowed by the policy in proxy.ts).
const MEDIAPIPE_VERSION = "1.5.0";
const WASM_BASE = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MEDIAPIPE_VERSION}/wasm`;
const MODELS = "https://storage.googleapis.com/mediapipe-models/image_segmenter";
/** Small and quick: the background opens with it, and slow devices stay on it. */
const FAST_MODEL_URL = `${MODELS}/selfie_segmenter/float16/1/selfie_segmenter.tflite`;
/** Knows hair, skin and clothes apart from the room, so lamps and walls behind the streamer are left out. 16 MB, so it
    loads while the fast one is already working. */
const DETAILED_MODEL_URL = `${MODELS}/selfie_multiclass_256x256/float32/1/selfie_multiclass_256x256.tflite`;
/** The detailed model is only fetched once the fast one leaves this much room, so a slow phone never downloads 16 MB, or
    sets the model up, in the middle of a live it can barely carry. */
const ROOM_FOR_DETAILED_MS = 16;

/** What the background gives up, step by step, when the device cannot keep up: first the detailed model, then pictures
    per second, then sharpness. The live's own connections are never what waits. */
const STEPS = [{ fps: 30, scale: 1 }, { fps: 24, scale: 1 }, { fps: 20, scale: 0.75 }, { fps: 15, scale: 0.5 }] as const;
const FPS = STEPS[0].fps;
/** Rest after each picture, as a share of its cost; the background never takes more than about 60% of the page. */
const REST_SHARE = 0.65;
/** The model's own input size: feeding it directly keeps the mask read-back tiny. */
const MASK_SIZE = 256;
const CURRENT_MASK_WEIGHT = 0.85;
/** A mask pixel that changes by more than this is movement, not flicker, and is taken as it is: averaging it with the
    last frame would leave a trail of the real room behind the streamer. */
const MOVEMENT = 0.18;
const IMAGE_RETRY_MS = 3_000;
/** The model loses hands, dark hair and clothes in a dim room, so it is shown a brighter copy. Viewers never see it. */
const TARGET_BRIGHTNESS = 95;
const MAX_GAIN = 3;
/** Lifts the shadows of that copy, so a dark headwrap or hair stands apart from a dark room at any brightness. */
const SHADOW_LIFT = 0.4;
/** What counts as part of a shape when separate shapes are told apart, 0-255. */
const SHAPE_LEVEL = 110;
const LIGHT_CHECK_MS = 500;
const LIGHT_SIZE = 16;
/** The streamer's size in front of a studio: shoulders in the chair, head below the logos. Fixed, so it never zooms. */
const SEATED_SCALE = 0.84;
/** Upright video only: how much of the frame's height, from the bottom, the model may be shown. Less height leaves more
    of its fixed input for the width, which is what separates a raised arm from a face. Below 0.85 it starts to lose
    hands, as it has less of the body to go by. */
const REACHES = [0.85, 1];
/** Room kept above the streamer, and how long they must stay lower before the model looks closer again. */
const HEADROOM = 0.12;
const CLOSER_AFTER_MS = 1_000;
/** Frames in a row that could not be processed. */
const MAX_FAILED_FRAMES = 30;

/** Which model finds the streamer: the detailed one ("best"), or the fast one while that loads, because this device is
    too slow for it, or because it could not be loaded. */
export type FinderStatus = "loading" | "best" | "slow" | "unavailable";

export type BackgroundLoad = { step: number; fps: number; struggling: boolean; ms: number };

type PersonFinder = { segmenter: ImageSegmenter; canvas: HTMLCanvasElement; detailed: boolean };

async function createFinder(model: string | Uint8Array, delegates: Array<"GPU" | "CPU">, detailed: boolean): Promise<PersonFinder> {
  const { FilesetResolver, ImageSegmenter } = await import("@mediapipe/tasks-vision");
  const fileset = await FilesetResolver.forVisionTasks(WASM_BASE);
  let lastError: unknown = null;
  for (const delegate of delegates) {
    const canvas = document.createElement("canvas");
    try {
      const segmenter = await ImageSegmenter.createFromOptions(fileset, {
        baseOptions: { ...(typeof model === "string" ? { modelAssetPath: model } : { modelAssetBuffer: model }), delegate },
        canvas,
        runningMode: "VIDEO",
        outputConfidenceMasks: true,
        outputCategoryMask: false,
      });
      return { segmenter, canvas, detailed };
    } catch (error) {
      releaseContext(canvas);
      lastError = error;
    }
  }
  throw lastError;
}

function releaseContext(canvas: HTMLCanvasElement) {
  canvas.getContext("webgl2")?.getExtension("WEBGL_lose_context")?.loseContext();
}

function closeFinder({ segmenter, canvas }: PersonFinder) {
  try {
    segmenter.close();
  } catch {
    // Already torn down with its WebGL context.
  }
  releaseContext(canvas);
}

async function fetchImage(url: string): Promise<ImageBitmap | null> {
  try {
    const response = await fetch(url);
    return response.ok ? await createImageBitmap(await response.blob()) : null;
  } catch {
    return null;
  }
}

/** The camera frame inside the model's square input, undistorted: squashed people lose parts of themselves. It stands
    on the bottom edge, as the streamer does in the picture. A reach below 1 leaves out the top of an upright frame. */
function maskBox(frame: { width: number; height: number }, reach: number): MaskBox {
  const side = Math.max(frame.width, frame.height * reach);
  const width = frame.width / side;
  const height = frame.height / side;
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
  /** Another model has taken over, or the detailed one will not come. `ms` is what a mask took when that decided it. */
  onFinder: (status: FinderStatus, ms?: number) => void;
  /** How far the background has stepped down to keep the live going; `struggling` when even the last step is too much. */
  onLoad?: (load: BackgroundLoad) => void;
  /** The engine can no longer produce pictures; the caller has to publish something else. */
  onFailure: (error: Error) => void;
};

export class VirtualBackgroundEngine {
  readonly track: MediaStreamTrack;
  private readonly video: HTMLVideoElement;
  private readonly preview: CanvasRenderingContext2D;
  private readonly output: CanvasRenderingContext2D;
  private readonly onFailure: (error: Error) => void;
  private readonly onFinder: VirtualBackgroundEngineOptions["onFinder"];
  private readonly onLoad: NonNullable<VirtualBackgroundEngineOptions["onLoad"]>;
  private readonly governor = new LoadGovernor(STEPS.map((step) => step.fps));
  private struggling = false;
  /** One still picture of the camera per frame. The video moves on by itself, so reading it twice would put the outline
      of one moment on the picture of another, and the real room would show beside a moving streamer. */
  private readonly frame: CanvasRenderingContext2D;
  /** Where the streamer leaves the camera picture sideways; see updateSides(). */
  private readonly left: Side = { top: 0, strength: 0 };
  private readonly right: Side = { top: 0, strength: 0 };
  private readonly sampler: CanvasRenderingContext2D;
  private readonly mask = new Uint8Array(MASK_SIZE * MASK_SIZE);
  private readonly shapes = new Uint16Array(MASK_SIZE * MASK_SIZE);
  private readonly queue = new Int32Array(MASK_SIZE * MASK_SIZE);
  private readonly smoothed = new Float32Array(MASK_SIZE * MASK_SIZE);
  private hasMask = false;
  private readonly light: CanvasRenderingContext2D;
  /** 0 until the first look at the light. */
  private gain = 0;
  private reach = 1;
  private lowSince: number | null = null;
  /** Whether the detailed model may still take over: not asked for yet, on its way or at work, or given up for good. */
  private detailed: "waiting" | "loading" | "given-up" = "waiting";
  private readonly loading = new AbortController();
  private lightCheckedAt = -LIGHT_CHECK_MS;
  private settings: VirtualBackgroundSettings;
  private customImage: Blob | null;
  private mirrorPreview: boolean;
  private imageKey: unknown = null;
  private clock: FrameClock | null = null;
  private lastTimestamp = 0;
  private failedFrames = 0;
  private destroyed = false;

  static async create(options: VirtualBackgroundEngineOptions): Promise<VirtualBackgroundEngine> {
    const finder = await createFinder(FAST_MODEL_URL, ["GPU", "CPU"], false);
    let compositor: VirtualBackgroundCompositor | null = null;
    let engine: VirtualBackgroundEngine | null = null;
    try {
      compositor = new VirtualBackgroundCompositor();
      engine = new VirtualBackgroundEngine(finder, compositor, options);
      await engine.loadBackground();
      // The first picture is drawn before anyone gets the track, so it never opens on a black frame.
      engine.renderFrame();
      engine.start();
      return engine;
    } catch (error) {
      if (engine) engine.destroy();
      else {
        closeFinder(finder);
        compositor?.destroy();
      }
      throw error;
    }
  }

  private constructor(
    private finder: PersonFinder,
    private readonly compositor: VirtualBackgroundCompositor,
    options: VirtualBackgroundEngineOptions,
  ) {
    this.video = options.video;
    this.settings = options.settings;
    this.customImage = options.customImage;
    this.mirrorPreview = options.mirrorPreview;
    this.onFailure = options.onFailure;
    this.onFinder = options.onFinder;
    this.onLoad = options.onLoad ?? (() => undefined);
    const frameContext = document.createElement("canvas").getContext("2d", { alpha: false });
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
    if (!frameContext || !lightContext || !samplerContext || !previewContext || !outputContext) throw new Error("This browser could not open a canvas.");
    this.frame = frameContext;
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
    finder.canvas.addEventListener("webglcontextlost", this.handleContextLost);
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
    this.loading.abort();
    this.clock?.stop();
    this.clock = null;
    this.compositor.canvas.removeEventListener("webglcontextlost", this.handleContextLost);
    this.finder.canvas.removeEventListener("webglcontextlost", this.handleContextLost);
    this.track.stop();
    closeFinder(this.finder);
    this.compositor.destroy();
    this.sampler.canvas.width = 1;
    this.frame.canvas.width = 1;
    this.frame.canvas.height = 1;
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

  /** Moves up to the detailed model once it is here. Without a graphics processor it is far too slow, so then, or when
      it cannot be loaded, the fast one simply stays. */
  private async loadDetailedModel() {
    try {
      const response = await fetch(DETAILED_MODEL_URL, { signal: this.loading.signal });
      if (!response.ok) throw new Error(`The model answered ${response.status}.`);
      const model = new Uint8Array(await response.arrayBuffer());
      if (this.destroyed || this.detailed === "given-up") return;
      const finder = await createFinder(model, ["GPU"], true);
      if (this.detailed !== "loading") {
        closeFinder(finder);
        return;
      }
      this.useFinder(finder);
      if (!this.destroyed) this.onFinder("best");
    } catch (error) {
      if (this.destroyed || this.detailed === "given-up") return;
      console.warn("[owner-camera] detailed person model unavailable; keeping the fast one", error);
      this.onFinder("unavailable");
    }
  }

  private useFinder(finder: PersonFinder) {
    if (this.destroyed) {
      closeFinder(finder);
      return;
    }
    const previous = this.finder;
    previous.canvas.removeEventListener("webglcontextlost", this.handleContextLost);
    finder.canvas.addEventListener("webglcontextlost", this.handleContextLost);
    this.finder = finder;
    // The two models draw different outlines, which must not be averaged.
    this.hasMask = false;
    this.governor.restart();
    closeFinder(previous);
  }

  /** Stays with the fast model for good on this device, or goes back to it. */
  private giveUpDetailed(ms: number) {
    if (this.detailed === "given-up") return;
    this.detailed = "given-up";
    this.loading.abort();
    this.onFinder("slow", Math.round(ms));
    if (!this.finder.detailed) return;
    void createFinder(FAST_MODEL_URL, ["GPU", "CPU"], false).then((finder) => this.useFinder(finder), () => undefined);
  }

  private start() {
    this.clock = new FrameClock({ draw: (lateMs) => this.draw(lateMs), frameMs: () => this.governor.frameMs, restShare: REST_SHARE });
  }

  private draw(lateMs: number) {
    if (this.destroyed) return;
    const startedAt = performance.now();
    try {
      this.renderFrame();
      this.failedFrames = 0;
    } catch (error) {
      this.failedFrames += 1;
      if (this.failedFrames >= MAX_FAILED_FRAMES) this.fail(error instanceof Error ? error : new Error("The virtual background stopped."));
      return;
    }
    const now = performance.now();
    const change = this.governor.record(now - startedAt, lateMs, now);
    const { averageMs, level, struggling } = this.governor;
    if (change === "lower") this.giveUpDetailed(averageMs);
    else if (this.detailed === "waiting" && averageMs > 0) {
      if (averageMs <= ROOM_FOR_DETAILED_MS) {
        this.detailed = "loading";
        void this.loadDetailedModel();
      } else this.giveUpDetailed(averageMs);
    }
    if (!change && struggling === this.struggling) return;
    this.struggling = struggling;
    this.onLoad({ step: level, fps: STEPS[level].fps, struggling, ms: Math.round(averageMs) });
  }

  private renderFrame() {
    const { video, settings, compositor } = this;
    if (video.readyState < 2 || !video.videoWidth || !video.videoHeight) return;
    this.takeFrame();
    // Rotating a phone turns the camera frame; the studio picture follows.
    void this.loadBackground();
    compositor.capture(this.frame.canvas);

    // The picture's place depends only on the settings, never on where the streamer is.
    const useImage = usesPicture(settings.mode) && compositor.hasImage;
    const placement = (mirrored: boolean): BackgroundPlacement | null => useImage ? {
      offsetX: mirrored ? -settings.offsetX : settings.offsetX,
      offsetY: settings.offsetY,
      zoom: settings.zoom,
    } : null;

    // The preview shows the streamer as in a mirror, but never the background: its sign stays readable. Viewers get
    // the unmirrored camera, so there the shift is flipped and the chair stays behind the same shoulders.
    const pictures = [
      { mirrorStreamer: this.mirrorPreview, placement: placement(false) },
      { mirrorStreamer: false, placement: placement(this.mirrorPreview) },
    ] as const;
    this.updateMask();
    this.updateSides();

    // Keep the model-resolution mask unblurred here. The compositor owns thresholding and the
    // post-upscale erosion, while Studio Blur remains limited to the background layer.
    compositor.prepare(this.mask, MASK_SIZE, maskBox(this.frame.canvas, this.reach), !useImage);
    // Studio Blur shows the real room, where a smaller streamer would stand in front of their own outline.
    const scale = useImage && settings.mode !== "custom" ? SEATED_SCALE : 1;
    compositor.compose(pictures, { scale, left: this.left, right: this.right });
    // Always the camera's own size, so a step down never changes the shape of what viewers and recordings get.
    const size = { width: video.videoWidth, height: video.videoHeight };
    compositor.copyTo(this.preview, 0, size);
    compositor.copyTo(this.output, 1, size);
  }

  /** Seated smaller than the frame, a shoulder that runs out of the camera picture would end in a straight line. This
      finds where that happens, smoothly, so the corner can be rounded. */
  private updateSides() {
    const box = maskBox(this.frame.canvas, this.reach);
    const update = (side: Side, column: number) => {
      let row = MASK_SIZE - 1;
      while (row >= 0 && this.mask[row * MASK_SIZE + column] >= SHAPE_LEVEL) row -= 1;
      const top = ((row + 1) / MASK_SIZE - box.top) / box.height;
      const leaves = top < 0.95;
      if (leaves) side.top = side.strength === 0 ? top : side.top + (top - side.top) * 0.3;
      side.strength = Math.min(1, Math.max(0, side.strength + (leaves ? 0.12 : -0.12)));
    };
    update(this.left, Math.min(MASK_SIZE - 1, Math.ceil(box.left * MASK_SIZE) + 1));
    update(this.right, Math.max(0, Math.floor((box.left + box.width) * MASK_SIZE) - 2));
  }

  private takeFrame() {
    const { video, frame } = this;
    const { canvas } = frame;
    const { scale } = STEPS[this.governor.level];
    const width = Math.round((video.videoWidth * scale) / 2) * 2;
    const height = Math.round((video.videoHeight * scale) / 2) * 2;
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    frame.drawImage(video, 0, 0, canvas.width, canvas.height);
  }

  /** The top of the head in the camera frame, 0-1, or undefined when nobody is in it. */
  private findTop(): number | undefined {
    const { mask } = this;
    let top = -1;
    for (let y = 0; y < MASK_SIZE && top < 0; y += 2) {
      let count = 0;
      for (let x = 0; x < MASK_SIZE; x += 2) if (mask[y * MASK_SIZE + x] > 127) count += 1;
      if (count >= MASK_SIZE * 0.03) top = y;
    }
    if (top < 0) return undefined;
    const box = maskBox(this.frame.canvas, this.reach);
    return Math.min(1, Math.max(0, (top / MASK_SIZE - box.top) / box.height));
  }

  /** Follows the room's light slowly, so the outline does not flicker with it. */
  private updateGain() {
    const now = performance.now();
    if (now - this.lightCheckedAt < LIGHT_CHECK_MS) return;
    this.lightCheckedAt = now;
    this.light.drawImage(this.frame.canvas, 0, 0, LIGHT_SIZE, LIGHT_SIZE);
    const { data } = this.light.getImageData(0, 0, LIGHT_SIZE, LIGHT_SIZE);
    let sum = 0;
    for (let i = 0; i < data.length; i += 4) sum += data[i] + data[i + 1] + data[i + 2];
    const goal = Math.min(MAX_GAIN, Math.max(1, TARGET_BRIGHTNESS / Math.max(1, sum / (data.length * 0.75))));
    this.gain = this.gain === 0 ? goal : this.gain + (goal - this.gain) * 0.3;
  }

  private drawSample() {
    const { sampler } = this;
    const frame = this.frame.canvas;
    const box = maskBox(frame, this.reach);
    const draw = () => sampler.drawImage(frame, box.left * MASK_SIZE, box.top * MASK_SIZE, box.width * MASK_SIZE, box.height * MASK_SIZE);
    sampler.fillStyle = "#000";
    sampler.fillRect(0, 0, MASK_SIZE, MASK_SIZE);
    draw();
    // Brightens by adding the frame to itself: canvas filters do not work in every Safari.
    sampler.globalCompositeOperation = "lighter";
    for (let extra = this.gain - 1; extra > 0.02; extra -= 1) {
      sampler.globalAlpha = Math.min(1, extra);
      draw();
    }
    sampler.globalCompositeOperation = "screen";
    sampler.globalAlpha = SHADOW_LIFT;
    sampler.drawImage(sampler.canvas, 0, 0);
    sampler.globalAlpha = 1;
    sampler.globalCompositeOperation = "source-over";
  }

  /** Removes everything that does not touch the streamer: things in the room the model took for a person. */
  private keepLargestShape() {
    const { mask, shapes, queue } = this;
    shapes.fill(0);
    let shape = 0;
    let largest = 0;
    let largestSize = 0;
    for (let start = 0; start < mask.length; start += 1) {
      if (shapes[start] !== 0 || mask[start] < SHAPE_LEVEL) continue;
      shape += 1;
      shapes[start] = shape;
      queue[0] = start;
      let size = 1;
      const add = (next: number) => {
        if (shapes[next] !== 0 || mask[next] < SHAPE_LEVEL) return;
        shapes[next] = shape;
        queue[size] = next;
        size += 1;
      };
      for (let done = 0; done < size; done += 1) {
        const at = queue[done];
        const x = at % MASK_SIZE;
        if (x > 0) add(at - 1);
        if (x < MASK_SIZE - 1) add(at + 1);
        if (at >= MASK_SIZE) add(at - MASK_SIZE);
        if (at < mask.length - MASK_SIZE) add(at + MASK_SIZE);
      }
      if (size > largestSize) {
        largest = shape;
        largestSize = size;
      }
    }
    for (let i = 0; i < mask.length; i += 1) if (shapes[i] !== 0 && shapes[i] !== largest) mask[i] = 0;
  }

  /** Decides how much of an upright frame the next mask covers. Reaching higher happens at once, so a hand going up is
      never cut off; looking closer waits until the streamer has stayed low. */
  private updateReach() {
    let reach = 1;
    if (this.frame.canvas.height > this.frame.canvas.width) {
      const top = this.findTop();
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
    const { segmenter, detailed } = this.finder;
    segmenter.segmentForVideo(this.sampler.canvas, this.lastTimestamp, (result) => {
      const current = result.confidenceMasks?.[0]?.getAsFloat32Array();
      if (!current || current.length !== this.smoothed.length) return;
      usable = true;
      // The detailed model's first mask is the room; everything else is the streamer.
      if (detailed) for (let i = 0; i < current.length; i += 1) current[i] = 1 - current[i];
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
    this.keepLargestShape();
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
