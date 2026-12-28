import "server-only";

import { del, head, issueSignedToken, presignUrl } from "@vercel/blob";
import { databaseMode, dbBool, dbGet, dbRun, ensureDatabaseSchema } from "@/lib/db";
import { ApiError } from "@/lib/http";
import { RECORDING_TYPES, recordingIdFromUrl, recordingPathname, recordingUrl, type RecordingExtension } from "@/lib/live/recording-url";

/* Saved lives and other large library videos: files in the private Blob store, one row here for each. Nobody gets a
   file's own address, only a signed link that runs out, after GET /api/live/recordings/[id] has checked them. */

/** Long enough to watch a long show with breaks; the browser keeps asking the same link for the next part. */
const LINK_MS = 12 * 60 * 60 * 1000;

export type RecordingRow = { id: string; pathname: string; mime: string; bytes: number; min_tier_rank: number; created_by: number | null; created: number };

export const recordingStorageReady = () => Boolean(process.env.BLOB_READ_WRITE_TOKEN || process.env.BLOB_STORE_ID);

let ready: Promise<void> | null = null;

/** Creates the table on first use: ensureDatabaseSchema skips a PostgreSQL database that already exists. */
function ensureRecordingsTable() {
  ready ??= (async () => {
    await ensureDatabaseSchema();
    const whole = databaseMode() === "postgres" ? "BIGINT" : "INTEGER";
    await dbRun(`CREATE TABLE IF NOT EXISTS live_recordings(id TEXT PRIMARY KEY,pathname TEXT NOT NULL,mime TEXT NOT NULL,bytes ${whole} NOT NULL,min_tier_rank INTEGER NOT NULL DEFAULT 0,created_by ${whole} REFERENCES users(id) ON DELETE SET NULL,created ${whole} NOT NULL)`);
  })().catch((error) => { ready = null; throw error; });
  return ready;
}

export async function readRecording(id: string) {
  await ensureRecordingsTable();
  return dbGet<RecordingRow>("SELECT * FROM live_recordings WHERE id=?", [id]);
}

/** Records an uploaded file, after checking with the store that it is really there. Doing it twice keeps one row. */
export async function registerRecording(id: string, extension: RecordingExtension, minTierRank: number, userId: number) {
  await ensureRecordingsTable();
  const pathname = recordingPathname(id, extension);
  const file = await head(pathname).catch(() => null);
  if (!file || file.size < 1) throw new ApiError("The video did not finish uploading. Try again.", 409);
  await dbRun(
    "INSERT INTO live_recordings(id,pathname,mime,bytes,min_tier_rank,created_by,created) VALUES(?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET min_tier_rank=excluded.min_tier_rank",
    [id, pathname, RECORDING_TYPES[extension], file.size, minTierRank, userId, Math.floor(Date.now() / 1000)],
  );
  return recordingUrl(id);
}

/** Whether the library shows this video to the public (or to members, when it is for members). */
export async function recordingPublished(id: string) {
  return Boolean(await dbGet("SELECT 1 AS ok FROM live_catalog_videos WHERE playback_url=? AND is_active=? AND archived=? LIMIT 1", [recordingUrl(id), dbBool(true), dbBool(false)]));
}

/** For a replay not everyone may watch. The player asks again when it runs out (CatalogVideoPlayer), and is checked again. */
const LIMITED_LINK_MS = 30 * 60 * 1000;

export const recordingLink = (row: RecordingRow, forEveryone: boolean) => storedFileLink(row.pathname, forEveryone ? LINK_MS : LIMITED_LINK_MS);

export async function storedFileLink(pathname: string, lastsMs = LINK_MS) {
  const validUntil = Date.now() + lastsMs;
  const token = await issueSignedToken({ pathname, operations: ["get"], validUntil });
  return (await presignUrl(token, { operation: "get", pathname, access: "private", validUntil })).presignedUrl;
}

/** Deletes the stored file of a library video that was deleted or given another source, so it stops costing storage. */
export async function removeUnusedRecording(playbackUrl: string) {
  const id = recordingIdFromUrl(playbackUrl);
  if (!id) return;
  try {
    if (await dbGet("SELECT 1 AS ok FROM live_catalog_videos WHERE playback_url=? LIMIT 1", [playbackUrl])) return;
    const row = await readRecording(id);
    if (!row) return;
    await del(row.pathname);
    await dbRun("DELETE FROM live_recordings WHERE id=?", [id]);
  } catch (error) {
    // The library change already happened; the row stays, so the file can still be found.
    console.error("[recordings] a stored video could not be deleted:", id, error instanceof Error ? error.message : error);
  }
}
