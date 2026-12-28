import crypto from 'node:crypto';
import { databaseMode, dbAll, dbBool, dbGet, dbInsert, dbRun, dbTransaction, ensureDatabaseSchema, officialSocialDb, type DbRow } from './db';
import { type UserRow, now } from './auth';
import { ApiError } from './http';
import { commentOutput, extraText, findRecord, listRecords, parseExtra, recordOutput, socialItem, type CommentRow, type RecordRow } from './sir';
import type { CatalogMediaRow } from './live/catalog-media';
import { executiveUsesMedia } from './executive/store';
import { lookUsesMedia } from './profile-look-store';
import { mediaIdsOf, ownsStoredMedia, removeUnusedMedia, storedMedia, storedMediaLink } from './social-storage';
import { CYCLE_COMMENT_TEMPLATES, CYCLE_POST_TEMPLATES, CYCLE_STORY_TEMPLATES, insertOfficialRecord, officialArtDataUri } from './official-social.mjs';
import { blockedPair, suspendedAccount } from './suspension';
import { pinnedWelcome, welcomeFields } from './welcome-post';

export const SOCIAL_PAGE_LIMIT = 24;
const MAX_MEDIA_BYTES = 25 * 1024 * 1024;
const MEDIA_ID = /^[a-zA-Z0-9_-]{20,80}$/;

export type SocialFormat = 'text' | 'photo' | 'video' | 'audio' | 'poll' | 'story' | 'reel';
export type MessageMode = 'off' | 'following' | 'all';

export function validateSocialPost(format: string, media: string, visibility: string, state: string) {
  if (!['text', 'photo', 'video', 'audio', 'poll', 'story', 'reel'].includes(format) || !['public', 'members', 'circle'].includes(visibility) || !['draft', 'published'].includes(state)) throw new Error('Invalid social content settings.');
  if (['photo', 'video', 'audio', 'story', 'reel'].includes(format) && !media) throw new Error('Upload media before publishing this format.');
  if (format === 'story' && (visibility !== 'public' || state !== 'published')) throw new Error('Stories publish publicly and immediately.');
}

function boundedLimit(value: unknown, fallback = SOCIAL_PAGE_LIMIT) {
  const parsed = Number(value || fallback);
  return Math.min(50, Math.max(1, Number.isFinite(parsed) ? Math.floor(parsed) : fallback));
}

export function boundedText(value: unknown, max: number, field: string, required = true) {
  const text = typeof value === 'string' ? value.trim() : '';
  if (required && !text) throw new ApiError(`${field} is required.`, 400);
  if (text.length > max) throw new ApiError(`${field} is too long.`, 400);
  return text;
}

export function mediaId(value: unknown) {
  const id = typeof value === 'string' ? value.trim() : '';
  if (!MEDIA_ID.test(id)) throw new ApiError('Invalid media reference.', 400);
  return id;
}

export function mediaIdList(value: unknown) {
  const values = Array.isArray(value) ? value : typeof value === 'string' && value ? [value] : [];
  return values.slice(0, 10).map(mediaId);
}

export function optionsList(value: unknown) {
  if (!Array.isArray(value)) return [] as string[];
  const options = value.map(item => typeof item === 'string' ? item.trim().slice(0, 120) : '').filter(Boolean).slice(0, 4);
  if (options.length && (options.length < 2 || new Set(options.map(item => item.toLowerCase())).size !== options.length)) {
    throw new ApiError('Polls require two to four unique options.', 400);
  }
  return options;
}

export async function isBlocked(viewerId: number, targetId: number) {
  if (!viewerId || !targetId || viewerId === targetId) return false;
  return Boolean(await dbGet('SELECT 1 AS ok FROM blocks WHERE (user_id=? AND blocked_id=?) OR (user_id=? AND blocked_id=?)', [viewerId, targetId, targetId, viewerId]));
}

/** Whether this viewer may see who an account follows and who follows it: not across a block, and a private account shows only its approved followers. */
export async function followListAccess(target: { id: number; is_private: unknown }, viewer: UserRow | null): Promise<'open' | 'private' | 'blocked'> {
  const viewerId = Number(viewer?.id || 0);
  if (await isBlocked(viewerId, Number(target.id))) return 'blocked';
  if (!target.is_private || viewerId === Number(target.id)) return 'open';
  return viewerId && await dbGet('SELECT 1 AS ok FROM follows WHERE follower_id=? AND following_id=?', [viewerId, target.id]) ? 'open' : 'private';
}

export async function setBlocked(user: UserRow, targetId: number, active: boolean) {
  if (!Number.isSafeInteger(targetId) || targetId < 1 || targetId === user.id) throw new ApiError('Account unavailable.', 400);
  const target = await dbGet('SELECT id FROM users WHERE id=?', [targetId]);
  if (!target) throw new ApiError('Account unavailable.', 404);
  await dbTransaction(async () => {
    if (active) {
      await dbRun('INSERT INTO blocks(user_id,blocked_id) VALUES(?,?) ON CONFLICT DO NOTHING', [user.id, targetId]);
      await dbRun('DELETE FROM follows WHERE (follower_id=? AND following_id=?) OR (follower_id=? AND following_id=?)', [user.id, targetId, targetId, user.id]);
      await dbRun('DELETE FROM social_follow_requests WHERE (requester=? AND target=?) OR (requester=? AND target=?)', [user.id, targetId, targetId, user.id]);
    } else {
      await dbRun('DELETE FROM blocks WHERE user_id=? AND blocked_id=?', [user.id, targetId]);
    }
  });
  return { blocked: active };
}

export async function accountCard(target: DbRow, viewer: UserRow | null) {
  const { socialAccountPayload } = await import('./sir');
  const card = await socialAccountPayload(target, viewer);
  const privateAccount = Boolean(target.is_private);
  const request = viewer && Number(viewer.id) !== Number(target.id)
    ? await dbGet('SELECT 1 AS ok FROM social_follow_requests WHERE requester=? AND target=? AND status=?', [viewer.id, target.id, 'pending'])
    : null;
  const { badge: _badge, badge_label: _badgeLabel, is_automated: _automated, ...cleanCard } = card as typeof card & { badge?: unknown; badge_label?: unknown; is_automated?: unknown };
  return { ...cleanCard, bio: target.is_automated ? '' : String(cleanCard.bio || ''), private: privateAccount, follow_request_pending: Boolean(request), blocked: Boolean(viewer && await dbGet('SELECT 1 AS ok FROM blocks WHERE user_id=? AND blocked_id=?', [viewer.id, target.id])) };
}

