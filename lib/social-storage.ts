import 'server-only';

import crypto from 'node:crypto';
import { del, head } from '@vercel/blob';
import { databaseMode, dbAll, dbGet, dbRun, ensureDatabaseSchema } from './db';
import { ApiError } from './http';
import { executiveUsesMedia, EXECUTIVE_KEY_PREFIX } from './executive/store';
import { recordingStorageReady, storedFileLink } from './live/recordings';
import { refuseLocation } from './media-privacy-server';
import { DAILY_MAX_BYTES, UPLOAD_EXTENSIONS, uploadProblem } from './social-upload';

/* Photos and videos posted on Social: files in the private Blob store, one row here for each. The browser sends them
   straight to the store, because a server function takes no more than 4.5 MB. Media posted before this, and profile
   pictures, stay in the social_media table. */

export type StoredMedia = { id: string; owner: number; pathname: string; mime: string; bytes: number; ready: number; created: number };

const DAY = 86400;
const LINK_REUSE_MS = 6 * 60 * 60 * 1000;
const seconds = () => Math.floor(Date.now() / 1000);

let ready: Promise<void> | null = null;

/** Creates the table on first use, like live_recordings. */
function ensureTable() {
  ready ??= (async () => {
    await ensureDatabaseSchema();
    const whole = databaseMode() === 'postgres' ? 'BIGINT' : 'INTEGER';
    // No cascade from users: the row is the only record of where the file is.
    await dbRun(`CREATE TABLE IF NOT EXISTS social_files(id TEXT PRIMARY KEY,owner ${whole} NOT NULL,pathname TEXT NOT NULL,mime TEXT NOT NULL,bytes ${whole} NOT NULL,ready INTEGER NOT NULL DEFAULT 0,created ${whole} NOT NULL)`);
    await dbRun('CREATE INDEX IF NOT EXISTS social_files_owner_created ON social_files(owner,created)');
  })().catch(error => { ready = null; throw error; });
  return ready;
}

export async function storedMedia(id: string) {
  await ensureTable();
  return dbGet<StoredMedia>('SELECT * FROM social_files WHERE id=?', [id]);
}

/** Books a name in the store for one file, after checking its type, its size and how much the account sent today. */
export async function reserveUpload(userId: number, type: string, bytes: number, check = uploadProblem) {
  if (!recordingStorageReady()) throw new ApiError('File storage is not connected.', 503);
  const problem = check(type, bytes);
  if (problem) throw new ApiError(problem, 400);
  await ensureTable();
  await removeAbandonedUploads();
  const today = await dbGet<{ total: number }>('SELECT COALESCE(SUM(bytes),0) AS total FROM social_files WHERE owner=? AND created>?', [userId, seconds() - DAY]);
  if (Number(today?.total || 0) + bytes > DAILY_MAX_BYTES) throw new ApiError('You have reached the 2 GB upload limit for one day. Try again tomorrow.', 429);
  const id = crypto.randomBytes(18).toString('base64url');
  const pathname = `social/${id}.${UPLOAD_EXTENSIONS[type]}`;
  await dbRun('INSERT INTO social_files(id,owner,pathname,mime,bytes,ready,created) VALUES(?,?,?,?,?,0,?)', [id, userId, pathname, type, bytes, seconds()]);
  return { id, pathname };
}

/** The booking an upload pass may be given for: this account's own, and not used yet. */
export async function reservedUpload(userId: number, pathname: string) {
  await ensureTable();
  return dbGet<StoredMedia>('SELECT * FROM social_files WHERE pathname=? AND owner=? AND ready=0', [pathname, userId]);
}

/** Whether the account uploaded this file. The first time, asks the store whether it really arrived. */
export async function ownsStoredMedia(id: string, userId: number) {
  const row = await storedMedia(id);
  if (!row || Number(row.owner) !== userId) return false;
  if (Number(row.ready)) return true;
  const file = await head(row.pathname).catch(() => null);
  if (!file || file.size < 1) throw new ApiError('The file did not finish uploading. Try again.', 409);
  await refuseLocation(row, file.size);
  await dbRun('UPDATE social_files SET ready=1,bytes=? WHERE id=?', [file.size, id]);
  return true;
}

