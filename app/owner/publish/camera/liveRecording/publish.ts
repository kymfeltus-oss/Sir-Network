import { RECORDING_TYPES, recordingPathname, type RecordingExtension } from "@/lib/live/recording-url";
import { liveFile, putLive, type SavedLive } from "./store";

/* From a live saved on this device to a video in the library: tidy the file, upload it, publish it. */

export type PublishStep = { stage: "preparing" | "uploading" | "publishing"; percent: number };
type Report = (step: PublishStep) => void;

const extensionOf = (mime: string): RecordingExtension => mime.includes("mp4") ? "mp4" : "webm";

export function clock(ms: number) {
  const total = Math.max(0, Math.round(ms / 1000));
  const parts = [Math.floor(total / 3600), Math.floor((total % 3600) / 60), total % 60];
  return (parts[0] ? parts : parts.slice(1)).map((part, index) => index ? String(part).padStart(2, "0") : String(part)).join(":");
}

export const megabytes = (bytes: number) => bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(bytes / 1e6))} MB`;

export const fileName = (live: SavedLive) => {
  const date = new Date(live.startedAt);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `sir-live-${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}.${extensionOf(live.mime)}`;
};

const LEFTOVER_MS = 60 * 60_000;

/** Temporary files from a page that was closed before it could delete them. */
async function removeLeftovers(folder: FileSystemDirectoryHandle) {
  try {
    const entries = (folder as unknown as { values(): AsyncIterable<FileSystemHandle> }).values();
    for await (const entry of entries) {
      if (entry.kind !== "file" || !entry.name.startsWith("sir-tidy-")) continue;
      const file = await (entry as FileSystemFileHandle).getFile();
      if (Date.now() - file.lastModified > LEFTOVER_MS) await folder.removeEntry(entry.name);
    }
  } catch { /* Another tab may be using one; the next time will do. */ }
}

/** Recorders write a file for playing from the start only. This rewrites its index, without touching the picture or
    sound, so players show its length and can skip around. The result goes to a temporary file on this device. */
export async function tidyVideo(source: Blob, onProgress?: (percent: number) => void, signal?: AbortSignal): Promise<{ file: Blob; discard: () => Promise<void> }> {
  const { ALL_FORMATS, BlobSource, Conversion, Input, Mp4OutputFormat, Output, StreamTarget, WebMOutputFormat } = await import("mediabunny");
  const folder = await navigator.storage.getDirectory();
  await removeLeftovers(folder);
  const name = `sir-tidy-${crypto.randomUUID()}`;
  const handle = await folder.getFileHandle(name, { create: true });
  const discard = () => folder.removeEntry(name).catch(() => undefined);
  try {
    const writable = await handle.createWritable();
    const conversion = await Conversion.init({
      input: new Input({ formats: ALL_FORMATS, source: new BlobSource(source) }),
      output: new Output({ format: source.type.includes("mp4") ? new Mp4OutputFormat({ fastStart: false }) : new WebMOutputFormat(), target: new StreamTarget(writable as unknown as WritableStream, { chunked: true }) }),
    });
    if (!conversion.isValid) throw new Error("This recording could not be prepared.");
    conversion.onProgress = (progress) => onProgress?.(Math.round(progress * 100));
    const cancel = () => void conversion.cancel();
    signal?.addEventListener("abort", cancel);
    try { await conversion.execute(); } finally { signal?.removeEventListener("abort", cancel); }
    signal?.throwIfAborted();
    return { file: new Blob([await handle.getFile()], { type: source.type }), discard };
  } catch (error) {
    await discard();
    throw error;
  }
}

/** The tidied file, or the recording as it is when this browser cannot tidy it. */
export async function finishedFile(live: SavedLive, onProgress?: (percent: number) => void, signal?: AbortSignal) {
  const source = await liveFile(live);
  try {
    return await tidyVideo(source, onProgress, signal);
  } catch (error) {
    if (signal?.aborted) throw error;
    console.warn("The recording is used as it was saved:", error);
    return { file: source, discard: async () => undefined };
  }
}

export async function uploadVideo(id: string, file: Blob, onProgress?: (percent: number) => void, signal?: AbortSignal) {
  const extension = extensionOf(file.type);
  const { upload } = await import("@vercel/blob/client");
  await upload(recordingPathname(id, extension), file, {
    access: "private",
    handleUploadUrl: "/api/owner/recordings/upload",
    contentType: RECORDING_TYPES[extension],
    multipart: true,
    abortSignal: signal,
    onUploadProgress: ({ percentage }) => onProgress?.(Math.round(percentage)),
  });
  return extension;
}

/** Tells the site about an uploaded video. With `title`, publishes it to the library too. */
export async function registerVideo(id: string, extension: RecordingExtension, details: { title?: string; minTierRank?: number; durationLabel?: string; thumbnail?: Blob | null } = {}) {
  const form = new FormData();
  form.set("id", id);
  form.set("extension", extension);
  form.set("minTierRank", String(details.minTierRank ?? 0));
  if (details.title) form.set("title", details.title);
  if (details.durationLabel) form.set("durationLabel", details.durationLabel);
  if (details.thumbnail?.size) form.set("thumbnail", new File([details.thumbnail], "live.jpg", { type: "image/jpeg" }));
  const response = await fetch("/api/owner/recordings", { method: "POST", credentials: "include", body: form });
  const body = await response.json().catch(() => ({})) as { url?: string; item?: { id: number }; error?: string; detail?: string };
  if (!response.ok || !body.url) throw new Error(body.error || body.detail || "The video uploaded but could not be added. Try again.");
  return { url: body.url, item: body.item };
}

/** With `saveCopy`, the same finished file also goes to this device's downloads. */
export async function publishLive(live: SavedLive, details: { title: string; minTierRank: number }, report: Report, signal: AbortSignal, saveCopy = false) {
  if (!live.uploaded) {
    report({ stage: "preparing", percent: 0 });
    const { file, discard } = await finishedFile(live, (percent) => report({ stage: "preparing", percent }), signal);
    if (saveCopy) saveFile(file, fileName(live), discard);
    try {
      report({ stage: "uploading", percent: 0 });
      await uploadVideo(live.id, file, (percent) => report({ stage: "uploading", percent }), signal);
    } finally {
      if (!saveCopy) await discard();
    }
    live = { ...live, uploaded: true };
    await putLive(live);
  } else if (saveCopy) {
    report({ stage: "preparing", percent: 0 });
    await downloadLive(live);
  }
  report({ stage: "publishing", percent: 100 });
  const { item } = await registerVideo(live.id, extensionOf(live.mime), { ...details, durationLabel: clock(live.durationMs), thumbnail: live.thumbnail });
  const published = { ...live, title: details.title, publishedAt: Date.now() };
  await putLive(published);
  return { live: published, item };
}

export function saveFile(file: Blob, name: string, discard: () => Promise<unknown> = async () => undefined) {
  const url = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  // The browser copies the file in its own time; a big one takes a while.
  window.setTimeout(() => { URL.revokeObjectURL(url); void discard(); }, 10 * 60_000);
}

export async function downloadLive(live: SavedLive) {
  const { file, discard } = await finishedFile(live);
  saveFile(file, fileName(live), discard);
}
