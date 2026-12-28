import 'server-only';

import { now, type UserRow } from './auth';
import { dbBool, dbGet, dbRun, type DbRow } from './db';
import { executiveUsesMedia } from './executive/store';
import { ApiError } from './http';
import { cleanChoices, type LookChoices, type LookPicture, type ProfileLook } from './profile-look';
import { ensureIdentityUserForLegacy } from './session-security';
import { storedMedia } from './social-storage';

/* Where a member's banner choices are kept: one network_settings row per account, like an executive profile's settings.
   The photos themselves stay where they always were: users.avatar_url and social_profiles.cover_url. The row only adds
   the other sizes of those photos, and they count only while the photo they belong to is still the current one.

   Covers could be saved long before any profile showed them, so having one does not make it public: it is shown only
   while `shown` names it, which happens only when the member shows it from their profile, and stops when they hide it.
   Anything else (an older cover, one saved in the Account Center, one put in place of a shown cover, a damaged row)
   stays theirs alone to see. */

type StoredPicture = { url: string; width: number; height: number; sizes: Array<{ id: string; width: number }> };
type StoredLook = { choices: LookChoices; picture: StoredPicture | null; cover: StoredPicture | null; shown: string };

const key = (userId: number) => `profile_look.${Number(userId)}`;
const mediaPath = (id: string) => `/api/social/media/${id}`;

async function readRow(userId: number): Promise<{ raw: string | null; look: StoredLook }> {
  const raw = (await dbGet<{ value: string }>('SELECT value FROM network_settings WHERE key=?', [key(userId)]))?.value ?? null;
  let data: Partial<StoredLook> = {};
  if (raw) try { data = JSON.parse(raw) as Partial<StoredLook>; } catch { console.error('[profile-look] unreadable settings for account', userId); }
  return { raw, look: { choices: cleanChoices(data.choices), picture: data.picture || null, cover: data.cover || null, shown: typeof data.shown === 'string' ? data.shown : '' } };
}

const mediaIds = (look: StoredLook) => [look.picture, look.cover].flatMap(picture => picture?.sizes.map(size => size.id) || []);

/** Deletes copies nothing shows any more. Only the extra sizes: the photos themselves are never deleted here. */
async function dropUnused(userId: number, before: StoredLook, after: StoredLook) {
  const current = JSON.stringify(after);
  for (const id of new Set(mediaIds(before))) {
    try {
      if (current.includes(id) || await isCurrent(userId, mediaPath(id)) || await executiveUsesMedia(userId, id)) continue;
      if (await dbGet('SELECT 1 AS ok FROM social_details WHERE media=? UNION ALL SELECT 1 AS ok FROM records WHERE CAST(extra AS TEXT) LIKE ? UNION ALL SELECT 1 AS ok FROM direct_messages WHERE media=? LIMIT 1', [id, `%${id}%`, id])) continue;
      await dbRun('DELETE FROM social_media WHERE id=? AND owner=?', [id, userId]);
    } catch (error) { console.error('[profile-look] cleanup failed:', id, error instanceof Error ? error.message : error); }
  }
}

/** Changes the row, starting over if it was saved from somewhere else in the meantime. */
async function change(userId: number, edit: (look: StoredLook) => StoredLook) {
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const { raw, look } = await readRow(userId);
    const next = edit(look), value = JSON.stringify(next);
    const result = raw === null
      ? await dbRun('INSERT INTO network_settings(key,value) VALUES(?,?) ON CONFLICT(key) DO NOTHING', [key(userId), value])
      : await dbRun('UPDATE network_settings SET value=? WHERE key=? AND value=?', [value, key(userId), raw]);
    const { changes, count } = result as { changes?: number | bigint; count?: number };
    if (Number(changes ?? count ?? 0) > 0) { await dropUnused(userId, look, next); return next; }
  }
  throw new ApiError('Your profile was being saved somewhere else. Try again.', 409);
}

const avatarOf = async (userId: number) => String((await dbGet<{ avatar_url: string }>('SELECT avatar_url FROM users WHERE id=?', [userId]))?.avatar_url || '');
const coverOf = async (userId: number) => String((await dbGet<{ cover_url: string }>('SELECT p.cover_url FROM social_profiles p JOIN identity_users i ON i.id=p.user_id WHERE i.legacy_user_id=?', [userId]))?.cover_url || '');
/** Whether the account still has this photo, shown or not. */
const isCurrent = async (userId: number, url: string) => await avatarOf(userId) === url || await coverOf(userId) === url;

/** What the account's banner shows the file as: a size of its current picture, or the cover it shows, in any size. Null
    means the banner does not make it public. With `own`, for the member, a cover they have not shown counts too. */
export async function lookUsesMedia(userId: number, id: string, own = false): Promise<'picture' | 'cover' | null> {
  const { look } = await readRow(userId);
  if (look.picture?.sizes.some(size => size.id === id) && await avatarOf(userId) === look.picture.url) return 'picture';
  const cover = own ? await coverOf(userId) : look.shown;
  if (!cover || (cover !== mediaPath(id) && !(look.cover?.url === cover && look.cover.sizes.some(size => size.id === id)))) return null;
  return own || await coverOf(userId) === cover ? 'cover' : null;
}

/** Whether the file is the account's cover, in any size, while they keep it hidden. */
export async function keepsCoverHidden(userId: number, id: string) {
  return await lookUsesMedia(userId, id, true) === 'cover' && !await lookUsesMedia(userId, id);
}

