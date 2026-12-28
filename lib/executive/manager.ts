import 'server-only';

import type { UserRow } from '@/lib/auth';
import { dbGet } from '@/lib/db';
import { ApiError } from '@/lib/http';
import { deleteOwnedRecord, updateOwnedRecord } from '@/lib/sir';
import { createLivePost, mediaForUser } from '@/lib/social';
import { currentWelcomePost, setWelcomePost } from '@/lib/welcome-post';
import { executiveAccount, executiveIdentity } from './identity';
import { ownExecutiveProfile, publishExecutiveProfile, saveExecutiveDraft } from './profile';
import { executiveUsesMedia } from './store';

/* Kym keeps Sir William's executive profile and welcome post for him, signed in as Kym. It goes one way, and covers only
   these two things: not his account, his messages or any other post. Everything saved here belongs to his account, and
   the activity log names Kym. Both identities are checked on every request, as for an executive's own profile. */

/** Whether this account may manage Sir William's profile: Kym's verified identity, and the owner role with it. The
    engineering designation alone opens nothing. */
export async function managesSirWilliam(user: UserRow) {
  return String(user.role || '').toLowerCase() === 'owner' && (await executiveIdentity(Number(user.id)))?.slug === 'kym-feltus';
}

/** Sir William's account, for the one person who manages his profile. No request says whose profile it is. */
export async function managedAccount(user: UserRow): Promise<UserRow> {
  if (!await managesSirWilliam(user)) throw new ApiError('This account can’t manage another profile.', 403);
  const executive = await executiveAccount('sir-william');
  const account = executive && await dbGet<UserRow>('SELECT * FROM users WHERE id=?', [executive.id]);
  if (!account) throw new ApiError('Sir William’s account could not be verified.', 409);
  return account;
}

export const managedProfile = async (user: UserRow) => ownExecutiveProfile(await managedAccount(user));
export const saveManagedDraft = async (user: UserRow, version: unknown, content: unknown) => saveExecutiveDraft(await managedAccount(user), version, content, user);
export const publishManagedProfile = async (user: UserRow, version: unknown, published: boolean) => publishExecutiveProfile(await managedAccount(user), version, published, user);

/** A file in his executive profile, draft included. No other file of his. */
export async function managedMedia(user: UserRow, id: string) {
  const account = await managedAccount(user);
  if (!/^[a-zA-Z0-9_-]{20,80}$/.test(id) || !await executiveUsesMedia(Number(account.id), id)) throw new ApiError('Media unavailable.', 404);
  return mediaForUser(id, account);
}

export const managedWelcome = async (user: UserRow) => { await managedAccount(user); return { post: await currentWelcomePost() }; };

/** Deletes the welcome post. */
export async function deleteManagedWelcome(user: UserRow) {
  const account = await managedAccount(user);
  const existing = await currentWelcomePost();
  if (!existing) throw new ApiError('There is no welcome post.', 404);
  await deleteOwnedRecord(existing.id, account, 'post', { actor: Number(user.id), action: 'managed_welcome.delete' });
  return { post: null };
}

/** Writes the welcome post as his, or changes the one there is, and pins or unpins it. */
export async function saveManagedWelcome(user: UserRow, data: { title: string; body: string; pinned: boolean }) {
  const account = await managedAccount(user);
  const existing = await currentWelcomePost();
  if (existing) {
    const row = await dbGet<{ kind: string; extra: unknown; visibility: string; state: string }>('SELECT kind,extra,visibility,state FROM records WHERE id=? AND owner=?', [existing.id, account.id]);
    if (!row) throw new ApiError('Content unavailable.', 404);
    await updateOwnedRecord(existing.id, account, { kind: row.kind, title: data.title, body: data.body, extra: typeof row.extra === 'string' ? row.extra : JSON.stringify(row.extra ?? {}), visibility: row.visibility, state: row.state });
    await setWelcomePost(account, existing.id, data.pinned, user);
  } else {
    const { id } = await createLivePost(account, { title: data.title, body: data.body, format: 'text', visibility: 'public', state: 'published' });
    try { await setWelcomePost(account, id, data.pinned, user); } catch (error) {
      // Somebody else marked one at the same moment. This copy must not stay behind as an ordinary post.
      await deleteOwnedRecord(id, account, 'post', { actor: Number(user.id), action: 'managed_welcome.delete' });
      throw error;
    }
  }
  return { post: await currentWelcomePost() };
}