/**
 * Feed, Story and Reel cards: add each owner's avatar with one batched lookup.
 * (socialItem() leaves owner_avatar empty so per-record reads stay light.)
 */
export async function withOwnerProfiles<T extends { owner?: unknown }>(items: T[]) {
  const ids = [...new Set(items.map(item => Number(item.owner || 0)).filter(id => Number.isSafeInteger(id) && id > 0))];
  const rows = ids.length ? await dbAll<{ id: number; avatar_url: string }>(`SELECT id,avatar_url FROM users WHERE id IN (${ids.map(() => '?').join(',')})`, ids) : [];
  const byId = new Map(rows.map(row => [Number(row.id), row]));
  const welcome = await welcomeFields(items);
  return items.map(item => {
    const row = byId.get(Number(item.owner || 0));
    const { owner_badge: _ownerBadge, owner_badge_label: _ownerBadgeLabel, owner_is_automated: _ownerAutomated, ...cleanItem } = item as T & { owner_badge?: unknown; owner_badge_label?: unknown; owner_is_automated?: unknown };
    return { ...cleanItem, owner_avatar: String(row?.avatar_url || ''), ...welcome(item) };
  });
}

export async function searchAccounts(viewer: UserRow | null, query: string, before = 0, limit = SOCIAL_PAGE_LIMIT) {
  const uid = Number(viewer?.id || 0);
  const pageLimit = boundedLimit(limit);
  const where = [
    'NOT EXISTS (SELECT 1 FROM blocks b WHERE (b.user_id=? AND b.blocked_id=u.id) OR (b.blocked_id=? AND b.user_id=u.id))',
    "u.role<>'deleted'",
    `NOT ${suspendedAccount('u.id')}`
  ];
  const params: unknown[] = [uid, uid];
  const q = query.trim().slice(0, 100);
  if (q) {
    const like = `%${q}%`;
    where.push('(LOWER(u.handle) LIKE LOWER(?) OR LOWER(u.name) LIKE LOWER(?))');
    params.push(like, like);
  }
  if (before) {
    where.push('u.id<?');
    params.push(before);
  }
  params.push(pageLimit + 1);
  const rows = await dbAll<DbRow>(`SELECT u.* FROM users u WHERE ${where.join(' AND ')} ORDER BY u.id DESC LIMIT ?`, params);
  const visible = rows.slice(0, pageLimit);
  const items = await Promise.all(visible.map(row => accountCard(row, viewer)));
  return { items, next: rows.length > pageLimit ? Number(items.at(-1)?.id || 0) : null, has_more: rows.length > pageLimit, limit: pageLimit };
}

export async function createNotice(recipient: number, actor: number, kind: string, objectId: number) {
  if (!recipient || !actor || recipient === actor || !objectId) return;
  if (await isBlocked(recipient, actor)) return;
  await dbRun('INSERT INTO social_notices(recipient,actor,kind,object_id,created) VALUES(?,?,?,?,?)', [recipient, actor, kind, objectId, now()]);
}

export async function notifyMentions(body: string, actor: UserRow, objectId: number) {
  const handles = [...body.matchAll(/(^|\s)@([a-zA-Z0-9_.-]{1,64})\b/g)].map(match => match[2].toLowerCase());
  if (!handles.length) return;
  const unique = [...new Set(handles)];
  for (const handle of unique) {
    const target = await dbGet<{ id: number }>('SELECT id FROM users WHERE LOWER(handle)=LOWER(?)', [handle]);
    if (target) await createNotice(Number(target.id), actor.id, 'mention', objectId);
  }
}

export async function listNotices(user: UserRow, unreadOnly = false, before = 0, limit = 30) {
  const pageLimit = boundedLimit(limit, 30);
  const where = ['n.recipient=?', `NOT ${blockedPair('n.actor')}`];
  const params: unknown[] = [user.id, user.id, user.id];
  if (unreadOnly) where.push('n.read_at IS NULL');
  if (before) { where.push('n.id<?'); params.push(before); }
  params.push(pageLimit + 1);
  const rows = await dbAll<DbRow>(`SELECT n.id,n.kind,n.object_id,n.created,n.read_at,u.id AS actor_id,u.handle AS actor_handle,u.name AS actor_name,u.avatar_url AS actor_avatar FROM social_notices n JOIN users u ON u.id=n.actor WHERE ${where.join(' AND ')} ORDER BY n.id DESC LIMIT ?`, params);
  const items = rows.slice(0, pageLimit).map(row => ({
    id: Number(row.id), kind: String(row.kind), object_id: Number(row.object_id), created: Number(row.created), read: row.read_at != null,
    actor: { id: Number(row.actor_id), handle: String(row.actor_handle || ''), name: String(row.actor_name || ''), avatar: String(row.actor_avatar || '') }
  }));
  return { items, unread: Number((await dbGet<{ count: number }>(`SELECT COUNT(*) AS count FROM social_notices WHERE recipient=? AND read_at IS NULL AND NOT ${blockedPair('actor')}`, [user.id, user.id, user.id]))?.count || 0), next: rows.length > pageLimit ? Number(items.at(-1)?.id || 0) : null, has_more: rows.length > pageLimit };
}

export async function markNoticesRead(user: UserRow, ids: number[] = []) {
  if (!ids.length) {
    await dbRun('UPDATE social_notices SET read_at=? WHERE recipient=? AND read_at IS NULL', [now(), user.id]);
    return;
  }
  for (const id of ids.slice(0, 100)) await dbRun('UPDATE social_notices SET read_at=? WHERE id=? AND recipient=?', [now(), id, user.id]);
}

