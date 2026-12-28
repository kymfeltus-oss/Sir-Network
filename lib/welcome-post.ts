import 'server-only';

import { now, type UserRow } from '@/lib/auth';
import { dbGet, dbRun, dbTransaction } from '@/lib/db';
import { executiveAccount, executiveAccountId } from '@/lib/executive/identity';
import { readExecutiveRow, type ExecutiveContent } from '@/lib/executive/store';
import { ApiError } from '@/lib/http';
import { findRecord } from '@/lib/sir';

/* Sir William's welcome post: one ordinary post of his, with its own likes, comments and reports like any other. One
   network_settings row says which post it is and whether it is pinned. While pinned it is the first post on his profile,
   and the first post in the feed of a member who joined after it was published, for that member's first day in Social.
   Who Sir William is comes only from the verified executive identity. */

const KEY = 'welcome_post';
const FEATURED_FOR = 86_400;

type Welcome = { id: number; pinned: boolean; owner: number; created: number; designation: string };

/** The marked post, or null: none marked, his identity is not verified, or the post is gone or taken down. */
async function readWelcome(): Promise<Welcome | null> {
  const account = await executiveAccount('sir-william');
  const raw = account && (await dbGet<{ value: string }>('SELECT value FROM network_settings WHERE key=?', [KEY]))?.value;
  if (!account || !raw) return null;
  let saved: { id?: unknown; pinned?: unknown };
  try { saved = JSON.parse(raw); } catch { console.error('[welcome-post] unreadable setting'); return null; }
  const post = await dbGet<{ created: number }>("SELECT created FROM records WHERE id=? AND owner=? AND kind='post' AND state='published'", [Number(saved.id) || 0, account.id]);
  return post ? { id: Number(saved.id), pinned: saved.pinned === true, owner: account.id, created: Number(post.created), designation: account.identity.designation } : null;
}

export type WelcomeLayer = { pinned: boolean; designation: string; portrait: string | null; signature: string | null };
type ListedItem = { id?: unknown; owner?: unknown; owner_handle?: unknown; can_edit?: unknown; state?: unknown; visibility?: unknown; social?: { format?: unknown } };

/** What cards add to a post: its presentation if it is the welcome post, or, for himself while there is none, that this text post can become it. */
export async function welcomeFields(items: ListedItem[]): Promise<(item: ListedItem) => { welcome?: WelcomeLayer; welcome_offer?: boolean }> {
  const owner = executiveAccountId('sir-william');
  const his = items.filter(item => owner && Number(item.owner) === owner);
  if (!his.length || !await executiveAccount('sir-william')) return () => ({});
  const welcome = await readWelcome();
  if (!welcome) return item => Number(item.owner) === owner && item.can_edit && item.state === 'published' && item.visibility === 'public' && item.social?.format === 'text' ? { welcome_offer: true } : {};
  const card = his.find(item => Number(item.id) === welcome.id);
  if (!card) return () => ({});
  const look = (await readExecutiveRow(owner)).settings.published;
  // The pictures of his published profile, served under its own rules.
  const url = (slot: keyof Pick<ExecutiveContent, 'portrait' | 'signature'>) => look?.[slot] ? `/api/social/accounts/${encodeURIComponent(String(card.owner_handle || ''))}/executive/${slot}?v=${encodeURIComponent(look[slot])}` : null;
  const layer = { pinned: welcome.pinned, designation: welcome.designation, portrait: url('portrait'), signature: url('signature') };
  return item => Number(item.id) === welcome.id && Number(item.owner) === owner ? { welcome: layer } : {};
}

/** The pinned welcome post for the top of its author's profile, if this visitor may see it. */
export async function pinnedWelcome(profileId: number, viewer: UserRow | null) {
  if (profileId !== executiveAccountId('sir-william')) return null;
  const welcome = await readWelcome();
  return welcome?.pinned ? findRecord(welcome.id, viewer) : null;
}

/** The pinned welcome post, if it opens this member's feed. Their first feed is remembered in the table of who has seen what. */
export async function welcomeForFeed(user: UserRow) {
  const welcome = await readWelcome();
  if (!welcome?.pinned || Number(user.id) === welcome.owner || Number(user.created) < welcome.created) return null;
  const record = await findRecord(welcome.id, user);
  if (!record) return null;
  const first = await dbGet<{ created: number }>('SELECT created FROM social_story_views WHERE story_id=? AND user_id=?', [welcome.id, user.id]);
  if (first) return Number(first.created) > now() - FEATURED_FOR ? record : null;
  await dbRun('INSERT INTO social_story_views(story_id,user_id,created) VALUES(?,?,?) ON CONFLICT DO NOTHING', [welcome.id, user.id, now()]);
  return record;
}

/** The words of the welcome post and whether it is pinned, or null while there is none. */
export async function currentWelcomePost() {
  const welcome = await readWelcome();
  const post = welcome && await dbGet<{ title: string; body: string }>('SELECT title,body FROM records WHERE id=?', [welcome.id]);
  return post ? { id: welcome.id, title: String(post.title || ''), body: String(post.body || ''), pinned: welcome.pinned } : null;
}

/** Pins or unpins the welcome post. Only for Sir William's own account, and only one post can ever be it. `by` is who is
    signed in: himself, or whoever manages his profile (lib/executive/manager.ts). */
export async function setWelcomePost(user: UserRow, id: unknown, pinned: boolean, by = user) {
  const account = await executiveAccount('sir-william');
  if (!account || account.id !== Number(user.id)) throw new ApiError('Only Sir William can pin the welcome post.', 403);
  if (typeof id !== 'number' || !Number.isSafeInteger(id) || id < 1) throw new ApiError('Choose a post.', 400);
  const existing = await readWelcome();
  if (existing && existing.id !== id) throw new ApiError('There is already a welcome post. Edit that one instead.', 409);
  const record = existing ? null : await findRecord(id, user);
  if (!existing && !(record && Number(record.owner) === account.id && record.kind === 'post' && record.state === 'published' && record.visibility === 'public' && (record.extra.format || 'text') === 'text')) throw new ApiError('The welcome post must be one of your own public text posts.', 400);
  await dbTransaction(async () => {
    await dbRun('INSERT INTO network_settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', [KEY, JSON.stringify({ id, pinned })]);
    // No object id: deleting a post looks for its number in this table.
    await dbRun('INSERT INTO audit(actor,action,object_id,created) VALUES(?,?,?,?)', [by.id, `${Number(by.id) === Number(user.id) ? 'welcome_post' : 'managed_welcome'}.${pinned ? 'pin' : 'unpin'}`, null, now()]);
  });
  return { ok: true, id, pinned };
}
