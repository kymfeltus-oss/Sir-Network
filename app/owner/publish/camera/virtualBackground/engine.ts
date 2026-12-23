import type { ImageSegmenter } from "@mediapipe/tasks-vision";
import { VirtualBackgroundCompositor, type BackgroundPlacement, type CameraCrop, type MaskBox, type Side } from "./compositor";
import { studioPictures, isFramed, usesPicture, type VirtualBackgroundSettings } from "./settings";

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
/** Slower than this on average, the detailed model would make the video stutter and the fast one takes over again. */
const MAX_DETAILED_MS = 32;
/** The first frames of a model include its set-up and say nothing about its speed. */
const WARM_UP_FRAMES = 15;
const SPEED_FRAMES = 45;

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
/** Lifts the shadows of that copy, so a dark headwrap or hair stands apart from a dark room at any brightness. */
const SHADOW_LIFT = 0.4;
/** What counts as part of a shape when separate shapes are told apart, 0-255. */
const SHAPE_LEVEL = 110;
/** The streamer's size in front of a studio: their shoulders fit the backrest and their head stays below its top. */
const SEATED_SCALE = 0.78;
/** At that size the camera picture ends below the top of the frame, and a head that reaches out of it would end in a
    straight line there. So the streamer is drawn at full size while they fill the camera to its top: after this long,
    so a passing hand does not do it, and until they have stayed clear of the top for a while. */
const FILL_AFTER_MS = 400;
const SEAT_AFTER_MS = 1_500;
/** Share of the camera's width that has to be the streamer at its top, and the room that counts as clear of it. */
const TOP_CONTACT = 0.03;
const TOP_CLEARANCE = 0.05;
/** Share of the remaining size change made in each frame. */
const SCALE_EASE = 0.12;
/** A little source-frame space kept above the detected head when horizontal centring would otherwise zoom too far. */
const STREAMER_HEADROOM = 0.04;
const NO_SIDE: Side = { top: 0, strength: 0 };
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

/** The camera crop keeps the streamer's bottom edge on the output bottom. Horizontal centring is capped when its zoom
    would put the detected head against the top edge, so the full head and body stay inside the foreground layer. */