export async function canMessage(sender: UserRow, recipientId: number) {
  if (sender.id === recipientId) throw new ApiError('You cannot message yourself.', 400);
  if (await isBlocked(sender.id, recipientId)) throw new ApiError('Messaging is unavailable for this account.', 403);
  const recipient = await dbGet<DbRow>('SELECT id FROM users WHERE id=?', [recipientId]);
  if (!recipient) throw new ApiError('Account unavailable.', 404);
  const preference = await dbGet<{ mode: MessageMode }>('SELECT mode FROM message_preferences WHERE user_id=?', [recipientId]);
  const mode = preference?.mode || 'off';
  if (mode === 'all') return;
  if (mode === 'following' && await dbGet('SELECT 1 AS ok FROM follows WHERE follower_id=? AND following_id=?', [recipientId, sender.id])) return;
  throw new ApiError('This account is not accepting messages from you.', 403);
}

export async function listConversations(user: UserRow) {
  const rows = await dbAll<DbRow>(`SELECT other_id, MAX(id) AS last_id FROM (
    SELECT recipient AS other_id,id FROM direct_messages WHERE sender=? AND removed=FALSE
    UNION ALL SELECT sender AS other_id,id FROM direct_messages WHERE recipient=? AND removed=FALSE
  ) messages WHERE NOT ${blockedPair('other_id')} GROUP BY other_id ORDER BY last_id DESC`, [user.id, user.id, user.id, user.id]);
  return Promise.all(rows.map(async row => {
    const other = await dbGet<DbRow>('SELECT id,handle,name,avatar_url FROM users WHERE id=?', [row.other_id]);
    const last = await dbGet<DbRow>('SELECT id,sender,recipient,body,created,read_at,kind,media,shared_record_id FROM direct_messages WHERE id=?', [row.last_id]);
    const unread = await dbGet<{ count: number }>('SELECT COUNT(*) AS count FROM direct_messages WHERE sender=? AND recipient=? AND read_at IS NULL AND removed=FALSE', [row.other_id, user.id]);
    return { person: other ? { id: Number(other.id), handle: String(other.handle), name: String(other.name), avatar: String(other.avatar_url || '') } : null, last: last ? messageOutput(last) : null, unread: Number(unread?.count || 0) };
  }));
}

export function messageOutput(row: DbRow) {
  return { id: Number(row.id), sender: Number(row.sender), recipient: Number(row.recipient), body: String(row.body || ''), created: Number(row.created), read_at: row.read_at == null ? null : Number(row.read_at), kind: String(row.kind || 'text'), media: String(row.media || ''), shared_record_id: row.shared_record_id == null ? null : Number(row.shared_record_id) };
}

export async function listThread(user: UserRow, peerId: number, before = 0, limit = 50) {
  if (await isBlocked(user.id, peerId)) throw new ApiError('Conversation unavailable.', 404);
  const pageLimit = boundedLimit(limit, 50);
  const where = ['removed=FALSE', '((sender=? AND recipient=?) OR (sender=? AND recipient=?))'];
  const params: unknown[] = [user.id, peerId, peerId, user.id];
  if (before) { where.push('id<?'); params.push(before); }
  params.push(pageLimit + 1);
  const rows = await dbAll<DbRow>(`SELECT id,sender,recipient,body,created,read_at,kind,media,shared_record_id FROM direct_messages WHERE ${where.join(' AND ')} ORDER BY id DESC LIMIT ?`, params);
  return { items: rows.slice(0, pageLimit).reverse().map(messageOutput), has_more: rows.length > pageLimit, next: rows.length > pageLimit ? Number(rows[pageLimit - 1]?.id || 0) : null };
}

export async function sendMessage(user: UserRow, recipientId: number, body: string, input: { kind?: string; media?: string; sharedRecordId?: number } = {}) {
  await canMessage(user, recipientId);
  const message = boundedText(body, 4000, 'Message', false);
  const kind = ['text', 'media', 'share'].includes(input.kind || '') ? input.kind : 'text';
  const media = input.media ? mediaId(input.media) : '';
  let sharedRecordId = input.sharedRecordId || null;
  if (sharedRecordId) {
    const visible = await findRecord(sharedRecordId, user);
    if (!visible) throw new ApiError('Shared content unavailable.', 404);
  }
  if (!message && !media && !sharedRecordId) throw new ApiError('Message content is required.', 400);
  const id = await dbInsert('INSERT INTO direct_messages(sender,recipient,body,created,kind,media,shared_record_id) VALUES(?,?,?,?,?,?,?)', [user.id, recipientId, message, now(), kind, media, sharedRecordId]);
  await createNotice(recipientId, user.id, 'message', id);
  return id;
}

export async function markThreadRead(user: UserRow, peerId: number) {
  await dbRun('UPDATE direct_messages SET read_at=? WHERE sender=? AND recipient=? AND read_at IS NULL', [now(), peerId, user.id]);
}

export async function reportMessage(user: UserRow, messageId: number, reason: string) {
  const message = await dbGet<DbRow>('SELECT id,sender,recipient FROM direct_messages WHERE id=? AND (sender=? OR recipient=?) AND removed=FALSE', [messageId, user.id, user.id]);
  if (!message) throw new ApiError('Message unavailable.', 404);
  if (Number(message.sender) === Number(user.id)) throw new ApiError("You can't report yourself.", 400);
  // One report per person and message: reporting it again opens the same one again.
  await dbRun("INSERT INTO message_reports(message_id,reporter,reason,created) VALUES(?,?,?,?) ON CONFLICT(message_id,reporter) DO UPDATE SET reason=excluded.reason,created=excluded.created,status='open'", [messageId, user.id, boundedText(reason, 500, 'Reason'), now()]);
  return { reported: true };
}

