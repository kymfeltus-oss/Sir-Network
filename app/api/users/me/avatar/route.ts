import { NextResponse } from 'next/server';
import { currentUser } from '@/lib/auth';
import { ApiError, authRequired, handleError } from '@/lib/http';
import { setProfilePicture } from '@/lib/profile-look-store';
import { createMedia } from '@/lib/social';

export const runtime = 'nodejs';

const MAX_SIZES = 4;
const pixels = (value: FormDataEntryValue | null) => { const number = Number(value); return Number.isSafeInteger(number) && number > 0 && number <= 10_000 ? number : 0; };

function checkImage(file: FormDataEntryValue | null): File {
  if (!(file instanceof File)) throw new Error('Multipart image upload required');
  if (file.size > 10_000_000) throw new Error('Image must be 10 MB or smaller.');
  if (file.size <= 0 || !/^image\/(png|jpe?g|webp)$/.test(file.type || '')) throw new Error('Image must be PNG, JPG, or WEBP and 10 MB or smaller.');
  return file;
}

/* `file` becomes the picture or cover. `size` may repeat: the whole photo at several widths, each with its `size_width`,
   smallest first, for the profile banner. `width` and `height` are those of the largest. A cover is shown to visitors only
   with `show` set to 1, which the profile's own editor sends; otherwise it is saved for the member alone. */
export async function POST(request: Request) {
  try {
    const user = authRequired(await currentUser(request));
    const form = await request.formData();
    const kind = form.get('kind') === 'cover' ? 'cover' : 'avatar';
    const file = checkImage(form.get('file'));
    const sizes = form.getAll('size').map(checkImage), widths = form.getAll('size_width').map(pixels);
    const width = pixels(form.get('width')), height = pixels(form.get('height'));
    if (sizes.length && (sizes.length > MAX_SIZES || widths.length !== sizes.length || widths.includes(0) || !width || !height)) throw new ApiError('The image sizes are not valid.', 400);
    const media = await createMedia(user, file);
    const copies: Array<{ id: string; width: number }> = [];
    for (const [index, size] of sizes.entries()) copies.push({ id: (await createMedia(user, size)).id, width: widths[index] });
    await setProfilePicture(user, kind, media.url, copies.length ? { width, height, copies: copies.sort((left, right) => left.width - right.width) } : null, kind === 'cover' && form.get('show') === '1');
    return NextResponse.json({ [kind === 'cover' ? 'cover_url' : 'avatar_url']: media.url, media_id: media.id });
  } catch (error) { return handleError(error); }
}