const links = new Map<string, { url: string; until: number }>();

/** A signed link to the file. Reused for a while, so a browser that already has the file does not fetch it again. */
export async function storedMediaLink(row: StoredMedia) {
  const known = links.get(row.id);
  if (known && known.until > Date.now()) return known.url;
  const url = await storedFileLink(row.pathname);
  if (links.size >= 500) links.delete(links.keys().next().value as string);
  links.set(row.id, { url, until: Date.now() + LINK_REUSE_MS });
  return url;
}

async function inUse(id: string) {
  return Boolean(await dbGet(
    'SELECT 1 AS ok FROM social_details WHERE media=? UNION ALL SELECT 1 AS ok FROM records WHERE CAST(extra AS TEXT) LIKE ? UNION ALL SELECT 1 AS ok FROM direct_messages WHERE media=? LIMIT 1',
    [id, `%${id}%`, id]
  ));
}

async function removeFile(row: StoredMedia) {
  try {
    if (await inUse(row.id) || await executiveUsesMedia(Number(row.owner), row.id)) return false;
    await del(row.pathname);
    await dbRun('DELETE FROM social_files WHERE id=?', [row.id]);
    links.delete(row.id);
    return true;
  } catch (error) {
    // The row stays, so the file can still be found.
    console.error('[social] a stored file could not be deleted:', row.id, error instanceof Error ? error.message : error);
    return false;
  }
}

/** Media ids named by a post's extra column, which is an object on PostgreSQL and text on SQLite. */
export function mediaIdsOf(extra: unknown) {
  try {
    const value = (typeof extra === 'string' ? JSON.parse(extra) : extra) as { media?: unknown; media_ids?: unknown } | null;
    const ids = [value?.media, ...(Array.isArray(value?.media_ids) ? value.media_ids : [])];
    return [...new Set(ids.filter((id): id is string => typeof id === 'string' && /^[a-zA-Z0-9_-]{20,80}$/.test(id)))];
  } catch { return []; }
}

/** Deletes the files of a deleted post, unless another post still shows them. Never fails the delete itself. */
export async function removeUnusedMedia(ids: string[]) {
  for (const id of ids) {
    try {
      const row = await storedMedia(id);
      if (row) await removeFile(row);
    } catch (error) { console.error('[social] media cleanup failed:', id, error instanceof Error ? error.message : error); }
  }
}

/** Deletes every file an account uploaded, once the account is deleted. A file that fails keeps its row, to be tried again. */
export async function deleteAllStoredMedia(userId: number) {
  await ensureTable();
  const rows = await dbAll<StoredMedia>('SELECT * FROM social_files WHERE owner=?', [userId]);
  for (let index = 0; index < rows.length; index += 10) await Promise.all(rows.slice(index, index + 10).map(removeFile));
}

/** Deletes a few files that were uploaded over a day ago and are not in any post or executive profile. */
async function removeAbandonedUploads() {
  try {
    const rows = await dbAll<StoredMedia>("SELECT f.* FROM social_files f WHERE f.created<? AND NOT EXISTS (SELECT 1 FROM records r WHERE r.owner=f.owner AND CAST(r.extra AS TEXT) LIKE '%' || f.id || '%') AND NOT EXISTS (SELECT 1 FROM network_settings s WHERE s.key=CAST(? AS TEXT) || CAST(f.owner AS TEXT) AND s.value LIKE '%' || f.id || '%') ORDER BY f.created LIMIT 5", [seconds() - DAY, EXECUTIVE_KEY_PREFIX]);
    for (const row of rows) await removeFile(row);
  } catch (error) { console.error('[social] upload cleanup failed:', error instanceof Error ? error.message : error); }
}