export async function createMedia(user: UserRow, file: File) {
  if (!file || !file.size) throw new ApiError('A file is required.', 400);
  if (file.size > MAX_MEDIA_BYTES) throw new ApiError('Media exceeds the 25 MB limit.', 413);
  if (!/^image\/(png|jpe?g|gif|webp)|^video\/(mp4|webm|quicktime)|^audio\/(mpeg|mp4|wav|webm|ogg)$/.test(file.type)) throw new ApiError('Unsupported media type.', 415);
  const id = crypto.randomBytes(18).toString('base64url');
  const data = Buffer.from(await file.arrayBuffer());
  await dbRun('INSERT INTO social_media(id,owner,name,mime,bytes,data,created) VALUES(?,?,?,?,?,?,?)', [id, user.id, file.name.slice(0, 180), file.type, data.length, data, now()]);
  return { id, name: file.name.slice(0, 180), mime: file.type, bytes: data.length, url: `/api/social/media/${id}` };
}

/** Whether this viewer may see a post that shows the file, by the post's own rules. Only its uploader's posts count: someone else's post naming the file does not open it. An expired Story shows it only while it is kept in a highlight. */
async function canSeeMedia(id: string, owner: number, viewer: UserRow | null) {
  const current = "(d.format<>'story' OR d.expires=0 OR d.expires>? OR EXISTS (SELECT 1 FROM social_highlight_items hi WHERE hi.story_id=r.id))";
  const rows = databaseMode() === 'postgres'
    ? await dbAll<{ id: number }>(`SELECT r.id FROM social_details d JOIN records r ON r.id=d.record_id WHERE r.state=? AND (d.media=? OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(r.extra->'media_ids')='array' THEN r.extra->'media_ids' ELSE '[]'::jsonb END) media(value) WHERE media.value=?)) AND r.owner=? AND ${current}`, ['published', id, id, owner, now()])
    : await dbAll<{ id: number }>(`SELECT r.id FROM social_details d JOIN records r ON r.id=d.record_id WHERE r.state=? AND (d.media=? OR EXISTS (SELECT 1 FROM json_each(CASE WHEN json_type(json_extract(r.extra,'$.media_ids'))='array' THEN json_extract(r.extra,'$.media_ids') ELSE '[]' END) WHERE value=?)) AND r.owner=? AND ${current}`, ['published', id, id, owner, now()]);
  for (const row of rows) if (await findRecord(Number(row.id), viewer)) return true;
  return false;
}

/** Whether the file is its uploader's current profile picture, or the cover they chose to show, which everyone sees. A cover they have not shown stays theirs. Someone else's profile naming the file does not count. */
async function profileUse(id: string, owner: number): Promise<'picture' | 'cover' | null> {
  const url = `/api/social/media/${id}`, use = await lookUsesMedia(owner, id);
  return use !== 'picture' && await dbGet('SELECT 1 AS ok FROM users WHERE id=? AND avatar_url=? UNION ALL SELECT 1 AS ok FROM social_profiles p JOIN identity_users i ON i.id=p.user_id WHERE i.legacy_user_id=? AND p.avatar_url=? LIMIT 1', [owner, url, owner, url]) ? 'picture' : use;
}

/** One file, for a viewer who may see it: a link into the Blob store, or the bytes of older media kept in the database. `cover`: opened as a profile's cover, which its member can hide at any moment. */
export async function mediaForUser(id: string, viewer: UserRow | null) {
  const stored = await storedMedia(id);
  const owner = stored ? stored.owner : (await dbGet<{ owner: number }>('SELECT owner FROM social_media WHERE id=?', [id]))?.owner;
  const own = owner != null && Number(owner) === Number(viewer?.id);
  const use = owner == null ? null : own ? 'own' : await canSeeMedia(id, Number(owner), viewer) ? 'post' : await profileUse(id, Number(owner));
  if (!use) throw new ApiError('Media unavailable.', 404);
  if (stored) return { link: await storedMediaLink(stored) };
  const row = await dbGet<CatalogMediaRow>('SELECT id,mime,bytes,data FROM social_media WHERE id=?', [id]);
  if (!row) throw new ApiError('Media unavailable.', 404);
  return { row, cover: use === 'cover' || (own && await lookUsesMedia(Number(owner), id, true) === 'cover') };
}

/** Refuses a post's extra column that names a file someone else uploaded. A file that is gone does not stop an edit. */
export async function checkAttachedMedia(extra: unknown, user: UserRow) {
  for (const id of mediaIdsOf(extra)) {
    if (await ownsStoredMedia(id, Number(user.id))) continue;
    const owner = (await storedMedia(id))?.owner ?? (await dbGet<{ owner: number }>('SELECT owner FROM social_media WHERE id=?', [id]))?.owner;
    if (owner != null && Number(owner) !== Number(user.id)) throw new ApiError('Media is not owned by this account.', 403);
  }
}

export async function deleteMedia(user: UserRow, id: string) {
  const stored = await storedMedia(id);
  const row = stored || await dbGet<{ owner: number }>('SELECT owner FROM social_media WHERE id=?', [id]);
  if (!row) throw new ApiError('Media unavailable.', 404);
  if (Number(row.owner) !== Number(user.id)) throw new ApiError('Only the owner may delete this media.', 403);
  if (stored) {
    await removeUnusedMedia([id]);
    if (await storedMedia(id)) throw new ApiError('This file is still in use.', 409);
  } else {
    if (await executiveUsesMedia(Number(row.owner), id)) throw new ApiError('This file is still used in your executive profile.', 409);
    await dbRun('DELETE FROM social_media WHERE id=?', [id]);
  }
  return { deleted: true };
}

