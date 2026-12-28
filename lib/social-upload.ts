/* Limits and types for photos and videos posted on Social, shared by the browser and the server. */

export const SOCIAL_UPLOAD_TYPES = {
  'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp',
  'video/mp4': 'mp4', 'video/webm': 'webm', 'video/quicktime': 'mov'
} as const;
export type SocialUploadType = keyof typeof SOCIAL_UPLOAD_TYPES;

/** Sound files, accepted only for an executive profile's greeting. Posts do not take them. */
export const EXECUTIVE_AUDIO_TYPES = { 'audio/mpeg': 'mp3', 'audio/mp4': 'm4a' } as const;
export const UPLOAD_EXTENSIONS: Record<string, string> = { ...SOCIAL_UPLOAD_TYPES, ...EXECUTIVE_AUDIO_TYPES };

const MB = 1024 * 1024;
export const GREETING_MAX_MB = 10;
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

/** The same for a file meant for an executive profile, which may also be a sound file. */
export function executiveUploadProblem(type: string, bytes: number) {
  if (!Object.hasOwn(EXECUTIVE_AUDIO_TYPES, type)) return uploadProblem(type, bytes);
  if (!Number.isSafeInteger(bytes) || bytes < 1) return 'That file is empty.';
  return bytes > GREETING_MAX_MB * MB ? `Greetings can be up to ${GREETING_MAX_MB} MB.` : '';
}