function output(url: string, stored: StoredPicture | null): LookPicture | null {
  if (!url) return null;
  return stored?.url === url ? { url, width: stored.width, height: stored.height, sizes: stored.sizes.map(size => ({ url: mediaPath(size.id), width: size.width })) } : { url, width: 0, height: 0, sizes: [] };
}

/** The banner as a visitor may see it. Across a block, only what the account card already shows. `own` is for the member
    themselves, who is also told about a cover they have not shown. */
export async function publicLook(target: Pick<DbRow, 'id' | 'avatar_url'>, { blocked = false, own = false } = {}): Promise<ProfileLook> {
  const userId = Number(target.id), avatar = String(target.avatar_url || '');
  const { look } = await readRow(userId);
  if (blocked) return { ...cleanChoices({ background: look.choices.background }), picture: output(avatar, null), cover_picture: null };
  const saved = await coverOf(userId), cover = output(/^(https:\/\/|\/api\/social\/media\/)/i.test(saved) ? saved : '', look.cover);
  const shown = cover?.url === look.shown;
  return { ...look.choices, picture: output(avatar, look.picture), cover_picture: shown ? cover : null, ...(own && cover && !shown ? { hidden_cover: cover } : {}) };
}

/** A file in the Blob store is opened with a link that keeps working for hours, so hiding the cover would not close it. */
async function checkCanShow(url: string) {
  if (url.startsWith(mediaPath('')) && await storedMedia(url.slice(mediaPath('').length))) throw new ApiError('Upload this image as your cover to show it.', 400);
}

/** Shows visitors the cover the member already has. `url` is the one they were looking at, so a cover that was changed
    somewhere else in the meantime is never shown by mistake. */
export async function showCover(user: UserRow, url: string) {
  if (!url || await coverOf(Number(user.id)) !== url) throw new ApiError('Your cover was changed somewhere else. Reload and try again.', 409);
  await checkCanShow(url);
  await change(Number(user.id), look => ({ ...look, shown: url }));
  await dbRun('INSERT INTO audit(actor,action,object_id,created) VALUES(?,?,?,?)', [user.id, 'profile.cover_shown', null, now()]);
}

/** Takes the cover off the profile. The member keeps it, and can show it again. */
export async function hideCover(userId: number) {
  if (!(await readRow(userId)).look.shown) return;
  await change(userId, look => ({ ...look, shown: '' }));
  await dbRun('INSERT INTO audit(actor,action,object_id,created) VALUES(?,?,?,?)', [userId, 'profile.cover_hidden', null, now()]);
}

/** Makes a file the member's profile picture or cover ('' removes it). Each leaves the other alone. A cover is shown to
    visitors only with `show`; without it, it is saved for the member alone. */
export async function setProfilePicture(user: UserRow, kind: 'avatar' | 'cover', url: string, sizes: { width: number; height: number; copies: Array<{ id: string; width: number }> } | null = null, show = false) {
  const identity = await ensureIdentityUserForLegacy(Number(user.id));
  if (kind === 'avatar') await dbRun('UPDATE users SET avatar_url=? WHERE id=?', [url, user.id]);
  const existing = await dbRun(kind === 'avatar'
    ? 'UPDATE social_profiles SET avatar_url=?,updated_at=? WHERE user_id=?'
    : 'UPDATE social_profiles SET cover_url=?,updated_at=? WHERE user_id=?', [url, now() * 1000, identity.id]);
  const changed = Number((existing as { changes?: number; count?: number })?.changes ?? (existing as { count?: number })?.count ?? 0);
  if (!changed) await dbRun('INSERT INTO social_profiles(user_id,avatar_url,cover_url,bio,website_url,is_private,updated_at) VALUES(?,?,?,?,?,?,?) ON CONFLICT(user_id) DO NOTHING', [identity.id, kind === 'avatar' ? url : String(user.avatar_url || ''), kind === 'cover' ? url : '', String(user.bio || ''), String(user.website_url || ''), dbBool(user.is_private), now() * 1000]);
  const stored = url && sizes ? { url, width: sizes.width, height: sizes.height, sizes: sizes.copies } : null;
  const { raw, look } = await readRow(Number(user.id));
  if (kind === 'avatar') { if (stored || (raw && look.picture)) await change(Number(user.id), current => ({ ...current, picture: stored })); }
  // Last, so that a cover whose choice could not be saved stays hidden.
  else if (stored || show || look.cover || look.shown) await change(Number(user.id), current => ({ ...current, cover: stored, shown: show ? url : '' }));
  await dbRun('INSERT INTO audit(actor,action,object_id,created) VALUES(?,?,?,?)', [user.id, `profile.${kind}`, user.id, now()]);
}

/** Uses the current profile picture as the cover too. It is a copy of the choice: changing one later does not change the other. */
export async function usePictureAsCover(user: UserRow, show: boolean) {
  const avatar = await avatarOf(Number(user.id));
  if (!avatar) throw new ApiError('Add a profile picture first.', 400);
  if (show) await checkCanShow(avatar);
  const { look } = await readRow(Number(user.id));
  const picture = look.picture?.url === avatar && look.picture.sizes.length ? look.picture : null;
  await setProfilePicture(user, 'cover', picture ? mediaPath(picture.sizes[picture.sizes.length - 1].id) : avatar, picture ? { width: picture.width, height: picture.height, copies: picture.sizes } : null, show);
}

export async function saveLookChoices(user: UserRow, choices: unknown) {
  const clean = cleanChoices(choices);
  await change(Number(user.id), look => ({ ...look, choices: clean }));
}

/** Part of deleting an account. */
export async function removeLook(userId: number) {
  await dbRun('DELETE FROM network_settings WHERE key=?', [key(userId)]);
}
