/* Virtual Background choices for the owner camera. Everything stays in this browser: the mode and the alignment in
   localStorage, the uploaded picture in IndexedDB (too large for localStorage). */

export type VirtualBackgroundMode = "off" | "blur" | "studio" | "network" | "society" | "custom";

/** How the streamer appears on a picture: cut out of their room, or as the whole camera in a window on it. */
export type VirtualBackgroundLayout = "cutout" | "framed";

export type VirtualBackgroundSettings = {
  mode: VirtualBackgroundMode;
  layout: VirtualBackgroundLayout;
  /** Size of the framed camera, as a share of the picture. */
  frameSize: number;
  /** Background shift as the streamer sees it in the preview, as a fraction of the frame. Positive: right / down. */
  offsetX: number;
  offsetY: number;
  zoom: number;
  /** Where the streamer sat across the camera frame, 0-1, when they pressed "Center me". It stays fixed until they
      press it again: neither the picture nor the camera framing ever follows them. */
  personX: number;
  /** The top of their head then, 0-1 from the top of the camera frame. */
  personTop: number;
  /** The centre silhouette shown before going live. */
  guide: boolean;
  /** Vertical guide movement as a fraction of the preview frame. Positive values move the guide up. */
  guideOffset: number;
  /** Relative guide size, where 1 is the default silhouette size. */
  guideScale: number;
};

const STUDIOS = {
  studio: { landscape: "/assets/sirstudiodesktop.webp", portrait: "/assets/sirstudiomobile.webp" },
  network: { landscape: "/assets/sirnetworkdesktop.webp", portrait: "/assets/sirnetworkmobile.webp" },
  society: { landscape: "/assets/sirsocietydesktop.webp", portrait: "/assets/sirsocietymobile.webp" },
};

/** The built-in pictures of a mode. A custom image that is missing falls back to the Sunday Night Live studio. */
export function studioPictures(mode: VirtualBackgroundMode) {
  return mode === "network" || mode === "society" ? STUDIOS[mode] : STUDIOS.studio;
}

/** Whether the mode puts a picture behind the streamer, as opposed to their own room. */
export function usesPicture(mode: VirtualBackgroundMode) {
  return mode !== "off" && mode !== "blur";
}

/** Whether the camera is shown whole in a window on the picture, which needs no cutout. */
export function isFramed({ mode, layout }: Pick<VirtualBackgroundSettings, "mode" | "layout">) {
  return layout === "framed" && usesPicture(mode);
}

export const MIN_FRAME_SIZE = 0.5;
export const MAX_FRAME_SIZE = 0.92;
/** Leaves the logo and the show sign of the studio pictures uncovered. */
export const DEFAULT_FRAME_SIZE = 0.6;
export const MAX_OFFSET = 0.25;
export const MIN_ZOOM = 1;
export const MAX_ZOOM = 2.5;
export const MAX_GUIDE_OFFSET = 0.25;
export const MIN_GUIDE_SCALE = 0.75;
export const MAX_GUIDE_SCALE = 1.25;
export const DEFAULT_GUIDE_OFFSET = 0;
export const DEFAULT_GUIDE_SCALE = 1;

export const DEFAULT_SETTINGS: VirtualBackgroundSettings = {
  mode: "studio",
  layout: "cutout",
  frameSize: DEFAULT_FRAME_SIZE,
  offsetX: 0,
  offsetY: 0,
  zoom: 1,
  personX: 0.5,
  personTop: 0,
  guide: true,
  guideOffset: DEFAULT_GUIDE_OFFSET,
  guideScale: DEFAULT_GUIDE_SCALE,
};

const SETTINGS_KEY = "sir.owner-camera.virtual-background.v1";
const SETTINGS_EVENT = "sir.owner-camera.virtual-background.settings";
const MODES: VirtualBackgroundMode[] = ["off", "blur", "studio", "network", "society", "custom"];

