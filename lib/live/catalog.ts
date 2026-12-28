import { ApiError } from '@/lib/http';
import { dbAll, dbBool, dbGet, dbInsert, dbRun, dbTransaction, ensureDatabaseSchema, type DbRow } from '@/lib/db';
import { catalogMediaIdFromUrl, catalogMediaUrl } from '@/lib/live/catalog-media';
import { removeUnusedRecording } from '@/lib/live/recordings';
import { INVALID_YOUTUBE_URL_MESSAGE, looksLikeYoutubeLink, parseYoutubeThumbnailUrl, resolveYoutubeThumbnail, youtubeIdFromPlaybackUrl, youtubePlaybackUrl, youtubeVideoId } from '@/lib/live/youtube';

export type LiveCatalogSourceType = 'mux' | 'youtube' | 'mp4' | 'hls';

export type LiveCatalogVideo = {
  id: number;
  title: string;
  category: string;
  description: string;
  durationLabel: string;
  sourceType: LiveCatalogSourceType;
  playbackUrl: string;
  muxPlaybackId: string;
  thumbnailUrl: string;
  status: 'active' | 'hidden';
  active: boolean;
  featured: boolean;
  archived: boolean;
  sortOrder: number;
  createdBy: number | null;
  publishedAt: number;
  createdAt: number;
  updatedAt: number;
};

export type LiveCatalogInput = {
  title?: unknown;
  category?: unknown;
  description?: unknown;
  durationLabel?: unknown;
  source?: unknown;
  sourceType?: unknown;
  playbackUrl?: unknown;
  muxPlaybackId?: unknown;
  thumbnailUrl?: unknown;
  status?: unknown;
  active?: unknown;
  featured?: unknown;
  archived?: unknown;
  sortOrder?: unknown;
  publishedAt?: unknown;
  createdBy?: unknown;
};

type CatalogRow = DbRow & {
  id: number;
  title: string;
  category: string;
  description: string;
  duration_label?: string | null;
  source_type?: string | null;
  playback_url: string;
  mux_playback_id: string;
  thumbnail_url: string;
  status: string;
  featured: unknown;
  archived: unknown;
  is_featured?: unknown;
  is_active?: unknown;
  sort_order: number;
  created_by: number | null;
  published_at?: number | null;
  created_at: number;
  updated_at: number;
};

function booleanValue(value: unknown) {
  return value === true || value === 1 || value === '1' || value === 'true' || value === 't';
}

function cleanText(value: unknown, field: string, max: number, required = false) {
  if (value === undefined && !required) return '';
  if (typeof value !== 'string') throw new ApiError(`${field} must be text.`, 400);
  const clean = value.trim();
  if (required && !clean) throw new ApiError(`${field} is required.`, 400);
  if (clean.length > max) throw new ApiError(`${field} is too long.`, 400);
  return clean;
}

function cleanBoolean(value: unknown, field: string, fallback: boolean) {
  if (value === undefined) return fallback;
  if (typeof value !== 'boolean') throw new ApiError(`${field} must be boolean.`, 400);
  return value;
}

function cleanSortOrder(value: unknown, fallback: number) {
  if (value === undefined) return fallback;
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < 0 || number > 100_000) throw new ApiError('Sort order must be a whole number between 0 and 100000.', 400);
  return number;
}

function cleanPublishedAt(value: unknown, fallback: number) {
  if (value === undefined || value === null || value === '') return fallback;
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new ApiError('Publish date must be a valid date.', 400);
  const parsed = Date.parse(`${value}T12:00:00Z`);
  if (!Number.isFinite(parsed)) throw new ApiError('Publish date must be a valid date.', 400);
  return Math.floor(parsed / 1000);
}

