import type { VideoSample } from "mediabunny";
import { TEASER_MS } from "./moments";
import { liveFile, type SavedLive } from "./store";

/* Cuts a short vertical video out of a saved live, on this device: always MP4 (H.264 with AAC), which every social app takes. */

/** Phones that cannot encode the first size get the second. */
const SIZES = [{ width: 1080, height: 1920 }, { width: 720, height: 1280 }];
const VIDEO_BITS = 6_000_000;
const AUDIO_BITS = 128_000;
const FPS = 30;
const BADGE = "Watch on SIR. NETWORK";

/** A problem worded for the streamer, unlike the ones browsers raise. */
export class TeaserError extends Error {}

type Canvas = { canvas: HTMLCanvasElement; context: CanvasRenderingContext2D };

function makeCanvas(width: number, height: number): Canvas {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d", { alpha: false });
  if (!context) throw new TeaserError("This browser cannot make a teaser.");
  context.imageSmoothingQuality = "high";
  return { canvas, context };
}

/** Was anyone else on stage then? Lives saved before this was noted count as yes, so nobody is cut off. */
function hasGuests(live: SavedLive, atMs: number) {
  if (!live.stage) return true;
  let guests = 0;
  for (const change of live.stage) if (change.at <= atMs) guests = change.guests;
  return guests > 0;
}

/** Draws one vertical picture: filled by the streamer alone, or the whole stage over a blurred copy of itself. */
function painter({ canvas, context }: Canvas) {
  const { width, height } = canvas;
  // Shrinking and enlarging blurs in every browser; canvas filters do not work in Safari.
  const small = makeCanvas(27, 48);
  const middle = makeCanvas(108, 192);
  return (sample: VideoSample, whole: boolean) => {
    if (whole) {
      sample.drawWithFit(small.context, { fit: "cover" });
      middle.context.drawImage(small.canvas, 0, 0, 108, 192);
      context.drawImage(middle.canvas, 0, 0, width, height);
      context.fillStyle = "rgba(0,0,0,.45)";
      context.fillRect(0, 0, width, height);
      const scale = Math.min(width / sample.displayWidth, height / sample.displayHeight);
      const w = sample.displayWidth * scale;
      const h = sample.displayHeight * scale;
      sample.draw(context, (width - w) / 2, (height - h) / 2, w, h);
    } else {
      sample.drawWithFit(context, { fit: "cover" });
    }
    drawBadge(context, width, height);
  };
}

/** Below the top strip that Reels, TikTok and Shorts cover with their own buttons. */
function drawBadge(context: CanvasRenderingContext2D, width: number, height: number) {
  const unit = width / 1080;
  const x = 48 * unit;
  const y = height * 0.13;
  const tall = 68 * unit;
  context.font = `bold ${34 * unit}px Arial, sans-serif`;
  const wide = context.measureText(BADGE).width + 92 * unit;
  context.fillStyle = "rgba(0,0,0,.6)";
  context.beginPath();
  context.roundRect(x, y, wide, tall, tall / 2);
  context.fill();
  context.fillStyle = "#ff1464";
  context.beginPath();
  context.arc(x + 36 * unit, y + tall / 2, 9 * unit, 0, Math.PI * 2);
  context.fill();
  context.fillStyle = "#fff";
  context.textBaseline = "middle";
  context.fillText(BADGE, x + 60 * unit, y + tall / 2 + 2 * unit);
}

export type TeaserPreview = { draw: (canvas: HTMLCanvasElement, atMs: number) => Promise<void>; close: () => void };

/** Shows how the teaser will look at a given moment, without making it. */
export async function openPreview(live: SavedLive): Promise<TeaserPreview> {
  const { ALL_FORMATS, BlobSource, Input, VideoSampleSink } = await import("mediabunny");
  const input = new Input({ formats: ALL_FORMATS, source: new BlobSource(await liveFile(live)) });
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track || !await track.canDecode()) throw new Error("This recording cannot be previewed here.");
    const sink = new VideoSampleSink(track);
    const page = makeCanvas(360, 640);
    const paint = painter(page);
    return {
      draw: async (canvas, atMs) => {
        const sample = await sink.getSample(Math.max(atMs / 1000, await track.getFirstTimestamp()));
        if (!sample) return;
        try { paint(sample, hasGuests(live, atMs)); } finally { sample.close(); }
        canvas.width = page.canvas.width;
        canvas.height = page.canvas.height;
        canvas.getContext("2d")?.drawImage(page.canvas, 0, 0);
      },
      close: () => input.dispose(),
    };
  } catch (error) {
    input.dispose();
    throw error;
  }
}

export const teaserName = (live: SavedLive) => {
  const date = new Date(live.startedAt);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `sir-teaser-${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}.mp4`;
};

export async function makeTeaser(live: SavedLive, startMs: number, onProgress: (percent: number) => void, signal: AbortSignal): Promise<File> {
  const { ALL_FORMATS, BlobSource, BufferTarget, Conversion, Input, Mp4OutputFormat, Output, Quality, canEncodeAudio, canEncodeVideo } = await import("mediabunny");
  const unsupported = "This browser cannot make an MP4 teaser. Try the latest Chrome, Edge or Safari.";
  let size: (typeof SIZES)[number] | undefined;
  for (const option of SIZES) if (await canEncodeVideo("avc", { ...option, quality: new Quality(VIDEO_BITS) })) { size = option; break; }
  if (!size) throw new TeaserError(unsupported);
  // AAC sound is copied as it is, so Safari versions without a sound encoder work too.
  const copySound = live.mime.includes("mp4");
  if (!copySound && (typeof AudioEncoder === "undefined" || !await canEncodeAudio("aac"))) throw new TeaserError(unsupported);

  const input = new Input({ formats: ALL_FORMATS, source: new BlobSource(await liveFile(live)) });
  try {
    const page = makeCanvas(size.width, size.height);
    const paint = painter(page);
    const target = new BufferTarget();
    const conversion = await Conversion.init({
      input,
      output: new Output({ format: new Mp4OutputFormat({ fastStart: "in-memory" }), target }),
      trim: { start: startMs / 1000, end: (startMs + TEASER_MS) / 1000 },
      video: {
        codec: "avc",
        quality: new Quality(VIDEO_BITS),
        frameRate: FPS,
        processedWidth: size.width,
        processedHeight: size.height,
        process: (sample) => { paint(sample, hasGuests(live, startMs + sample.timestamp * 1000)); return page.canvas; },
      },
      audio: { codec: "aac", ...(copySound ? {} : { quality: new Quality(AUDIO_BITS) }) },
      showWarnings: false,
    });
    // A silent or missing picture is worse than no teaser.
    if (!conversion.isValid || conversion.discardedTracks.length) throw new TeaserError(unsupported);
    conversion.onProgress = (progress) => onProgress(Math.round(progress * 100));
    const cancel = () => void conversion.cancel();
    signal.throwIfAborted();
    signal.addEventListener("abort", cancel);
    try { await conversion.execute(); } finally { signal.removeEventListener("abort", cancel); }
    signal.throwIfAborted();
    if (!target.buffer) throw new TeaserError("The teaser came out empty. Try again.");
    return new File([target.buffer], teaserName(live), { type: "video/mp4" });
  } finally {
    input.dispose();
  }
}
