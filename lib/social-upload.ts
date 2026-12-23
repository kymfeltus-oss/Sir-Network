/* Limits and types for photos and videos posted on Social, shared by the browser and the server. */

export const SOCIAL_UPLOAD_TYPES = {
  'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp',
  'video/mp4': 'mp4', 'video/webm': 'webm', 'video/quicktime': 'mov'
} as const;
export type SocialUploadType = keyof typeof SOCIAL_UPLOAD_TYPES;

const MB = 1024 * 1024;
export const PHOTO_MAX_MB = 25;
export const VIDEO_MAX_MB = 250;
/** How much one account may upload in 24 hours. */
export const DAILY_MAX_BYTES = 2 * 1024 * MB;

export const isUploadType = (type: string): type is SocialUploadType => Object.hasOwn(SOCIAL_UPLOAD_TYPES, type);

/** Why this file cannot be posted, or '' when it can. */
export function uploadProblem(type: string, bytes: number) {
  if (!isUploadType(type)) return 'Use a PNG, JPG, GIF or WebP photo, or an MP4, WebM or MOV video.';
  if (!Number.isSafeInteger(bytes) || bytes < 1) return 'That file is empty.';
  const limit = type.startsWith('video/') ? VIDEO_MAX_MB : PHOTO_MAX_MB;
  return bytes > limit * MB ? `${type.startsWith('video/') ? 'Videos' : 'Photos'} can be up to ${limit} MB.` : '';
}