export async function createSocialRecord(user: UserRow, input: { title?: unknown; body?: unknown; format?: unknown; visibility?: unknown; state?: unknown; media?: unknown; source?: unknown; options?: unknown; circleId?: unknown; due?: unknown }) {
  const format = String(input.format || 'text') as SocialFormat;
  if (!['text', 'photo', 'video', 'audio', 'poll', 'story', 'reel'].includes(format)) throw new ApiError('Unsupported social format.', 400);
  const body = boundedText(input.body, 20_000, 'Body', false);
  const title = boundedText(input.title, 160, 'Title', false);
  const visibility = ['public', 'members', 'circle'].includes(String(input.visibility || 'public')) ? String(input.visibility || 'public') : '';
  if (!visibility) throw new ApiError('Invalid visibility.', 400);
  let state = ['draft', 'published'].includes(String(input.state || 'published')) ? String(input.state || 'published') : '';
  if (!state) throw new ApiError('Invalid state.', 400);
  const media = mediaIdList(input.media);
  for (const id of media) {
    const owned = await ownsStoredMedia(id, Number(user.id)) || await dbGet('SELECT 1 AS ok FROM social_media WHERE id=? AND owner=?', [id, user.id]);
    if (!owned) throw new ApiError('Media is not owned by this account.', 403);
  }
  if (['photo', 'video', 'audio', 'story', 'reel'].includes(format) && !media.length) throw new ApiError('Upload media before publishing this format.', 400);
  const options = optionsList(input.options);
  if (format === 'poll' && options.length < 2) throw new ApiError('Polls require two to four options.', 400);
  if (format === 'story' && (visibility !== 'public' || state !== 'published')) throw new ApiError('Stories publish publicly and immediately.', 400);
  let circleId = input.circleId ? Number(input.circleId) : null;
  if (visibility === 'circle') {
    if (!circleId || !(await dbGet('SELECT 1 AS ok FROM social_circle_members WHERE circle_id=? AND user_id=?', [circleId, user.id]))) throw new ApiError('Join the circle before publishing to it.', 403);
  } else circleId = null;
  if (input.due != null) {
    const due = Number(input.due);
    if (!Number.isSafeInteger(due) || due < now() + 60 || due > now() + 31 * 86400) throw new ApiError('Schedule time must be between one minute and 31 days from now.', 400);
    state = 'draft';
  }
  const created = now();
  const extra = { format, media: media[0] || '', media_ids: media, source: typeof input.source === 'string' ? input.source.slice(0, 500) : '', options };
  // Membership belongs to a channel, so a members-only post must name the author's for members to see it.
  const channel = visibility === 'members' ? await dbGet<{ id: number }>('SELECT id FROM channels WHERE owner=?', [user.id]) : null;
  const id = await dbInsert('INSERT INTO records(kind,owner,channel_id,title,body,extra,visibility,state,created,updated) VALUES(?,?,?,?,?,?,?,?,?,?)', ['post', user.id, channel?.id || null, title, body, JSON.stringify(extra), visibility, state, created, created]);
  await dbRun('INSERT INTO social_details(record_id,format,media,source,options,expires,circle_id) VALUES(?,?,?,?,?,?,?)', [id, format, media[0] || '', extra.source, JSON.stringify(options), format === 'story' ? created + 86400 : 0, circleId]);
  if (input.due != null) await dbRun('INSERT INTO social_schedule(record_id,due,status,created) VALUES(?,?,?,?)', [id, Number(input.due), 'pending', created]);
  await notifyMentions(body, user, id);
  return { id, state, scheduled: input.due != null };
}

export async function publishDueSchedules() {
  const due = await dbAll<{ record_id: number }>('SELECT record_id FROM social_schedule WHERE status=? AND due<=?', ['pending', now()]);
  for (const row of due) {
    await dbTransaction(async () => {
      await dbRun('UPDATE records SET state=?,updated=? WHERE id=? AND state=?', ['published', now(), row.record_id, 'draft']);
      await dbRun('UPDATE social_schedule SET status=? WHERE record_id=? AND status=?', ['published', row.record_id, 'pending']);
    });
  }
  return due.length;
}

export async function socialRecord(user: UserRow | null, id: number) {
  const item = await findRecord(id, user);
  return item ? socialItemWithPoll(user, item) : null;
}

export async function socialItemWithPoll(user: UserRow | null, item: ReturnType<typeof recordOutput>) {
  const output = socialItem(item);
  if (output.social.format !== 'poll') return output;
  const poll = await pollPayload(user, Number(item.id), Array.isArray(output.social.options) ? output.social.options : []);
  return { ...output, social: { ...output.social, votes: poll.votes, my_vote: poll.my_vote } };
}

export async function listCircleRecords(user: UserRow, circleId: number, before = 0, limit = SOCIAL_PAGE_LIMIT) {
  const membership = await dbGet('SELECT 1 AS ok FROM social_circle_members WHERE circle_id=? AND user_id=?', [circleId, user.id]);
  if (!membership) throw new ApiError('Join the circle to view its feed.', 403);
  const pageLimit = boundedLimit(limit);
  const where = ['d.circle_id=?', 'r.state=?', 'r.kind=?'];
  const params: unknown[] = [circleId, 'published', 'post'];
  if (before) { where.push('r.id<?'); params.push(before); }
  params.push(pageLimit + 1);
  const ids = await dbAll<{ id: number }>(`SELECT r.id FROM records r JOIN social_details d ON d.record_id=r.id WHERE ${where.join(' AND ')} ORDER BY r.id DESC LIMIT ?`, params);
  const items = (await Promise.all(ids.slice(0, pageLimit).map(row => socialRecord(user, Number(row.id))))).filter(Boolean);
  return { items, next: ids.length > pageLimit ? Number(items.at(-1)?.id || 0) : null, has_more: ids.length > pageLimit, limit: pageLimit };
}

export async function voteOnPoll(user: UserRow, recordId: number, choice: number) {
  const item = await findRecord(recordId, user);
  if (!item || item.extra?.format !== 'poll') throw new ApiError('Poll unavailable.', 404);
  const options = optionsList(item.extra?.options);
  if (!Number.isInteger(choice) || choice < 0 || choice >= options.length) throw new ApiError('Invalid poll choice.', 400);
  // A Discover poll (lib/discover-poll.ts) takes one vote per member and the first one stands. Other polls let a
  // member move their vote. Either way the (record_id,user_id) primary key keeps it to one vote per member.
  if (item.extra?.discover && typeof item.extra.discover === 'object') {
    await dbRun('INSERT INTO social_votes(record_id,user_id,choice,created) VALUES(?,?,?,?) ON CONFLICT(record_id,user_id) DO NOTHING', [recordId, user.id, choice, now()]);
    const own = await dbGet<{ choice: number }>('SELECT choice FROM social_votes WHERE record_id=? AND user_id=?', [recordId, user.id]);
    if (own && Number(own.choice) !== choice) throw new ApiError('You have already voted in this poll.', 409);
    return pollPayload(user, recordId, options);
  }
  await dbRun('INSERT INTO social_votes(record_id,user_id,choice,created) VALUES(?,?,?,?) ON CONFLICT(record_id,user_id) DO UPDATE SET choice=excluded.choice,created=excluded.created', [recordId, user.id, choice, now()]);
  return pollPayload(user, recordId, options);
}

