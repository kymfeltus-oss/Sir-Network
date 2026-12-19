/**
 * YouTube links for the Live Hub catalog: find the video ID in a pasted link and pick its best thumbnail.
 * No YouTube API key is needed: thumbnails live at fixed i.ytimg.com addresses.
 * Shared by the admin form (browser) and the catalog API (server), so it has no imports.
 */

/** YouTube video IDs are always 11 characters from this alphabet. */
const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
const YOUTUBE_HOSTS = new Set(['youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtube-nocookie.com', 'youtu.be']);
/** Path prefixes that carry the ID as the next segment: /live/ID, /shorts/ID, /embed/ID, and the older /v/ID and /e/ID. */
const ID_PATH_PREFIXES = new Set(['live', 'shorts', 'embed', 'v', 'e']);
/** How the catalog stores a YouTube source (see catalog.ts). Read back only from saved records, never from pasted links. */
const STORED_PLAYBACK_URL = /^https:\/\/youtube\.com\/([A-Za-z0-9_-]{11})$/;

export type YoutubeThumbnailQuality = 'maxresdefault' | 'sddefault' | 'hqdefault';

/** Best first. hqdefault is the last resort. */
export const YOUTUBE_THUMBNAIL_QUALITIES: readonly YoutubeThumbnailQuality[] = ['maxresdefault', 'sddefault', 'hqdefault'];

/** For the admin form: what each size is called and its fixed pixel size. */
export const YOUTUBE_THUMBNAIL_DETAILS: Record<YoutubeThumbnailQuality, { label: string; size: string }> = {
  maxresdefault: { label: 'Max resolution', size: '1280×720' },
  sddefault: { label: 'Standard definition', size: '640×480' },
  hqdefault: { label: 'High quality', size: '480×360' },
};

export const INVALID_YOUTUBE_URL_MESSAGE = 'That YouTube link does not include a valid video ID. Paste a video link such as https://www.youtube.com/watch?v=VIDEO_ID, https://youtu.be/VIDEO_ID, or a youtube.com/live/ or youtube.com/shorts/ link.';

/** The src of a pasted <iframe> embed code, if the input is one. */
function iframeSource(input: string) {
  return input.match(/<iframe[\s\S]*?\bsrc\s*=\s*["']([^"']+)["']/i)?.[1] || '';
}

function parseLink(input: string) {
  const value = input.trim();
  const withScheme = value.startsWith('//') ? `https:${value}` : /^[a-z][a-z0-9+.-]*:\/\//i.test(value) ? value : `https://${value}`;
  try { return new URL(withScheme); } catch { return null; }
}

function youtubeHost(url: URL) {
  const host = url.hostname.toLowerCase().replace(/^www\./, '');
  return YOUTUBE_HOSTS.has(host) ? host : '';
}

export function isYoutubeVideoId(value: unknown): value is string {
  return typeof value === 'string' && VIDEO_ID.test(value);
}

/** True when the input points at YouTube at all (a youtube.com or youtu.be link, or an embed code), whether or not it names a video. */
export function looksLikeYoutubeLink(input: unknown) {
  const text = String(input ?? '');
  const source = iframeSource(text) || text.trim();
  if (!source || !/youtu/i.test(source)) return false;
  const url = parseLink(source);
  return Boolean(url && youtubeHost(url));
}

/**
 * The video ID in a pasted YouTube link, or null when there is none. Handles youtube.com/watch?v=ID, youtu.be/ID,
 * youtube.com/live/ID, youtube.com/shorts/ID, embed links and codes, links without https://, and extra query
 * parameters such as ?si=… or &t=…. The ID must be exactly 11 characters and sit where YouTube puts a video ID:
 * channel, profile and playlist links, and other path segments (youtube.com/SomeName), are never read as one.
 * A bare 11-character ID counts only when allowBareId is set (the admin chose "YouTube" as the source type),
 * because a bare ID could also be a Mux playback ID.
 */
export function youtubeVideoId(input: unknown, { allowBareId = false }: { allowBareId?: boolean } = {}) {
  const text = String(input ?? '');
  const source = iframeSource(text) || text.trim();
  if (!source) return null;
  if (VIDEO_ID.test(source)) return allowBareId ? source : null;
  const url = parseLink(source);
  if (!url) return null;
  const host = youtubeHost(url);
  if (!host) return null;
  const segments = url.pathname.split('/').filter(Boolean);
  let id: string | null = null;
  if (host === 'youtu.be') id = segments.length === 1 ? segments[0] : null;
  else if (segments.length === 1 && segments[0] === 'watch') id = url.searchParams.get('v');
  else if (segments.length === 2 && ID_PATH_PREFIXES.has(segments[0])) id = segments[1];
  return id && VIDEO_ID.test(id) ? id : null;
}

/** The URL the catalog stores for a YouTube source. */
export function youtubePlaybackUrl(id: string) {
  return `https://youtube.com/${id}`;
}

/** The video ID of a saved catalog source (https://youtube.com/ID, or any link youtubeVideoId accepts). */
export function youtubeIdFromPlaybackUrl(url: unknown) {
  return STORED_PLAYBACK_URL.exec(String(url ?? '').trim())?.[1] || youtubeVideoId(url);
}

/** A normal watch link, to show a saved video in the admin form. */
export function youtubeWatchUrl(id: string) {
  return `https://www.youtube.com/watch?v=${id}`;
}

export function youtubeThumbnailUrl(id: string, quality: YoutubeThumbnailQuality = 'maxresdefault') {
  return `https://i.ytimg.com/vi/${id}/${quality}.jpg`;
}

/** The thumbnail URLs to try for a video, best first. */
export function youtubeThumbnailCandidates(id: string) {
  return YOUTUBE_THUMBNAIL_QUALITIES.map(quality => youtubeThumbnailUrl(id, quality));
}

/** For a YouTube thumbnail URL (i.ytimg.com or img.youtube.com), the video it shows and its size; otherwise null. */
export function parseYoutubeThumbnailUrl(url: unknown) {
  const match = String(url ?? '').trim().match(/^https:\/\/(?:i\.ytimg\.com|img\.youtube\.com)\/vi\/([A-Za-z0-9_-]{11})\/(maxresdefault|sddefault|hqdefault|mqdefault|default)\.jpg$/);
  return match ? { id: match[1], quality: match[2] } : null;
}

export type YoutubeThumbnailChoice = {
  id: string;
  quality: YoutubeThumbnailQuality;
  url: string;
  /** False when YouTube could not be reached, so hqdefault was used without a check. */
  verified: boolean;
  /** False when YouTube was reached but has none of the three sizes (no such public video). */
  found: boolean;
};

/**
 * The best thumbnail that actually exists: the first of maxresdefault, sddefault, hqdefault for which `exists`
 * says yes. `exists` returns null when YouTube can't be reached; then hqdefault is used unchecked. If none of
 * the three exist, hqdefault is returned with found: false.
 */
export async function resolveYoutubeThumbnail(id: string, exists: (url: string) => Promise<boolean | null>): Promise<YoutubeThumbnailChoice> {
  const fallback = { id, quality: 'hqdefault' as const, url: youtubeThumbnailUrl(id, 'hqdefault') };
  for (const quality of YOUTUBE_THUMBNAIL_QUALITIES) {
    const url = youtubeThumbnailUrl(id, quality);
    const result = await exists(url);
    if (result === null) return { ...fallback, verified: false, found: true };
    if (result) return { id, quality, url, verified: true, found: true };
  }
  return { ...fallback, verified: true, found: false };
}
