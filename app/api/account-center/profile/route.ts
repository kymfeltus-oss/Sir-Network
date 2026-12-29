import { NextResponse } from 'next/server';
import { currentUser } from '@/lib/auth';
import { accountCenterPayload } from '@/lib/account-center';
import { checkPrivacyChoice, savePrivacyChoice } from '@/lib/account-privacy';
import { dbBool, dbGet, dbRun, dbTransaction } from '@/lib/db';
import { ApiError, authRequired, handleError, readJson, refuseObjectionable } from '@/lib/http';
import { hideCover } from '@/lib/profile-look-store';
import { ensureIdentityUserForLegacy } from '@/lib/session-security';

export const runtime = 'nodejs';

function textField(value: unknown, field: string, max: number) {
  if (typeof value !== 'string' || value.trim().length > max) throw new ApiError(`${field} is too long.`, 400);
  refuseObjectionable(value);
  return value.trim();
}

function profileUrl(value: unknown, field: string) {
  const clean = textField(value, field, 2_000);
  if (!clean) return '';
  if (clean.startsWith('/')) return clean;
  try {
    const url = new URL(clean);
    if (url.protocol !== 'https:') throw new Error('protocol');
    return url.toString();
  } catch {
    throw new ApiError(`${field} must be an HTTPS URL or a local path.`, 400);
  }
}

export async function PATCH(request: Request) {
  try {
    const user = authRequired(await currentUser(request));
    const data = await readJson(request);
    const identity = await ensureIdentityUserForLegacy(Number(user.id));
    const current = await dbGet<any>('SELECT * FROM social_profiles WHERE user_id=?', [identity.id]);
    const bio = data.bio === undefined ? String(current?.bio || user.bio || '') : textField(data.bio, 'Bio', 150);
    const pronouns = data.pronouns === undefined ? String(current?.pronouns || '') : textField(data.pronouns, 'Pronouns', 60);
    const websiteUrl = data.website_url === undefined ? String(current?.website_url || user.website_url || '') : profileUrl(data.website_url, 'Website');
    const avatarUrl = data.avatar_url === undefined ? String(current?.avatar_url || user.avatar_url || '') : profileUrl(data.avatar_url, 'Avatar');
    const coverUrl = data.cover_url === undefined ? String(current?.cover_url || '') : profileUrl(data.cover_url, 'Cover photo');
    const category = data.category_label === undefined ? String(current?.category_label || '') : textField(data.category_label, 'Category', 80);
    const allowTagging = data.allow_tagging === undefined ? String(current?.allow_tagging || 'everyone') : String(data.allow_tagging);
    if (!['everyone', 'following', 'no_one'].includes(allowTagging)) throw new ApiError('Choose a valid tagging setting.', 400);
    const isPrivate = data.is_private === undefined ? Boolean(user.is_private) : data.is_private;
    if (typeof isPrivate !== 'boolean') throw new ApiError('Privacy must be public or private.', 400);
    await checkPrivacyChoice(user, isPrivate);
    const showActivity = data.show_activity_status === undefined ? Boolean(current?.show_activity_status ?? true) : data.show_activity_status;
    if (typeof showActivity !== 'boolean') throw new ApiError('Activity status must be true or false.', 400);
    const fullName = data.full_name === undefined ? String(user.name || '') : textField(data.full_name, 'Name', 80);
    if (!fullName) throw new ApiError('Name is required.', 400);
    const at = Date.now();
    await dbTransaction(async () => {
      await dbRun('UPDATE identity_users SET full_name=?,updated_at=? WHERE id=?', [fullName, at, identity.id]);
      await dbRun('UPDATE users SET name=?,bio=?,website_url=?,avatar_url=? WHERE id=?', [fullName, bio, websiteUrl, avatarUrl, user.id]);
      await dbRun('INSERT INTO social_profiles(user_id,avatar_url,cover_url,bio,pronouns,website_url,category_label,is_private,allow_tagging,show_activity_status,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET avatar_url=excluded.avatar_url,cover_url=excluded.cover_url,bio=excluded.bio,pronouns=excluded.pronouns,website_url=excluded.website_url,category_label=excluded.category_label,is_private=excluded.is_private,allow_tagging=excluded.allow_tagging,show_activity_status=excluded.show_activity_status,updated_at=excluded.updated_at', [identity.id, avatarUrl, coverUrl, bio, pronouns || null, websiteUrl || null, category || null, dbBool(isPrivate), allowTagging, dbBool(showActivity), at]);
      // Another cover is hidden until it is shown from the profile, even one that was shown before.
      if (coverUrl !== String(current?.cover_url || '')) await hideCover(Number(user.id));
      await savePrivacyChoice(Number(user.id), isPrivate);
    });
    return NextResponse.json({ ok: true, account: await accountCenterPayload({ ...user, name: fullName, bio, website_url: websiteUrl, avatar_url: avatarUrl, is_private: isPrivate }, request) }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return handleError(error);
  }
}
