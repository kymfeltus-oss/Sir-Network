/**
 * YouTube links for the Live Hub catalog: find the video ID in a pasted link and build its thumbnail URLs.
 * No YouTube API key is needed: thumbnails live at fixed img.youtube.com addresses.
 * Shared by the admin form (browser) and the catalog API (server), so it has no imports.
 */

/** YouTube video IDs are always 11 characters from this alphabet. */
const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
const YOUTUBE_HOSTS = new Set(['youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtube-nocookie.com', 'youtu.be']);
/** Path prefixes that carry the ID as the next segment: /live/ID, /shorts/ID, /embed/ID, and the older /v/ID and /e/ID. */
const ID_PATH_PREFIXES = new Set(['live', 'shorts', 'embed', 'v', 'e']);

export type YoutubeThumbnailQuality = 'maxresdefault' | 'sddefault' | 'hqdefault';

/** Best first. hqdefault exists for every public video, so it is the last resort. */
export const YOUTUBE_THUMBNAIL_QUALITIES: readonly YoutubeThumbnailQuality[] = ['maxresdefault', 'sddefault', 'hqdefault'];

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
 * The video ID in a YouTube link, or null when there is none. Handles youtube.com/watch?v=ID, youtu.be/ID,
 * youtube.com/live/ID, youtube.com/shorts/ID, embed links and codes, links without https://, and extra
 * query parameters such as ?si=… or &t=…. A bare 11-character ID counts only when allowBareId is set
 * (the admin chose "YouTube" as the source type), because a bare ID could also be a Mux playback ID.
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
  if (host === 'youtu.be') id = segments[0] || null;
  else if (segments[0] === 'watch') id = url.searchParams.get('v');
  else if (ID_PATH_PREFIXES.has(segments[0] || '')) id = segments[1] || null;
  // The catalog stores YouTube sources as https://youtube.com/ID, so saved entries load back into the form.
  else if (segments.length === 1) id = segments[0];
  return id && VIDEO_ID.test(id) ? id : null;
}

export function youtubeThumbnailUrl(id: string, quality: YoutubeThumbnailQuality = 'maxresdefault') {
  return `https://img.youtube.com/vi/${id}/${quality}.jpg`;
}

/** The thumbnail URLs to try for a video, best first. */
export function youtubeThumbnailCandidates(id: string) {
  return YOUTUBE_THUMBNAIL_QUALITIES.map(quality => youtubeThumbnailUrl(id, quality));
}

/** For a YouTube thumbnail URL (img.youtube.com or i.ytimg.com), the video it shows and its size; otherwise null. */
export function parseYoutubeThumbnailUrl(url: unknown) {
  const match = String(url ?? '').trim().match(/^https:\/\/(?:img\.youtube\.com|i\.ytimg\.com)\/vi\/([A-Za-z0-9_-]{11})\/(maxresdefault|sddefault|hqdefault|mqdefault|default)\.jpg$/);
  return match ? { id: match[1], quality: match[2] } : null;
}

/**
 * The best thumbnail that exists for a video: the first of maxresdefault, sddefault, hqdefault that
 * `exists` accepts. hqdefault is returned without a check because every public video has one.
 */
export async function resolveYoutubeThumbnail(id: string, exists: (url: string) => Promise<boolean>) {
  const [best, standard, high] = youtubeThumbnailCandidates(id);
  for (const url of [best, standard]) {
    if (await exists(url)) return url;
  }
  return high;
}
