import { NextResponse } from 'next/server';
import { currentUser, now } from '@/lib/auth';
import { dbBool, dbGet, dbRun } from '@/lib/db';
import { ApiError, authRequired, handleError, readJson, safeUrl, text } from '@/lib/http';

export const runtime = 'nodejs';

const STEPS = ['profile_picture', 'bio', 'privacy', 'interests', 'people', 'complete'] as const;
type SetupStep = typeof STEPS[number];

function setupStep(value: unknown): SetupStep {
  const step = typeof value === 'string' ? value : '';
  if (!STEPS.includes(step as SetupStep)) throw new ApiError('Choose a valid profile setup step.', 400);
  return step as SetupStep;
}

function isUnder18(dateOfBirth: unknown, birthYear: unknown) {
  if (typeof dateOfBirth === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dateOfBirth)) {
    const birth = new Date(`${dateOfBirth}T00:00:00.000Z`);
    const today = new Date();
    let age = today.getUTCFullYear() - birth.getUTCFullYear();
    if (today.getUTCMonth() < birth.getUTCMonth() || (today.getUTCMonth() === birth.getUTCMonth() && today.getUTCDate() < birth.getUTCDate())) age -= 1;
    return age < 18;
  }
  return Number.isInteger(Number(birthYear)) && new Date().getUTCFullYear() - Number(birthYear) < 18;
}

function interestsFrom(value: unknown) {
  if (Array.isArray(value)) return value.filter(item => typeof item === 'string').map(item => item.trim()).filter(Boolean).slice(0, 12);
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value);
      if (Array.isArray(parsed)) return interestsFrom(parsed);
    } catch { /* legacy comma separated interests are handled below */ }
    return value.split(',').map(item => item.trim()).filter(Boolean).slice(0, 12);
  }
  return [] as string[];
}

async function stateFor(user: { id: number; name: string; handle: string; bio?: string; website_url?: string; avatar_url?: string; is_private?: boolean | number; birth_year?: number | null; interests_json?: string | string[]; onboarding_completed?: boolean | number }) {
  const identity = await dbGet<any>('SELECT id,date_of_birth,onboarding_step,onboarding_completed FROM identity_users WHERE legacy_user_id=?', [user.id]);
  const profile = identity ? await dbGet<any>('SELECT avatar_url,cover_url,bio,pronouns,website_url,is_private FROM social_profiles WHERE user_id=?', [identity.id]) : null;
  const interests = interestsFrom(user.interests_json);
  const minor = isUnder18(identity?.date_of_birth, user.birth_year);
  const completed = Boolean(user.onboarding_completed) || Boolean(identity?.onboarding_completed);
  return {
    step: completed ? 'complete' : String(identity?.onboarding_step || 'profile_picture'),
    completed,
    minor,
    user: { id: Number(user.id), name: user.name, handle: user.handle, avatar_url: String(profile?.avatar_url || user.avatar_url || ''), bio: String(profile?.bio ?? user.bio ?? ''), website_url: String(profile?.website_url ?? user.website_url ?? ''), pronouns: String(profile?.pronouns || ''), is_private: minor || Boolean(profile?.is_private ?? user.is_private), interests }
  };
}

async function updateSocialProfile(userId: number, input: { bio?: string; pronouns?: string; websiteUrl?: string; isPrivate?: boolean }, step: SetupStep) {
  const identity = await dbGet<{ id: number }>('SELECT id FROM identity_users WHERE legacy_user_id=?', [userId]);
  if (!identity) return;
  const existing = await dbGet<any>('SELECT avatar_url,cover_url,bio,pronouns,website_url,is_private,allow_tagging,show_activity_status FROM social_profiles WHERE user_id=?', [identity.id]);
  const bio = input.bio ?? String(existing?.bio || '');
  const pronouns = input.pronouns ?? String(existing?.pronouns || '');
  const website = input.websiteUrl ?? String(existing?.website_url || '');
  const isPrivate = input.isPrivate ?? Boolean(existing?.is_private);
  await dbRun('INSERT INTO social_profiles(user_id,avatar_url,cover_url,bio,pronouns,website_url,is_private,allow_tagging,show_activity_status,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET bio=excluded.bio,pronouns=excluded.pronouns,website_url=excluded.website_url,is_private=excluded.is_private,updated_at=excluded.updated_at', [identity.id, String(existing?.avatar_url || ''), String(existing?.cover_url || ''), bio, pronouns || null, website || null, dbBool(isPrivate), String(existing?.allow_tagging || 'everyone'), dbBool(existing?.show_activity_status !== false), now() * 1000]);
  await dbRun('UPDATE identity_users SET onboarding_step=?,updated_at=? WHERE id=?', [step, now() * 1000, identity.id]);
}

