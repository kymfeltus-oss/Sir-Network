/* Addresses of saved lives, shared by the browser and the server. The video itself is in the private Blob store. */

const ID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const FILE = new RegExp(`^lives/(${ID})\\.(mp4|webm)$`);
const PAGE = new RegExp(`^/api/live/recordings/(${ID})$`);

export type RecordingExtension = "mp4" | "webm";
export const RECORDING_TYPES: Record<RecordingExtension, string> = { mp4: "video/mp4", webm: "video/webm" };

export const isRecordingId = (value: unknown): value is string => typeof value === "string" && new RegExp(`^${ID}$`).test(value);
export const recordingUrl = (id: string) => `/api/live/recordings/${id}`;
export const recordingIdFromUrl = (value: unknown) => typeof value === "string" ? value.match(PAGE)?.[1] ?? "" : "";
export const recordingPathname = (id: string, extension: RecordingExtension) => `lives/${id}.${extension}`;

export function parseRecordingPathname(value: unknown) {
  const match = typeof value === "string" ? value.match(FILE) : null;
  return match ? { id: match[1], extension: match[2] as RecordingExtension } : null;
}
