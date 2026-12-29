import 'server-only';

import { ApiError } from './http';
import { storedFileLink } from './live/recordings';
import { hasLocation, MediaPrivacyError, withoutLocation } from './media-privacy';

/* The server's side of lib/media-privacy.ts: cleans files that pass through it, and checks those a browser sent straight to
   the file store. */

/** Sound that is not in a video's format, and drawings, have no place for a location. */
const PLAIN = /^audio\/(?!mp4|x-m4a|webm)|^image\/(svg|bmp|x-ms-bmp)/;

export async function cleanUpload(file: Blob) {
  if (PLAIN.test(file.type)) return Buffer.from(await file.arrayBuffer());
  try { return Buffer.from(await (await withoutLocation(file)).arrayBuffer()); }
  catch (cause) { if (cause instanceof MediaPrivacyError) throw new ApiError(cause.message, 400); throw cause; }
}

/** Refuses a stored file that still says where it was made: one sent by a page opened before the site cleaned files itself. */
export async function refuseLocation(file: { pathname: string; mime: string }, size: number) {
  if (PLAIN.test(file.mime)) return;
  const url = await storedFileLink(file.pathname);
  let located: boolean;
  try {
    located = await hasLocation({ size, ahead: 4_194_304, read: async (start, end) => {
      if (end <= start) return new Uint8Array();
      const response = await fetch(url, { headers: { Range: `bytes=${start}-${end - 1}` }, cache: 'no-store', signal: AbortSignal.timeout(20_000) });
      if (!response.ok) throw new Error(`The file store answered HTTP ${response.status}.`);
      const bytes = new Uint8Array(await response.arrayBuffer());
      return response.status === 206 ? bytes : bytes.slice(start, end);
    } });
  } catch (cause) {
    if (cause instanceof MediaPrivacyError) throw new ApiError(cause.message, 400);
    console.error('[media-privacy] a stored file could not be checked:', cause instanceof Error ? cause.message : cause);
    throw new ApiError('The file could not be checked. Try again.', 503);
  }
  if (located) throw new ApiError('That file still has its location inside. Refresh the page, then choose it again.', 409);
}