function clampNumber(value: unknown, min: number, max: number, fallback: number) {
  return typeof value === "number" && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
}

export function loadSettings(): VirtualBackgroundSettings {
  try {
    const saved = JSON.parse(window.localStorage.getItem(SETTINGS_KEY) ?? "{}") as Partial<VirtualBackgroundSettings> | null;
    return {
      mode: saved?.mode && MODES.includes(saved.mode) ? saved.mode : DEFAULT_SETTINGS.mode,
      layout: saved?.layout === "framed" ? "framed" : "cutout",
      frameSize: clampNumber(saved?.frameSize, MIN_FRAME_SIZE, MAX_FRAME_SIZE, DEFAULT_FRAME_SIZE),
      offsetX: clampNumber(saved?.offsetX, -MAX_OFFSET, MAX_OFFSET, 0),
      offsetY: clampNumber(saved?.offsetY, -MAX_OFFSET, MAX_OFFSET, 0),
      zoom: clampNumber(saved?.zoom, MIN_ZOOM, MAX_ZOOM, 1),
      personX: clampNumber(saved?.personX, 0, 1, 0.5),
      personTop: clampNumber(saved?.personTop, 0, 1, 0),
      guide: typeof saved?.guide === "boolean" ? saved.guide : true,
      guideOffset: clampNumber(saved?.guideOffset, -MAX_GUIDE_OFFSET, MAX_GUIDE_OFFSET, DEFAULT_GUIDE_OFFSET),
      guideScale: clampNumber(saved?.guideScale, MIN_GUIDE_SCALE, MAX_GUIDE_SCALE, DEFAULT_GUIDE_SCALE),
    };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function saveSettings(settings: VirtualBackgroundSettings) {
  try {
    window.localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // Storage blocked or full: the choice still applies until the page closes.
  }
  if (typeof window !== "undefined") window.dispatchEvent(new Event(SETTINGS_EVENT));
}

/** Lets the guide overlay react immediately to settings changed by its sibling panel in this tab. */
export function subscribeSettings(listener: () => void) {
  if (typeof window === "undefined") return () => undefined;
  const handle = () => listener();
  window.addEventListener(SETTINGS_EVENT, handle);
  return () => window.removeEventListener(SETTINGS_EVENT, handle);
}

const DB_NAME = "sir-owner-camera";
const STORE = "virtual-background";
const IMAGE_KEY = "custom-image";
const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;
const MAX_IMAGE_EDGE = 1920;

async function withStore<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = window.indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    return await new Promise<T>((resolve, reject) => {
      const transaction = db.transaction(STORE, mode);
      const request = run(transaction.objectStore(STORE));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    db.close();
  }
}

export async function loadCustomImage(): Promise<Blob | null> {
  try {
    const saved: unknown = await withStore("readonly", (store) => store.get(IMAGE_KEY));
    return saved instanceof Blob ? saved : null;
  } catch {
    return null;
  }
}

/** False when this browser would not keep the picture; it can still be used until the page closes. */
export async function saveCustomImage(image: Blob): Promise<boolean> {
  try {
    await withStore("readwrite", (store) => store.put(image, IMAGE_KEY));
    return true;
  } catch {
    return false;
  }
}

/** Checks an uploaded picture and scales it down to broadcast size. */
export async function prepareCustomImage(file: File): Promise<Blob> {
  if (file.size > MAX_UPLOAD_BYTES) throw new Error("That image is over 25 MB. Choose a smaller one.");
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Error("That file could not be read as an image. Use a JPG, PNG or WebP.");
  }
  try {
    const scale = Math.min(1, MAX_IMAGE_EDGE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("This browser could not prepare the image.");
    // JPEG has no transparency: a transparent PNG gets a black backing.
    context.fillStyle = "#000";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.92));
    if (!blob) throw new Error("This browser could not prepare the image.");
    return blob;
  } finally {
    bitmap.close();
  }
}