export async function pollPayload(user: UserRow | null, recordId: number, options: string[]) {
  const votes = await dbAll<{ choice: number; count: number }>('SELECT choice,COUNT(*) AS count FROM social_votes WHERE record_id=? GROUP BY choice', [recordId]);
  const own = user ? await dbGet<{ choice: number }>('SELECT choice FROM social_votes WHERE record_id=? AND user_id=?', [recordId, user.id]) : null;
  return { options, votes: options.map((_, index) => Number(votes.find(vote => Number(vote.choice) === index)?.count || 0)), my_vote: own ? Number(own.choice) : null };
}

export async function createCircle(user: UserRow, name: string, description: string, visibility: string) {
  if (!['public', 'private'].includes(visibility)) throw new ApiError('Invalid circle visibility.', 400);
  const id = await dbInsert('INSERT INTO social_circles(owner,name,description,visibility,created) VALUES(?,?,?,?,?)', [user.id, boundedText(name, 100, 'Name'), boundedText(description, 500, 'Description', false), visibility, now()]);
  await dbRun('INSERT INTO social_circle_members(circle_id,user_id,role,created) VALUES(?,?,?,?)', [id, user.id, 'owner', now()]);
  return id;
}

export async function listCircles(user: UserRow) {
  const rows = await dbAll<DbRow>(`SELECT c.id,c.owner,c.name,c.description,c.visibility,c.created,(SELECT COUNT(*) FROM social_circle_members m WHERE m.circle_id=c.id) AS members,EXISTS(SELECT 1 FROM social_circle_members m WHERE m.circle_id=c.id AND m.user_id=?) AS joined FROM social_circles c WHERE c.visibility='public' OR c.owner=? OR EXISTS(SELECT 1 FROM social_circle_members m WHERE m.circle_id=c.id AND m.user_id=?) ORDER BY c.id DESC`, [user.id, user.id, user.id]);
  return rows.map(row => ({ id: Number(row.id), owner: Number(row.owner), name: String(row.name), description: String(row.description), visibility: String(row.visibility), members: Number(row.members), joined: Boolean(row.joined), created: Number(row.created) }));
}

export async function joinCircle(user: UserRow, circleId: number) {
  const circle = await dbGet<DbRow>('SELECT id,owner,visibility FROM social_circles WHERE id=?', [circleId]);
  if (!circle) throw new ApiError('Circle unavailable.', 404);
  if (String(circle.visibility) !== 'public' && Number(circle.owner) !== user.id) throw new ApiError('This circle is private.', 403);
  await dbRun('INSERT INTO social_circle_members(circle_id,user_id,role,created) VALUES(?,?,?,?) ON CONFLICT(circle_id,user_id) DO NOTHING', [circleId, user.id, 'member', now()]);
  return { joined: true };
}

export async function createHighlight(user: UserRow, title: string, storyIds: number[]) {
  const stories = storyIds.slice(0, 30);
  for (const storyId of stories) {
    const story = await dbGet('SELECT 1 AS ok FROM records WHERE id=? AND owner=? AND kind=? AND state<>?', [storyId, user.id, 'post', 'archived']);
    if (!story) throw new ApiError('Highlight story unavailable.', 404);
  }
  const id = await dbInsert('INSERT INTO social_highlights(owner,title,created) VALUES(?,?,?)', [user.id, boundedText(title, 100, 'Title'), now()]);
  for (const [position, storyId] of stories.entries()) await dbRun('INSERT INTO social_highlight_items(highlight_id,story_id,position) VALUES(?,?,?)', [id, storyId, position]);
  return id;
}

export async function listHighlights(ownerId: number, viewer: UserRow | null) {
  if (await isBlocked(Number(viewer?.id || 0), ownerId)) return [];
  const owner = await dbGet<{ is_private: boolean }>('SELECT is_private FROM users WHERE id=?', [ownerId]);
  if (!owner) return [];
  if (owner.is_private && Number(viewer?.id || 0) !== ownerId && !await dbGet('SELECT 1 AS ok FROM follows WHERE follower_id=? AND following_id=?', [viewer?.id || 0, ownerId])) return [];
  const rows = await dbAll<DbRow>('SELECT h.id,h.title,h.created,COUNT(i.story_id) AS items FROM social_highlights h LEFT JOIN social_highlight_items i ON i.highlight_id=h.id WHERE h.owner=? GROUP BY h.id ORDER BY h.id DESC', [ownerId]);
  return rows.map(row => ({ id: Number(row.id), title: String(row.title), created: Number(row.created), items: Number(row.items) }));
}

export async function leaveCircle(user: UserRow, circleId: number) {
  const circle = await dbGet<{ owner: number }>('SELECT owner FROM social_circles WHERE id=?', [circleId]);
  if (!circle) throw new ApiError('Circle unavailable.', 404);
  if (Number(circle.owner) === user.id) throw new ApiError('Circle owners cannot leave their own circle.', 400);
  await dbRun('DELETE FROM social_circle_members WHERE circle_id=? AND user_id=?', [circleId, user.id]);
  return { left: true };
}

export async function setMessageMode(user: UserRow, mode: MessageMode) {
  if (!['off', 'following', 'all'].includes(mode)) throw new ApiError('Invalid message preference.', 400);
  await dbRun('INSERT INTO message_preferences(user_id,mode) VALUES(?,?) ON CONFLICT(user_id) DO UPDATE SET mode=excluded.mode', [user.id, mode]);
  return { mode };
}

