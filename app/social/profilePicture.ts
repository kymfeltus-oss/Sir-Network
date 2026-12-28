import { api } from './socialApi';
import type { Frame } from '@/lib/profile-look';

/* Prepares a profile picture or cover in the browser: the photo at a few widths, so each screen loads only what it needs,
   and for a profile picture the square shown in circles. Nothing is ever made larger than the photo that was chosen. */

export const PICTURE_TYPES = 'image/png,image/jpeg,image/webp';
export const PICTURE_MAX_MB = 25;
const LONGEST = 2048, WIDTHS = [640, 1280], SQUARE = 512;
/** A server function takes no more than 4.5 MB, counting every size. */
const MAX_TOTAL = 4_000_000;

/** Longest side of the preview shown before saving. */
const PREVIEW = 1400;

/** `url` is a preview; `width`, `height` and `image` are those of the photo itself. */
export type LoadedPicture = { url: string; width: number; height: number; image: ImageBitmap };
/** How the square is cut. `whole` fits the entire picture inside the circle, for logos and artwork. */
export type CircleCut = Frame & { whole: boolean };
export const centered: CircleCut = { x: 50, y: 50, zoom: 1, whole: false };

/** The site's security policy lets a page show data: pictures, but not blob: ones. */
export const previewUrl = (blob: Blob) => new Promise<string>((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result));
  reader.onerror = () => reject(new Error('This picture could not be read. Try another one.'));
  reader.readAsDataURL(blob);
});

export async function loadPicture(file: File): Promise<LoadedPicture> {
  if (!PICTURE_TYPES.split(',').includes(file.type)) throw new Error('Choose a PNG, JPG or WebP picture.');
  if (file.size > PICTURE_MAX_MB * 1024 * 1024) throw new Error(`Pictures can be up to ${PICTURE_MAX_MB} MB.`);
  let image: ImageBitmap;
  try { image = await createImageBitmap(file); } catch { throw new Error('This picture could not be read. Try another one.'); }
  const { width, height } = image, scale = Math.min(1, PREVIEW / Math.max(width, height));
  const { canvas, context } = canvasOf(width * scale, height * scale);
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  return { url: await previewUrl(await encode(canvas, .85)), width, height, image };
}

function canvasOf(width: number, height: number) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width)); canvas.height = Math.max(1, Math.round(height));
  const context = canvas.getContext('2d');
  if (!context) throw new Error('This browser cannot prepare pictures.');
  context.imageSmoothingQuality = 'high';
  return { canvas, context };
}

/** The colour around a picture that is fitted whole into the circle: its own edge, or one that a clear picture stands out on. */
function surround({ image }: LoadedPicture) {
  const { context } = canvasOf(24, 24);
  context.drawImage(image, 0, 0, 24, 24);
  const { data } = context.getImageData(0, 0, 24, 24);
  const at = (index: number) => [data[index * 4], data[index * 4 + 1], data[index * 4 + 2], data[index * 4 + 3]];
  const corners = [0, 23, 552, 575].map(at);
  if (corners.every(pixel => pixel[3] > 250)) return `rgb(${[0, 1, 2].map(part => Math.round(corners.reduce((sum, pixel) => sum + pixel[part], 0) / 4)).join(',')})`;
  let light = 0, solid = 0;
  for (let index = 0; index < 576; index += 1) { const [red, green, blue, alpha] = at(index); light += (red * .299 + green * .587 + blue * .114) * alpha; solid += alpha; }
  return solid && light / solid < 110 ? '#f4f4f6' : '#0c0c10';
}

const asBlob = (canvas: HTMLCanvasElement, type: string, quality: number) => new Promise<Blob>((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('The picture could not be prepared.')), type, quality));
/** WebP, or where a browser cannot write it, JPG; PNG only for a picture with clear parts. */
async function encode(canvas: HTMLCanvasElement, quality: number) {
  const blob = await asBlob(canvas, 'image/webp', quality);
  if (blob.type === 'image/webp') return blob;
  const { context } = canvasOf(32, 32);
  context.drawImage(canvas, 0, 0, 32, 32);
  const clear = context.getImageData(0, 0, 32, 32).data.some((value, index) => index % 4 === 3 && value < 250);
  return clear ? blob : asBlob(canvas, 'image/jpeg', quality);
}

export async function squarePicture(picture: LoadedPicture, cut: CircleCut = centered) {
  const { image, width, height } = picture;
  if (cut.whole) {
    // The corners of the picture touch the circle.
    const diagonal = Math.hypot(width, height), size = Math.min(SQUARE, diagonal), scale = size / diagonal;
    const { canvas, context } = canvasOf(size, size);
    context.fillStyle = surround(picture); context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, (size - width * scale) / 2, (size - height * scale) / 2, width * scale, height * scale);
    return encode(canvas, .9);
  }
  const side = Math.min(width, height) / cut.zoom, size = Math.min(SQUARE, side);
  const { canvas, context } = canvasOf(size, size);
  context.drawImage(image, (width - side) * cut.x / 100, (height - side) * cut.y / 100, side, side, 0, 0, canvas.width, canvas.height);
  return encode(canvas, .9);
}

async function sizesOf({ image, width, height }: LoadedPicture) {
  const shrink = Math.min(1, LONGEST / Math.max(width, height)), full = Math.max(1, Math.round(width * shrink));
  const widths = [...WIDTHS.filter(size => size < full * .85), full];
  for (const quality of [.86, .74, .6, .45]) {
    const made: Array<{ width: number; blob: Blob }> = [];
    for (const size of widths) {
      const { canvas, context } = canvasOf(size, height * size / width);
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      made.push({ width: canvas.width, blob: await encode(canvas, quality) });
    }
    // Leaves room for the square, and for the cover's largest size being sent as its main file too.
    if (made.reduce((sum, size) => sum + size.blob.size, made[made.length - 1].blob.size) < MAX_TOTAL) return { made, width: full, height: Math.max(1, Math.round(height * full / width)) };
  }
  throw new Error('This picture is too detailed to upload. Try a smaller one.');
}

/** Saves the picture as the member's profile picture or cover. Answers with the id of the main file. A cover is shown to
    visitors only with `show`. */
export async function uploadPicture(kind: 'avatar' | 'cover', picture: LoadedPicture, square?: Blob, show = false) {
  const { made, width, height } = await sizesOf(picture);
  const form = new FormData();
  const add = (field: string, blob: Blob) => form.append(field, new File([blob], `${kind}.${blob.type.split('/')[1]}`, { type: blob.type }));
  form.set('kind', kind);
  if (show) form.set('show', '1');
  add('file', kind === 'avatar' ? square || await squarePicture(picture) : made[made.length - 1].blob);
  for (const size of made) { add('size', size.blob); form.append('size_width', String(size.width)); }
  form.set('width', String(width)); form.set('height', String(height));
  return api<{ avatar_url?: string; cover_url?: string; media_id: string }>('/api/users/me/avatar', { method: 'POST', body: form });
}
