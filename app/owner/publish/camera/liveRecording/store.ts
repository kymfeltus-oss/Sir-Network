/* Lives saved on this device, in the browser's own storage (IndexedDB). A recording is written in small pieces while the
   live runs, so a crash or a closed page loses a few seconds, not the show. The camera page writes them; the camera page
   and the admin hub publish, download or delete them. */

export type SavedLive = {
  id: string;
  title: string;
  mime: string;
  startedAt: number;
  /** Moves with every piece: a "recording" entry that stopped moving was cut off, and what it has is kept. */
  updatedAt: number;
  durationMs: number;
  bytes: number;
  status: "recording" | "saved";
  /** Who the live was for: 0 everyone, 1 to 3 the Society tier it needed. */
  minTierRank: number;
  thumbnail: Blob | null;
  /** Set once the whole file is in online storage, so a retry does not upload it again. */
  uploaded: boolean;
  publishedAt: number | null;
  /** Where the busiest stretch begins; null or missing when there was none. For the teaser. */
  peakMs?: number | null;
  /** How many guests were on stage from each moment on. Missing on lives saved before this was noted. */
  stage?: { at: number; guests: number }[];
};

type Piece = { id: string; seq: number; blob: Blob };

const CUT_OFF_MS = 30_000;
let opening: Promise<IDBDatabase> | null = null;

function open() {
  opening ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("sir-saved-lives", 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore("lives", { keyPath: "id" });
      request.result.createObjectStore("pieces", { keyPath: ["id", "seq"] });
    };
    request.onsuccess = () => {
      request.result.onclose = () => { opening = null; };
      resolve(request.result);
    };
    request.onerror = () => reject(request.error);
  }).catch((error) => { opening = null; throw error; });
  return opening;
}

async function run<T>(stores: string[], mode: IDBTransactionMode, work: (transaction: IDBTransaction) => IDBRequest<T> | void): Promise<T | undefined> {
  const database = await open();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(stores, mode);
    const request = work(transaction);
    transaction.oncomplete = () => resolve(request ? request.result : undefined);
    transaction.onabort = () => reject(transaction.error ?? new Error("Storage on this device failed."));
  });
}

const allPieces = (id: string) => IDBKeyRange.bound([id, 0], [id, Number.MAX_SAFE_INTEGER]);

export const putLive = (live: SavedLive) => run(["lives"], "readwrite", (t) => { t.objectStore("lives").put(live); });

/** One piece and the entry that counts it, together. */
export const putPiece = (live: SavedLive, seq: number, blob: Blob) => run(["lives", "pieces"], "readwrite", (t) => {
  t.objectStore("pieces").put({ id: live.id, seq, blob } satisfies Piece);
  t.objectStore("lives").put(live);
});

export const deleteLive = (id: string) => run(["lives", "pieces"], "readwrite", (t) => {
  t.objectStore("pieces").delete(allPieces(id));
  t.objectStore("lives").delete(id);
});

/** Finished lives, newest first, including any that were cut off. */
export async function listLives(): Promise<SavedLive[]> {
  const lives = await run<SavedLive[]>(["lives"], "readonly", (t) => t.objectStore("lives").getAll()) ?? [];
  return lives
    .filter((live) => live.bytes > 0 && (live.status === "saved" || Date.now() - live.updatedAt > CUT_OFF_MS))
    .sort((a, b) => b.startedAt - a.startedAt);
}

/** The recording as one file. The pieces stay on disk; nothing this size is read into memory. */
export async function liveFile(live: SavedLive): Promise<Blob> {
  const pieces = await run<Piece[]>(["pieces"], "readonly", (t) => t.objectStore("pieces").getAll(allPieces(live.id))) ?? [];
  if (!pieces.length) throw new Error("This recording is no longer on this device.");
  return new Blob(pieces.map((piece) => piece.blob), { type: live.mime });
}