export async function analytics(user: UserRow) {
  const [posts, likes, comments, followers, views] = await Promise.all([
    dbGet<{ count: number }>('SELECT COUNT(*) AS count FROM records WHERE owner=? AND kind=? AND state<>?', [user.id, 'post', 'archived']),
    dbGet<{ count: number }>('SELECT COUNT(*) AS count FROM actions a JOIN records r ON r.id=a.record_id WHERE r.owner=? AND a.kind=?', [user.id, 'like']),
    dbGet<{ count: number }>('SELECT COUNT(*) AS count FROM comments c JOIN records r ON r.id=c.record_id WHERE r.owner=? AND c.hidden=FALSE', [user.id]),
    dbGet<{ count: number }>('SELECT COUNT(*) AS count FROM follows WHERE following_id=?', [user.id]),
    dbGet<{ count: number }>('SELECT COUNT(*) AS count FROM social_story_views v JOIN records r ON r.id=v.story_id WHERE r.owner=? AND NOT EXISTS (SELECT 1 FROM social_details d WHERE d.record_id=v.story_id AND d.format=\'text\')', [user.id])
  ]);
  return { posts: Number(posts?.count || 0), likes: Number(likes?.count || 0), comments: Number(comments?.count || 0), followers: Number(followers?.count || 0), story_views: Number(views?.count || 0) };
}

export async function storyArchive(user: UserRow) {
  const rows = await dbAll<RecordRow>(`SELECT r.*,u.name AS owner_name,u.handle AS owner_handle FROM records r JOIN users u ON u.id=r.owner WHERE r.owner=? AND r.kind='post' AND r.state='archived' AND COALESCE(${extraText('format')},'text')='story' ORDER BY r.created DESC`, [user.id]);
  return rows.map(row => recordOutput(row, user));
}

export type AutomatedCycleSummary = { postsCreated: number; storiesCreated: number; commentsCreated: number; likesCreated: number; accounts: string[] };

function shuffled<T>(items: readonly T[], random: () => number) {
  const copy = [...items];
  for (let index = copy.length - 1; index > 0; index -= 1) {
    const pick = Math.floor(random() * (index + 1));
    [copy[index], copy[pick]] = [copy[pick], copy[index]];
  }
  return copy;
}

/**
 * One run of the automated community workflow (app/api/social/automated-cycle).
 *
 * - Content: 1–3 random is_automated accounts each publish a feed post or a 24-hour Story from the curated templates in
 *   official-social.mjs, skipping any template an automated account used in the last 48 hours.
 * - Engagement: one automated account likes or comments on one recent post by a member. Only published, public,
 *   non-circle posts by public (non-private) human accounts qualify; never an item that account already liked, saved,
 *   reposted or commented on, never across a block, and never a follow or a DM.
 * Everything is an ordinary row (records, social_details, actions, comments, social_notices) owned by the seeded account.
 */
export async function runAutomatedSocialCycle(random: () => number = Math.random): Promise<AutomatedCycleSummary> {
  const summary: AutomatedCycleSummary = { postsCreated: 0, storiesCreated: 0, commentsCreated: 0, likesCreated: 0, accounts: [] };
  const accounts = await dbAll<{ id: number; handle: string }>('SELECT id,handle FROM users WHERE is_automated=? ORDER BY id', [dbBool(true)]);
  if (!accounts.length) return summary;
  const at = now();
  const recent = await dbAll<{ extra: unknown }>('SELECT r.extra FROM records r JOIN users u ON u.id=r.owner WHERE u.is_automated=? AND r.created>?', [dbBool(true), at - 48 * 3600]);
  const used = new Set(recent.map(row => String(parseExtra(row.extra).template || '')).filter(Boolean));
  const posts = shuffled(CYCLE_POST_TEMPLATES.filter(template => !used.has(template.key)), random);
  const stories = shuffled(CYCLE_STORY_TEMPLATES.filter(template => !used.has(template.key)), random);
  const db = officialSocialDb();

  await dbTransaction(async () => {
    for (const [index, author] of shuffled(accounts, random).slice(0, 1 + Math.floor(random() * 3)).entries()) {
      const preferStory = random() < 0.35;
      const story = preferStory ? stories.shift() : undefined;
      const post = story ? undefined : posts.shift();
      const fallbackStory = !story && !post ? stories.shift() : undefined;
      const storyTemplate = story || fallbackStory;
      if (storyTemplate) {
        await insertOfficialRecord(db, Number(author.id), { body: storyTemplate.body, format: 'story', media: officialArtDataUri(author.handle, storyTemplate.art, 'story', at + index), created: at, template: storyTemplate.key });
        summary.storiesCreated += 1;
      } else if (post) {
        const media = post.art ? officialArtDataUri(author.handle, post.art, 'post', at + index) : '';
        await insertOfficialRecord(db, Number(author.id), { title: post.title, body: post.body, format: post.format || 'text', media, options: post.options, created: at, template: post.key });
        summary.postsCreated += 1;
      } else continue; // Every template was used in the last 48 hours.
      summary.accounts.push(author.handle);
    }
  });

  const engager = accounts[Math.floor(random() * accounts.length)];
  const candidates = await dbAll<{ id: number; owner: number }>(
    `SELECT r.id,r.owner FROM records r JOIN users o ON o.id=r.owner LEFT JOIN social_details d ON d.record_id=r.id
     WHERE r.kind='post' AND r.state='published' AND r.visibility='public' AND r.created>? AND r.owner<>?
       AND o.is_automated=? AND o.is_private=? AND d.circle_id IS NULL AND COALESCE(d.format,'text')<>'story'
       AND NOT EXISTS (SELECT 1 FROM actions a WHERE a.user_id=? AND a.record_id=r.id)
       AND NOT EXISTS (SELECT 1 FROM comments c WHERE c.owner=? AND c.record_id=r.id)
       AND NOT EXISTS (SELECT 1 FROM blocks b WHERE (b.user_id=r.owner AND b.blocked_id=?) OR (b.user_id=? AND b.blocked_id=r.owner))
     ORDER BY r.created DESC LIMIT 20`,
    [at - 7 * 86400, engager.id, dbBool(false), dbBool(false), engager.id, engager.id, engager.id, engager.id]
  );
  const target = candidates.length ? candidates[Math.floor(random() * candidates.length)] : null;
  if (target) {
    const recentBodies = new Set((await dbAll<{ body: string }>('SELECT body FROM comments WHERE owner=? AND created>?', [engager.id, at - 48 * 3600])).map(row => String(row.body)));
    const comment = random() < 0.5 ? shuffled(CYCLE_COMMENT_TEMPLATES.filter(body => !recentBodies.has(body)), random)[0] : undefined;
    if (comment) {
      await dbInsert('INSERT INTO comments(record_id,owner,body,created) VALUES(?,?,?,?)', [target.id, engager.id, comment, at]);
      await createNotice(Number(target.owner), Number(engager.id), 'comment', Number(target.id));
      summary.commentsCreated += 1;
    } else {
      await dbRun('INSERT INTO actions(user_id,record_id,kind,created) VALUES(?,?,?,?) ON CONFLICT DO NOTHING', [engager.id, target.id, 'like', at]);
      await createNotice(Number(target.owner), Number(engager.id), 'like', Number(target.id));
      summary.likesCreated += 1;
    }
    if (!summary.accounts.includes(engager.handle)) summary.accounts.push(engager.handle);
  }
  return summary;
}

