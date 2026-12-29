/* Pictures and videos uploaded in the Graphics Studio, shared by the browser and the server. The file is in the private
   Blob store; its address on this site keeps the file's ending, which is how a player tells a video from a picture. */

import { MediaPrivacyError, withoutLocation } from '@/lib/media-privacy';

export const ASSET_TYPES = { png: "image/png", jpg: "image/jpeg", webp: "image/webp", mp4: "video/mp4", webm: "video/webm" } as const;
type AssetExtension = keyof typeof ASSET_TYPES;
export const ASSET_MAX_BYTES = 50 * 1024 * 1024;
const NAME = /^[a-z0-9-]{1,40}-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\.(png|jpg|webp|mp4|webm)$/;

const VOICE_NAME = /^cohost-voice-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\.mp3$/;

/** A co-host voice clip. The server makes these; a browser cannot upload one. */
export const isVoiceName = (name: string) => VOICE_NAME.test(name);
/** The type a stored file must have, or null for a name this studio never makes. */
export const assetType = (name: string) => ASSET_TYPES[NAME.exec(name)?.[1] as AssetExtension] ?? null;
export const assetPathname = (name: string) => `graphics/${name}`;
export const assetName = (pathname: string) => pathname.startsWith("graphics/") ? pathname.slice(9) : "";

/** Sends one file straight from the browser to the store: the server itself takes no more than 4.5 MB. */
export async function uploadGraphicsAsset(file: File, slot: string): Promise<string> {
  const extension = (Object.keys(ASSET_TYPES) as AssetExtension[]).find((key) => ASSET_TYPES[key] === file.type);
  if (!extension) throw new Error("Use a PNG, JPG or WebP picture, or an MP4 or WebM video.");
  if (!file.size || file.size > ASSET_MAX_BYTES) throw new Error("The file must be smaller than 50 MB.");
  const name = `${slot}-${crypto.randomUUID()}.${extension}`;
  const { upload } = await import("@vercel/blob/client");
  try {
    await upload(assetPathname(name), await withoutLocation(file), { access: "private", contentType: file.type, handleUploadUrl: "/api/owner/graphics/assets" });
  } catch (cause) {
    if (cause instanceof MediaPrivacyError) throw cause;
    throw new Error("The file did not upload. Check your connection and that you are still signed in, then try again.");
  }
  return `/api/live/graphics/${name}`;
}