function cleanUrl(value: unknown, field: string, required = false) {
  const clean = cleanText(value, field, 2000, required);
  if (!clean) return '';
  if (clean.startsWith('/')) {
    if (clean.startsWith('//')) throw new ApiError(`${field} must be a local path or HTTPS URL.`, 400);
    return clean;
  }
  let parsed: URL;
  try { parsed = new URL(clean); } catch { throw new ApiError(`${field} must be a valid HTTPS URL or local path.`, 400); }
  if (parsed.protocol !== 'https:' || !parsed.hostname) throw new ApiError(`${field} must use HTTPS.`, 400);
  return parsed.toString();
}

function cleanMuxPlaybackId(value: unknown) {
  const clean = cleanText(value, 'Mux Playback ID', 240);
  if (!clean) return '';
  if (!/^[a-zA-Z0-9_-]+$/.test(clean)) throw new ApiError('Mux Playback ID contains unsupported characters.', 400);
  return clean;
}

/**
 * The best thumbnail that actually exists for a YouTube video: maxresdefault, then sddefault, then hqdefault,
 * checked with HEAD requests to i.ytimg.com (no API key). If YouTube can't be reached, hqdefault is used at once.
 */
export async function findYoutubeThumbnail(id: string) {
  return resolveYoutubeThumbnail(id, async (url) => {
    try {
      return (await fetch(url, { method: 'HEAD', cache: 'no-store', signal: AbortSignal.timeout(2500) })).ok;
    } catch {
      return null;
    }
  });
}

function muxIdFromUrl(value: string) {
  try {
    const parsed = new URL(value);
    if (!['stream.mux.com', 'mux.com', 'www.mux.com'].includes(parsed.hostname.toLowerCase())) return '';
    return parsed.pathname.split('/').filter(Boolean)[0]?.replace(/\.m3u8$/i, '') || '';
  } catch { return ''; }
}