// ---------------------------------------------------------------------------------------------------------------
// Profile and post pages (/social/[handle], /social/post/[id]). Same tables and access rules as the feed:
// automated and human accounts go through exactly the same code.

/** Static segments under /social that shadow a handle of the same name. Profile links use /social/@handle for these. */
export const RESERVED_SOCIAL_SEGMENTS = ['post', 'profile'] as const;

/** A route's [account] / [handle] segment as a handle: decoded at most once (never throws), leading @ removed. */
export function socialHandleParam(raw: string) {
  let value = String(raw || '');
  if (value.includes('%')) { try { value = decodeURIComponent(value); } catch { /* keep the raw segment */ } }
  return value.trim().replace(/^@/, '').slice(0, 60);
}

/** Profile header payload: strips a leading @, matches case-insensitively, refuses reserved segments. Counts come from socialAccountPayload. */
export async function getProfileByHandle(handle: string, viewer: UserRow | null) {
  const clean = socialHandleParam(handle);
  // Reserved: /social/post and /social/profile are pages, so these handles never resolve to a profile here.
  // (Signup still accepts them; blocking them belongs in a separate lib/auth.ts pass.)
  if (!clean || (RESERVED_SOCIAL_SEGMENTS as readonly string[]).includes(clean.toLowerCase())) return null;
  await ensureDatabaseSchema();
  const target = await dbGet(`SELECT * FROM users WHERE LOWER(handle)=LOWER(?) AND role<>'deleted' AND NOT ${suspendedAccount('users.id')}`, [clean]);
  return target ? accountCard(target, viewer) : null;
}

/** Hydrate cards in batches: like/comment counts and liked state come from listRecords' single query, owners in one IN (...). */
async function hydrateCards(viewer: UserRow | null, items: ReturnType<typeof recordOutput>[]) {
  return withOwnerProfiles(await Promise.all(items.map(item => socialItemWithPoll(viewer, item))));
}

/** A member's published posts, newest first (keyset paging on id, like every other list here). */
export async function getPostsByUser(userId: number, viewer: UserRow | null, limit = 18, before = 0, format: 'reel' | null = null) {
  const result = await listRecords(viewer, { kinds: ['post', 'article', 'live'], ...(format === 'reel' ? { format: 'reel' } : { excludeFormat: 'story' }), owner: userId, scope: 'public', before, limit });
  // The pinned welcome post comes first, and only there.
  const pinned = format ? null : await pinnedWelcome(userId, viewer);
  const rest = pinned ? result.items.filter(item => Number(item.id) !== Number(pinned.id)) : result.items;
  return { items: await hydrateCards(viewer, pinned && !before ? [pinned, ...rest] : rest), next: result.next, has_more: result.has_more, limit: result.limit };
}

type CommentWithAvatarRow = CommentRow;

/** commentOutput() plus the commenter's avatar. */
export function commentWithAvatar(row: CommentWithAvatarRow) {
  const output = commentOutput(row);
  return { ...output, author: { ...output.author, avatar: String(row.avatar_url || '') } };
}

// Compatibility export for the existing comments route; the serialized author no longer contains any badge field.
export const commentWithBadge = commentWithAvatar;

export const COMMENT_SELECT = 'SELECT m.id,m.record_id,m.body,m.created,m.owner,u.name,u.handle,u.avatar_url FROM comments m JOIN users u ON u.id=m.owner';

/** One post (with the viewer's access rules) and its visible comments, oldest first, joined with each commenter. */
export async function getPostById(postId: number, viewer: UserRow | null) {
  const record = await findRecord(postId, viewer);
  if (!record || record.kind !== 'post') return null;
  const [item] = await hydrateCards(viewer, [record]);
  const uid = Number(viewer?.id || 0);
  const rows = await dbAll<CommentWithAvatarRow>(`${COMMENT_SELECT} WHERE m.record_id=? AND NOT m.hidden AND NOT ${suspendedAccount('m.owner')} AND NOT EXISTS (SELECT 1 FROM blocks b WHERE (b.user_id=? AND b.blocked_id=m.owner) OR (b.blocked_id=? AND b.user_id=m.owner)) ORDER BY m.id ASC LIMIT 200`, [record.id, uid, uid]);
  return { ...item, comment_items: rows.map(commentWithAvatar) };
}

/**
 * The composer's write path: createSocialRecord() (length limits, media ownership, @mention notices) plus the
 * hydrated card, so the client can prepend it without reloading. Text posts need a title or a body.
 */
export async function createLivePost(user: UserRow, input: Parameters<typeof createSocialRecord>[1]) {
  const format = String(input.format || 'text');
  if (format === 'text' && !String(input.body ?? '').trim() && !String(input.title ?? '').trim()) throw new ApiError('Write something before posting.', 400);
  const result = await createSocialRecord(user, input);
  const record = result.state === 'published' ? await findRecord(result.id, user) : null;
  const [item] = record ? await hydrateCards(user, [record]) : [null];
  return { ...result, item };
}