export async function GET(request: Request) {
  try {
    const user = authRequired(await currentUser(request));
    return NextResponse.json(await stateFor(user), { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) { return handleError(error); }
}

export async function PATCH(request: Request) {
  try {
    const data = await readJson(request);
    const user = authRequired(await currentUser(request));
    const step = setupStep(data.step);
    const minor = isUnder18((await dbGet<any>('SELECT date_of_birth FROM identity_users WHERE legacy_user_id=?', [user.id]))?.date_of_birth, user.birth_year);

    if (step === 'bio') {
      const bio = text(data.bio ?? '', 'bio', 150, false);
      const pronouns = text(data.pronouns ?? '', 'pronouns', 40, false);
      const website = safeUrl(text(data.website_url ?? '', 'website_url', 500, false));
      await dbRun('UPDATE users SET bio=?,website_url=? WHERE id=?', [bio, website, user.id]);
      await updateSocialProfile(user.id, { bio, pronouns, websiteUrl: website }, 'privacy');
    } else if (step === 'privacy') {
      const requested = typeof data.is_private === 'boolean' ? data.is_private : Boolean(user.is_private);
      const isPrivate = minor || requested;
      await dbRun('UPDATE users SET is_private=? WHERE id=?', [dbBool(isPrivate), user.id]);
      await updateSocialProfile(user.id, { isPrivate }, 'interests');
    } else if (step === 'interests') {
      const interests = interestsFrom(data.interests);
      if (interests.length < 3) throw new ApiError('Choose at least 3 interests.', 400);
      if (interests.some(item => item.length > 40)) throw new ApiError('Each interest must be 40 characters or fewer.', 400);
      await dbRun('UPDATE users SET interests=?,interests_json=? WHERE id=?', [interests.join(', '), JSON.stringify(interests), user.id]);
      const identity = await dbGet<{ id: number }>('SELECT id FROM identity_users WHERE legacy_user_id=?', [user.id]);
      if (identity) await dbRun('UPDATE identity_users SET onboarding_step=?,updated_at=? WHERE id=?', ['people', now() * 1000, identity.id]);
    } else if (step === 'complete') {
      await dbRun('UPDATE users SET onboarding_completed=? WHERE id=?', [dbBool(true), user.id]);
      const identity = await dbGet<{ id: number }>('SELECT id FROM identity_users WHERE legacy_user_id=?', [user.id]);
      if (identity) await dbRun('UPDATE identity_users SET onboarding_step=?,onboarding_completed=?,updated_at=? WHERE id=?', ['complete', dbBool(true), now() * 1000, identity.id]);
      await dbRun('INSERT INTO audit(actor,action,object_id,created) VALUES(?,?,?,?)', [user.id, 'onboarding.social_profile_complete', user.id, now()]);
    } else if (step === 'profile_picture') {
      const identity = await dbGet<{ id: number }>('SELECT id FROM identity_users WHERE legacy_user_id=?', [user.id]);
      if (identity) await dbRun('UPDATE identity_users SET onboarding_step=?,updated_at=? WHERE id=?', ['bio', now() * 1000, identity.id]);
    } else if (step === 'people') {
      const identity = await dbGet<{ id: number }>('SELECT id FROM identity_users WHERE legacy_user_id=?', [user.id]);
      if (identity) await dbRun('UPDATE identity_users SET onboarding_step=?,updated_at=? WHERE id=?', ['people', now() * 1000, identity.id]);
    }
    const fresh = await dbGet<any>('SELECT * FROM users WHERE id=?', [user.id]);
    return NextResponse.json(await stateFor(fresh || user), { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) { return handleError(error); }
}