function cameraCrop(personX: number, personTop: number, scale: number): CameraCrop {
  const reach = 0.5 - 0.5 / MAX_CENTER_ZOOM;
  const desiredShift = Math.min(reach, Math.max(-reach, personX - 0.5));
  const horizontalZoom = 1 / (1 - 2 * Math.abs(desiredShift));
  const safeTop = Math.max(0, personTop - STREAMER_HEADROOM);
  const headSafeZoom = 1 / Math.max(0.01, scale * (1 - safeTop));
  const zoom = Math.min(horizontalZoom, headSafeZoom);
  const reachableShift = 0.5 - 0.5 / zoom;
  const shift = Math.min(reachableShift, Math.max(-reachableShift, desiredShift));
  // The crop bottom is always the camera bottom; the scale transform then leaves the headroom above the cutout.
  return { centerX: 0.5 + shift, centerY: 1 - 0.5 / zoom, zoom };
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
  private readonly shapes = new Uint16Array(MASK_SIZE * MASK_SIZE);
  private readonly queue = new Int32Array(MASK_SIZE * MASK_SIZE);
  private readonly smoothed = new Float32Array(MASK_SIZE * MASK_SIZE);
  private hasMask = false;
  private readonly light: CanvasRenderingContext2D;
  /** 0 until the first look at the light. */
  private gain = 0;
  private reach = 1;
  private left: Side = { ...NO_SIDE };
  private right: Side = { ...NO_SIDE };
  private lowSince: number | null = null;
  /** Whether the streamer is drawn at full size, since when they have called for the other size, and the size now. */
  private fills = false;
  private fillChangeSince: number | null = null;
  private seatedScale = SEATED_SCALE;
  /** Frames the detailed model has done, and the time the measured ones took. */
  private detailedFrames = 0;
  private detailedMs = 0;
  private readonly loading = new AbortController();
  private lightCheckedAt = -LIGHT_CHECK_MS;
  private settings: VirtualBackgroundSettings;
  /** The latest choice. It differs from `settings` only while startCutout() is loading the person model for it. */
  private wanted: VirtualBackgroundSettings;
  private startingCutout = false;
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
    // The framed layout shows the whole camera and never downloads or runs a person model.
    const finder = isFramed(options.settings) ? null : await createFinder(FAST_MODEL_URL, ["GPU", "CPU"], false);
    let compositor: VirtualBackgroundCompositor | null = null;
    let engine: VirtualBackgroundEngine | null = null;
    try {
      compositor = new VirtualBackgroundCompositor();
      engine = new VirtualBackgroundEngine(finder, compositor, options);
      await engine.loadBackground();
      // The first picture is drawn before anyone gets the track, so it never opens on a black frame.
      engine.renderFrame();
      engine.start();
      if (finder) void engine.loadDetailedModel();
      return engine;
    } catch (error) {
      if (engine) engine.destroy();
      else {
        if (finder) closeFinder(finder);
        compositor?.destroy();
      }
      throw error;
    }
  }

  private constructor(
    private finder: PersonFinder | null,
    private readonly compositor: VirtualBackgroundCompositor,
    options: VirtualBackgroundEngineOptions,
  ) {
    this.video = options.video;
    this.settings = options.settings;
    this.wanted = options.settings;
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
    finder?.canvas.addEventListener("webglcontextlost", this.handleContextLost);
  }

  update(changes: { settings?: VirtualBackgroundSettings; customImage?: Blob | null; mirrorPreview?: boolean }) {
    if (changes.settings) {
      this.wanted = changes.settings;
      if (this.finder || isFramed(changes.settings)) this.settings = changes.settings;
      else void this.startCutout();
    }
    if (changes.customImage !== undefined) this.customImage = changes.customImage;
    if (changes.mirrorPreview !== undefined) this.mirrorPreview = changes.mirrorPreview;
    void this.loadBackground();
  }

  /** Leaves the framed layout for the first time. The framed picture stays up until the person model is here. */
  private async startCutout() {
    if (this.startingCutout) return;
    this.startingCutout = true;
    try {
      const finder = await createFinder(FAST_MODEL_URL, ["GPU", "CPU"], false);
      this.useFinder(finder);
      if (this.destroyed) return;
      this.settings = this.wanted;
      void this.loadBackground();
      void this.loadDetailedModel();
    } catch (error) {
      if (!isFramed(this.wanted)) this.fail(error instanceof Error ? error : new Error("The person model could not be loaded."));
    } finally {
      this.startingCutout = false;
    }
  }

  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    this.loading.abort();
    this.worker?.terminate();
    this.worker = null;
    if (this.timer !== null) window.clearInterval(this.timer);
    this.timer = null;
    this.compositor.canvas.removeEventListener("webglcontextlost", this.handleContextLost);
    this.finder?.canvas.removeEventListener("webglcontextlost", this.handleContextLost);
    this.track.stop();
    if (this.finder) closeFinder(this.finder);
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

  /** Moves up to the detailed model once it is here. Without a graphics processor it is far too slow, so then, or when
      it cannot be loaded, the fast one simply stays. */
  private async loadDetailedModel() {
    try {
      const response = await fetch(DETAILED_MODEL_URL, { signal: this.loading.signal });
      if (!response.ok) return;
      const model = new Uint8Array(await response.arrayBuffer());
      if (this.destroyed) return;
      this.useFinder(await createFinder(model, ["GPU"], true));
    } catch (error) {
      if (!this.destroyed) console.warn("[owner-camera] detailed person model unavailable; keeping the fast one", error);
    }
  }

  private useFinder(finder: PersonFinder) {
    if (this.destroyed) {
      closeFinder(finder);
      return;
    }
    const previous = this.finder;
    previous?.canvas.removeEventListener("webglcontextlost", this.handleContextLost);
    finder.canvas.addEventListener("webglcontextlost", this.handleContextLost);
    this.finder = finder;
    // The two models draw different outlines, which must not be averaged.
    this.hasMask = false;
    if (previous) closeFinder(previous);
  }

  /** Goes back to the fast model, once, when the detailed one cannot keep up with the video on this device. */
  private checkSpeed(ms: number) {
    this.detailedFrames += 1;
    if (this.detailedFrames <= WARM_UP_FRAMES || this.detailedFrames > WARM_UP_FRAMES + SPEED_FRAMES) return;
    this.detailedMs += ms;
    if (this.detailedFrames < WARM_UP_FRAMES + SPEED_FRAMES || this.detailedMs / SPEED_FRAMES <= MAX_DETAILED_MS) return;
    void createFinder(FAST_MODEL_URL, ["GPU", "CPU"], false).then((finder) => this.useFinder(finder), () => undefined);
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
    if (isFramed(settings)) {
      // The last mask is out of date by the time the cutout is chosen again.
      this.hasMask = false;
      compositor.composeFramed(pictures, settings.frameSize);
      compositor.copyTo(this.preview, 0);
      compositor.copyTo(this.output, 1);
      return;
    }
    this.updateMask();

    // Keep the model-resolution mask unblurred here. The compositor owns thresholding and the 1.5px
    // post-upscale erosion, while Studio Blur remains limited to the background layer.
    this.updateScale();
    const scale = useImage ? this.seatedScale : 1;
    compositor.prepare(this.mask, MASK_SIZE, maskBox(video, this.reach), !useImage);
    compositor.compose(pictures, {
      crop: cameraCrop(settings.personX, settings.personTop, scale),
      scale,
      left: useImage ? this.left : NO_SIDE,
      right: useImage ? this.right : NO_SIDE,
    });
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

  /** Seated smaller than the frame, a shoulder that runs out of the camera picture would end in a straight line. This
      finds where that happens, smoothly, so the corner can be rounded. */
  private updateSides() {
    const box = maskBox(this.video, this.reach);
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

  /** Eases between the seated size and full size; see FILL_AFTER_MS. */
  private updateScale() {
    const box = maskBox(this.video, this.reach);
    const first = Math.round(box.top * MASK_SIZE);
    // While the model is shown only the lower part of an upright frame, nobody is near its top.
    const depth = Math.max(2, Math.round((this.fills ? TOP_CLEARANCE : 0) * box.height * MASK_SIZE));
    let touching = false;
    for (let y = first; first >= 0 && y < first + depth && !touching; y += 1) {
      let count = 0;
      for (let x = 0; x < MASK_SIZE; x += 1) if (this.mask[y * MASK_SIZE + x] >= SHAPE_LEVEL) count += 1;
      touching = count >= box.width * MASK_SIZE * TOP_CONTACT;
    }
    if (touching === this.fills) {
      this.fillChangeSince = null;
    } else {
      const now = performance.now();
      this.fillChangeSince ??= now;
      if (now - this.fillChangeSince >= (touching ? FILL_AFTER_MS : SEAT_AFTER_MS)) {
        this.fills = touching;
        this.fillChangeSince = null;
      }
    }
    this.seatedScale += ((this.fills ? 1 : SEATED_SCALE) - this.seatedScale) * SCALE_EASE;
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
    if (!this.finder) throw new Error("The person model is not loaded.");
    if (this.hasMask) this.updateReach();
    this.updateGain();
    this.drawSample();
    // VIDEO mode needs strictly increasing timestamps.
    this.lastTimestamp = Math.max(this.lastTimestamp + 1, performance.now());
    let usable = false;
    const { segmenter, detailed } = this.finder;
    const startedAt = performance.now();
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
    if (detailed) this.checkSpeed(performance.now() - startedAt);
    this.keepLargestShape();
    this.updateSides();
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