function normalizedSource(input: LiveCatalogInput, existing?: CatalogRow) {
  const hasSourceInput = input.source !== undefined || input.playbackUrl !== undefined || input.muxPlaybackId !== undefined;
  if (!hasSourceInput && existing) {
    const legacyType = String(existing.source_type || '');
    const inferredType = legacyType === 'mux' || legacyType === 'youtube' || legacyType === 'mp4' || legacyType === 'hls'
      ? legacyType
      : existing.mux_playback_id ? 'mux' : /\.m3u8(?:[?#]|$)/i.test(existing.playback_url) ? 'hls' : 'mp4';
    return { sourceType: inferredType as LiveCatalogSourceType, playbackUrl: String(existing.playback_url || ''), muxPlaybackId: String(existing.mux_playback_id || '') };
  }

  const source = input.source !== undefined
    ? cleanText(input.source, 'Source', 4000, true)
    : input.muxPlaybackId !== undefined
      ? cleanMuxPlaybackId(input.muxPlaybackId)
      : cleanText(input.playbackUrl, 'Video URL', 2000, true);
  const requestedType = input.sourceType === undefined ? '' : cleanText(input.sourceType, 'Source type', 20, true);
  if (requestedType && !['mux', 'youtube', 'mp4', 'hls'].includes(requestedType)) throw new ApiError('Source type must be mux, youtube, mp4, or hls.', 400);

  const plainPlaybackId = /^[a-zA-Z0-9_-]{6,20}$/.test(source);
  const muxPlaybackId = input.muxPlaybackId !== undefined ? cleanMuxPlaybackId(input.muxPlaybackId) : muxIdFromUrl(source) || ((requestedType === 'mux' || !requestedType) && plainPlaybackId ? cleanMuxPlaybackId(source) : '');
  if (muxPlaybackId) {
    if (requestedType && requestedType !== 'mux') throw new ApiError('Mux sources must use source type mux.', 400);
    return { sourceType: 'mux' as const, playbackUrl: `https://stream.mux.com/${encodeURIComponent(muxPlaybackId)}.m3u8`, muxPlaybackId };
  }

  const parsedYoutubeId = youtubeVideoId(source, { allowBareId: requestedType === 'youtube' });
  if (parsedYoutubeId) {
    if (requestedType && requestedType !== 'youtube') throw new ApiError('YouTube sources must use source type youtube.', 400);
    return { sourceType: 'youtube' as const, playbackUrl: youtubePlaybackUrl(parsedYoutubeId), muxPlaybackId: '' };
  }
  // A YouTube link with no video in it (a channel, playlist or mistyped link) is never saved as a plain video URL.
  if (requestedType === 'youtube' || looksLikeYoutubeLink(source)) throw new ApiError(INVALID_YOUTUBE_URL_MESSAGE, 400);

  const playbackUrl = cleanUrl(source, 'Video URL', true);
  const inferredType: LiveCatalogSourceType = /\.m3u8(?:[?#]|$)/i.test(playbackUrl) ? 'hls' : 'mp4';
  if (requestedType && requestedType !== inferredType) throw new ApiError(`This source resolves to ${inferredType}; update the source type or URL.`, 400);
  return { sourceType: inferredType, playbackUrl, muxPlaybackId: '' };
}

export function normalizeCatalogSource(input: Pick<LiveCatalogInput, 'source' | 'sourceType'>) {
  return normalizedSource(input);
}

function rowOutput(row: CatalogRow): LiveCatalogVideo {
  const muxPlaybackId = String(row.mux_playback_id || '');
  const playbackUrl = String(row.playback_url || '') || (muxPlaybackId ? `https://stream.mux.com/${encodeURIComponent(muxPlaybackId)}.m3u8` : '');
  const archived = booleanValue(row.archived);
  const active = row.is_active == null ? String(row.status) === 'active' && !archived : booleanValue(row.is_active) && !archived;
  const featured = row.is_featured == null ? booleanValue(row.featured) : booleanValue(row.is_featured);
  const storedType = String(row.source_type || '');
  const sourceType = storedType === 'mux' || storedType === 'youtube' || storedType === 'mp4' || storedType === 'hls'
    ? storedType
    : muxPlaybackId ? 'mux' : /youtube\.com|youtu\.be/i.test(playbackUrl) ? 'youtube' : /\.m3u8(?:[?#]|$)/i.test(playbackUrl) ? 'hls' : 'mp4';
  return {
    id: Number(row.id), title: String(row.title || ''), category: String(row.category || 'Culture'), description: String(row.description || ''),
    durationLabel: String(row.duration_label || ''), sourceType, playbackUrl, muxPlaybackId, thumbnailUrl: String(row.thumbnail_url || ''),
    status: active ? 'active' : 'hidden', active, featured: featured && active, archived, sortOrder: Number(row.sort_order || 0),
    createdBy: row.created_by == null ? null : Number(row.created_by), publishedAt: Number(row.published_at || row.created_at || 0), createdAt: Number(row.created_at || 0), updatedAt: Number(row.updated_at || 0),
  };
}

async function readVideo(id: number) { return dbGet<CatalogRow>('SELECT * FROM live_catalog_videos WHERE id=?', [id]); }

const usedInCatalog = async (mediaUrl: string) => Boolean(await dbGet('SELECT 1 AS present FROM live_catalog_videos WHERE playback_url=? OR thumbnail_url=? LIMIT 1', [mediaUrl, mediaUrl]));

/** Refuses a video that names somebody else's upload, because publishing it would open that file to everyone. Files the library already uses stay usable by every administrator. */
async function checkCatalogMedia(urls: string[], userId: number | null) {
  for (const url of new Set(urls)) {
    const id = catalogMediaIdFromUrl(url);
    const owner = id && (await dbGet<{ owner: number }>('SELECT owner FROM social_media WHERE id=?', [id]))?.owner;
    if (owner && Number(owner) !== userId && !await usedInCatalog(url)) throw new ApiError('Upload this file to the video library first.', 403);
  }
}

async function cleanupCatalogMedia(urls: string[]) {
  for (const url of [...new Set(urls)]) {
    const id = catalogMediaIdFromUrl(url);
    if (!id) continue;
    if (!await usedInCatalog(catalogMediaUrl(id))) await dbRun('DELETE FROM social_media WHERE id=?', [id]);
  }
}

export async function listLiveCatalogVideos({ includeDrafts = false }: { includeDrafts?: boolean } = {}) {
  await ensureDatabaseSchema();
  const rows = includeDrafts
    ? await dbAll<CatalogRow>('SELECT * FROM live_catalog_videos ORDER BY is_featured DESC,sort_order ASC,id DESC')
    : await dbAll<CatalogRow>('SELECT * FROM live_catalog_videos WHERE is_active=? AND archived=? ORDER BY is_featured DESC,sort_order ASC,id DESC', [dbBool(true), dbBool(false)]);
  return rows.map(rowOutput);
}

async function normalizedInput(input: LiveCatalogInput, existing?: CatalogRow) {
  const title = input.title === undefined && existing ? String(existing.title) : cleanText(input.title, 'Title', 160, true);
  const category = input.category === undefined && existing ? String(existing.category || 'Culture') : cleanText(input.category, 'Category', 80, true);
  const description = input.description === undefined && existing ? String(existing.description || '') : cleanText(input.description, 'Description', 2000);
  const durationLabel = input.durationLabel === undefined && existing ? String(existing.duration_label || '') : cleanText(input.durationLabel, 'Duration', 24);
  const source = normalizedSource(input, existing);
  const thumbnailProvided = input.thumbnailUrl !== undefined;
  let thumbnailUrl = !thumbnailProvided && existing ? String(existing.thumbnail_url || '') : cleanUrl(input.thumbnailUrl, 'Thumbnail URL');
  if (source.sourceType === 'youtube') {
    // A blank thumbnail gets the best one YouTube has. A thumbnail the caller sent is always kept (it may be a
    // custom override). A saved one carried over unchanged is replaced only if it is the generated thumbnail of
    // a different video, which means the source link changed.
    const id = youtubeIdFromPlaybackUrl(source.playbackUrl);
    const carriedOver = !thumbnailProvided ? parseYoutubeThumbnailUrl(thumbnailUrl) : null;
    if (id && (!thumbnailUrl || (carriedOver && carriedOver.id !== id))) thumbnailUrl = (await findYoutubeThumbnail(id)).url;
  }
  const existingActive = existing ? (existing.is_active == null ? String(existing.status) === 'active' && !booleanValue(existing.archived) : booleanValue(existing.is_active)) : false;
  const requestedStatus = input.status === undefined ? (input.active === undefined ? (existingActive ? 'active' : 'hidden') : cleanBoolean(input.active, 'Published', existingActive) ? 'active' : 'hidden') : cleanText(input.status, 'Status', 20, true);
  if (!['active', 'hidden'].includes(requestedStatus)) throw new ApiError('Status must be active or hidden.', 400);
  const archived = cleanBoolean(input.archived, 'Archived', existing ? booleanValue(existing.archived) : false);
  const featured = cleanBoolean(input.featured, 'Featured', existing ? booleanValue(existing.is_featured == null ? existing.featured : existing.is_featured) : false) && requestedStatus === 'active' && !archived;
  const fallbackPublishedAt = existing ? Number(existing.published_at || existing.created_at || 0) : Math.floor(Date.now() / 1000);
  return { title, category, description, durationLabel, thumbnailUrl, ...source, status: archived ? 'hidden' : requestedStatus, active: requestedStatus === 'active' && !archived, featured, archived, sortOrder: cleanSortOrder(input.sortOrder, existing ? Number(existing.sort_order || 0) : 0), publishedAt: cleanPublishedAt(input.publishedAt, fallbackPublishedAt), createdBy: input.createdBy === undefined ? (existing?.created_by == null ? null : Number(existing.created_by)) : Number(input.createdBy) || null };
}

export async function createLiveCatalogVideo(input: LiveCatalogInput) {
  await ensureDatabaseSchema();
  const clean = await normalizedInput(input); const timestamp = Math.floor(Date.now() / 1000);
  await checkCatalogMedia([clean.playbackUrl, clean.thumbnailUrl], clean.createdBy);
  return dbTransaction(async () => {
    if (clean.featured) await dbRun('UPDATE live_catalog_videos SET featured=?,is_featured=?,updated_at=? WHERE is_featured=?', [dbBool(false), dbBool(false), timestamp, dbBool(true)]);
    const id = await dbInsert('INSERT INTO live_catalog_videos(title,description,category,source_type,playback_url,mux_playback_id,thumbnail_url,duration_label,is_featured,is_active,status,featured,archived,sort_order,created_by,created_at,updated_at,published_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)', [clean.title, clean.description, clean.category, clean.sourceType, clean.playbackUrl, clean.muxPlaybackId, clean.thumbnailUrl, clean.durationLabel, dbBool(clean.featured), dbBool(clean.active), clean.status, dbBool(clean.featured), dbBool(clean.archived), clean.sortOrder, clean.createdBy, timestamp, timestamp, clean.publishedAt]);
    const row = await readVideo(id); if (!row) throw new ApiError('Catalog video could not be created.', 500); return rowOutput(row);
  });
}

export async function updateLiveCatalogVideo(id: number, input: LiveCatalogInput, userId: number) {
  await ensureDatabaseSchema();
  if (!Number.isSafeInteger(id) || id < 1) throw new ApiError('Invalid catalog video ID.', 400);
  const existing = await readVideo(id); if (!existing) throw new ApiError('Catalog video not found.', 404);
  const clean = await normalizedInput(input, existing); const timestamp = Math.floor(Date.now() / 1000);
  await checkCatalogMedia([clean.playbackUrl, clean.thumbnailUrl], userId);
  const video = await dbTransaction(async () => {
    if (clean.featured) await dbRun('UPDATE live_catalog_videos SET featured=?,is_featured=?,updated_at=? WHERE id<>?', [dbBool(false), dbBool(false), timestamp, id]);
    await dbRun('UPDATE live_catalog_videos SET title=?,description=?,category=?,source_type=?,playback_url=?,mux_playback_id=?,thumbnail_url=?,duration_label=?,is_featured=?,is_active=?,status=?,featured=?,archived=?,sort_order=?,published_at=?,updated_at=? WHERE id=?', [clean.title, clean.description, clean.category, clean.sourceType, clean.playbackUrl, clean.muxPlaybackId, clean.thumbnailUrl, clean.durationLabel, dbBool(clean.featured), dbBool(clean.active), clean.status, dbBool(clean.featured), dbBool(clean.archived), clean.sortOrder, clean.publishedAt, timestamp, id]);
    await cleanupCatalogMedia([String(existing.playback_url || ''), String(existing.thumbnail_url || '')]);
    const row = await readVideo(id); if (!row) throw new ApiError('Catalog video could not be updated.', 500); return rowOutput(row);
  });
  if (clean.playbackUrl !== existing.playback_url) await removeUnusedRecording(String(existing.playback_url || ''));
  return video;
}

export async function deleteLiveCatalogVideo(id: number) {
  await ensureDatabaseSchema();
  if (!Number.isSafeInteger(id) || id < 1) throw new ApiError('Invalid catalog video ID.', 400);
  const existing = await readVideo(id); if (!existing) throw new ApiError('Catalog video not found.', 404);
  await dbTransaction(async () => {
    await dbRun('DELETE FROM live_catalog_videos WHERE id=?', [id]);
    await cleanupCatalogMedia([String(existing.playback_url || ''), String(existing.thumbnail_url || '')]);
  });
  await removeUnusedRecording(String(existing.playback_url || ''));
  return { deleted: true, id };
}
