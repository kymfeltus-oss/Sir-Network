import { NextResponse } from 'next/server';
import { currentUser, now } from '@/lib/auth';
import { dbAll, dbGet, dbInsert, dbRun, ensureDatabaseSchema } from '@/lib/db';
import { ApiError, authRequired, bool, handleError, readJson, text } from '@/lib/http';
import { catalogMediaResponse } from '@/lib/live/catalog-media';
import { recordingStorageReady } from '@/lib/live/recordings';
import { mediaIdsOf, removeUnusedMedia } from '@/lib/social-storage';
import {
  accountCard,
  analytics,
  boundedText,
  createCircle,
  createHighlight,
  createMedia,
  createSocialRecord,
  createNotice,
  checkAttachedMedia,
  deleteMedia,
  joinCircle,
  listCircles,
  listConversations,
  listHighlights,
  listNotices,
  listThread,
  leaveCircle,
  markNoticesRead,
  markThreadRead,
  mediaForUser,
  pollPayload,
  publishDueSchedules,
  reportMessage,
  searchAccounts,
  setBlocked,
  sendMessage,
  setMessageMode,
  socialRecord,
  storyArchive,
  voteOnPoll,
  withOwnerProfiles
} from '@/lib/social';
import { findRecord, listRecords, recordOutput, socialItem } from '@/lib/sir';

export const runtime = 'nodejs';

type Context = { params: Promise<{ path: string[] }> };

function segments(path: string[]) {
  return path.map(value => decodeURIComponent(value));
}

function id(value: string | undefined) {
  const parsed = Number(value || 0);
  if (!Number.isSafeInteger(parsed) || parsed < 1) throw new Error('Invalid identifier.');
  return parsed;
}

/** Deletes an unpublished post and the files only it used. */
async function deleteDraft(recordId: number, owner: number) {
  const draft = await dbGet<{ extra: unknown }>('SELECT extra FROM records WHERE id=? AND owner=? AND state=?', [recordId, owner, 'draft']);
  if (!draft) return;
  await dbRun('DELETE FROM social_details WHERE record_id=?', [recordId]);
  await dbRun('DELETE FROM records WHERE id=? AND owner=? AND state=?', [recordId, owner, 'draft']);
  await removeUnusedMedia(mediaIdsOf(draft.extra));
}

async function bodyJson(request: Request) {
  return readJson(request);
}

export async function GET(request: Request, context: Context) {
  try {
    await ensureDatabaseSchema();
    const path = segments((await context.params).path || []);
    const params = new URL(request.url).searchParams;
    const user = await currentUser(request);
    await publishDueSchedules();

    if (path[0] === 'accounts' && path.length === 1) return NextResponse.json(await searchAccounts(user, params.get('q') || '', Number(params.get('before') || 0), Number(params.get('limit') || 24)));
    if (path[0] === 'notices') {
      const viewer = authRequired(user);
      return NextResponse.json(await listNotices(viewer, params.get('unread') === '1', Number(params.get('before') || 0), Number(params.get('limit') || 30)));
    }
    if (path[0] === 'messages') {
      const viewer = authRequired(user);
      if (path[1] === 'people') return NextResponse.json(await searchAccounts(viewer, params.get('q') || '', Number(params.get('before') || 0), Number(params.get('limit') || 24)));
      if (path[1] === 'preferences') {
        const preference = await dbGet<{ mode: string }>('SELECT mode FROM message_preferences WHERE user_id=?', [viewer.id]);
        return NextResponse.json({ mode: preference?.mode || 'off' });
      }
      if (path.length === 1) return NextResponse.json({ items: await listConversations(viewer) });
      return NextResponse.json(await listThread(viewer, id(path[1]), Number(params.get('before') || 0), Number(params.get('limit') || 50)));
    }
    if (path[0] === 'media' && path[1]) {
      const media = await mediaForUser(path[1], user);
      if (media.link) return new Response(null, { status: 302, headers: { 'Cache-Control': 'private, no-store', Location: media.link } });
      // Older media: answers the part requests that Safari needs to play a video.
      const response = catalogMediaResponse(request, media.row!);
      // No browser keeps a copy of a cover: hiding it closes it at once.
      response.headers.set('Cache-Control', media.cover ? 'private, no-store' : 'private, max-age=300');
      return response;
    }
    if (path[0] === 'stories' && path[1] === 'archive') return NextResponse.json({ items: await storyArchive(authRequired(user)) });
    if (path[0] === 'stories') {
      const result = await listRecords(user, { kinds: ['post'], format: 'story', scope: 'public', before: Number(params.get('before') || 0), limit: Number(params.get('limit') || 24) });
      const items = await Promise.all(result.items.map(async item => ({ ...socialItem(item), viewed: Boolean(user && await dbGet('SELECT 1 AS ok FROM social_story_views WHERE story_id=? AND user_id=?', [item.id, user.id])) })));
      return NextResponse.json({ ...result, items: await withOwnerProfiles(items) });
    }
    if (path[0] === 'highlights') {
      if (path[1]) {
        const highlight = await dbGet<DbRow>('SELECT id,owner,title,created FROM social_highlights WHERE id=?', [id(path[1])]);
        if (!highlight) return NextResponse.json({ error: 'Highlight unavailable.' }, { status: 404 });
        if (!await dbGet('SELECT 1 AS ok FROM users u WHERE u.id=? AND (u.is_private IS NOT TRUE OR u.id=? OR EXISTS (SELECT 1 FROM follows f WHERE f.follower_id=? AND f.following_id=u.id))', [highlight.owner, user?.id || 0, user?.id || 0])) return NextResponse.json({ error: 'Highlight unavailable.' }, { status: 404 });
        const items = await dbAll<{ story_id: number; position: number }>('SELECT story_id,position FROM social_highlight_items WHERE highlight_id=? ORDER BY position ASC', [highlight.id]);
        return NextResponse.json({ id: Number(highlight.id), owner: Number(highlight.owner), title: String(highlight.title), created: Number(highlight.created), items: (await Promise.all(items.map(item => socialRecord(user, Number(item.story_id))))).filter(Boolean) });
      }
      const owner = Number(params.get('owner') || user?.id || 0);
      if (!owner) throw new Error('Authentication required');
      return NextResponse.json({ items: await listHighlights(owner, user) });
    }
    if (path[0] === 'circles') return NextResponse.json({ items: await listCircles(authRequired(user)) });
    if (path[0] === 'drafts') {
      const viewer = authRequired(user);
      const result = await listRecords(viewer, { scope: 'mine', state: 'draft', before: Number(params.get('before') || 0), limit: Number(params.get('limit') || 24) });
      return NextResponse.json(result);
    }
    if (path[0] === 'schedule') {
      const viewer = authRequired(user);
      const rows = await dbAll<DbRow>('SELECT s.record_id,s.due,s.status,s.created,r.title,r.body,r.extra,r.visibility FROM social_schedule s JOIN records r ON r.id=s.record_id WHERE r.owner=? ORDER BY s.due ASC', [viewer.id]);
      return NextResponse.json({ items: rows.map(row => ({ id: Number(row.record_id), due: Number(row.due), status: String(row.status), created: Number(row.created), title: String(row.title), body: String(row.body), extra: typeof row.extra === 'object' ? row.extra : JSON.parse(String(row.extra || '{}')), visibility: String(row.visibility) })) });
    }
    if (path[0] === 'reels') {
      const result = await listRecords(user, { kinds: ['post'], format: 'reel', scope: 'public', before: Number(params.get('before') || 0), limit: Number(params.get('limit') || 24) });
      return NextResponse.json({ ...result, items: await withOwnerProfiles(result.items.map(socialItem)) });
    }
    if (path[0] === 'analytics') return NextResponse.json(await analytics(authRequired(user)));
    if (path[0] === 'polls' && path[1]) {
      const item = await socialRecord(user, id(path[1]));
      if (!item || item.social?.format !== 'poll') return NextResponse.json({ error: 'Poll unavailable.' }, { status: 404 });
      return NextResponse.json({ ...item, poll: await pollPayload(user, id(path[1]), Array.isArray(item.social.options) ? item.social.options : []) });
    }
    if (path[0] === 'follow-requests') {
      const viewer = authRequired(user);
      const rows = await dbAll<DbRow>('SELECT r.id,r.created,u.id AS requester_id,u.handle,u.name,u.avatar_url FROM social_follow_requests r JOIN users u ON u.id=r.requester WHERE r.target=? AND r.status=? ORDER BY r.id DESC', [viewer.id, 'pending']);
      return NextResponse.json({ items: rows.map(row => ({ id: Number(row.id), created: Number(row.created), requester: { id: Number(row.requester_id), handle: String(row.handle), name: String(row.name), avatar: String(row.avatar_url || '') } })) });
    }
    if (path[0] === 'accounts' && path[1] && path[2] === 'block') {
      const viewer = authRequired(user);
      const account = /^\d+$/.test(path[1]) ? Number(path[1]) : Number((await dbGet<{ id: number }>('SELECT id FROM users WHERE LOWER(handle)=LOWER(?)', [path[1]]))?.id || 0);
      const blocked = await dbGet('SELECT 1 AS ok FROM blocks WHERE user_id=? AND blocked_id=?', [viewer.id, account]);
      return NextResponse.json({ blocked: Boolean(blocked) });
    }
    return NextResponse.json({ error: 'Social route not found.' }, { status: 404 });
  } catch (error) { return handleError(error); }
}

export async function POST(request: Request, context: Context) {
  try {
    await ensureDatabaseSchema();
    const path = segments((await context.params).path || []);
    const user = authRequired(await currentUser(request));
    if (path[0] === 'notices' && path[1] === 'read') {
      const data = await bodyJson(request);
      await markNoticesRead(user, Array.isArray(data.ids) ? data.ids.map(Number).filter(Number.isSafeInteger) : []);
      return NextResponse.json({ ok: true });
    }
    if (path[0] === 'messages' && path[1] && path[2] === 'read') {
      await markThreadRead(user, id(path[1]));
      return NextResponse.json({ ok: true });
    }
    if (path[0] === 'messages' && path[1] && path[2] === 'report') {
      const data = await bodyJson(request);
      return NextResponse.json(await reportMessage(user, id(path[1]), boundedText(data.reason, 500, 'Reason')));
    }
    if (path[0] === 'messages' && path[1] && path[2] !== 'preferences') {
      const data = await bodyJson(request);
      const messageId = await sendMessage(user, id(path[1]), boundedText(data.body, 4000, 'Message', false), { kind: typeof data.kind === 'string' ? data.kind : undefined, media: typeof data.media === 'string' ? data.media : undefined, sharedRecordId: data.shared_record_id ? Number(data.shared_record_id) : undefined });
      return NextResponse.json({ id: messageId }, { status: 201 });
    }
    if (path[0] === 'media') {
      // Only a site without a Blob store (a local copy, the tests) still keeps posted files in the database.
      if (recordingStorageReady()) throw new ApiError('Uploading has changed. Refresh the page and try again.', 409);
      const form = await request.formData();
      const file = form.get('file');
      if (!(file instanceof File)) throw new Error('Multipart media upload required.');
      return NextResponse.json(await createMedia(user, file), { status: 201 });
    }
    if (path[0] === 'stories' && path[1] && path[2] === 'view') {
      const storyId = id(path[1]);
      if (!await findRecord(storyId, user)) throw new Error('Story unavailable.');
      await dbRun('INSERT INTO social_story_views(story_id,user_id,created) VALUES(?,?,?) ON CONFLICT DO NOTHING', [storyId, user.id, now()]);
      return NextResponse.json({ viewed: true });
    }
    if (path[0] === 'stories' && path[1] && path[2] === 'reply') {
      const storyId = id(path[1]);
      const data = await bodyJson(request);
      const story = await findRecord(storyId, user);
      if (!story || story.extra?.format !== 'story') throw new Error('Story unavailable.');
      const body = boundedText(data.body, 5000, 'Reply');
      const commentId = await dbInsert('INSERT INTO comments(record_id,owner,body,created) VALUES(?,?,?,?)', [storyId, user.id, body, now()]);
      await createNotice(Number(story.owner), user.id, 'story_reply', storyId);
      return NextResponse.json({ id: commentId, record_id: storyId, body }, { status: 201 });
    }
    if (path[0] === 'stories') {
      const data = await bodyJson(request);
      return NextResponse.json(await createSocialRecord(user, { ...data, format: 'story', state: 'published', visibility: 'public' }), { status: 201 });
    }
    if (path[0] === 'highlights' && path[1] && path[2] === 'items') {
      const data = await bodyJson(request);
      const highlight = await dbGet<{ owner: number }>('SELECT owner FROM social_highlights WHERE id=?', [id(path[1])]);
      if (!highlight || Number(highlight.owner) !== user.id) throw new Error('Only the owner may edit this highlight.');
      const storyId = id(String(data.story_id));
      if (!await dbGet('SELECT 1 AS ok FROM records WHERE id=? AND owner=?', [storyId, user.id])) throw new Error('Story unavailable.');
      const max = await dbGet<{ position: number }>('SELECT COALESCE(MAX(position),-1) AS position FROM social_highlight_items WHERE highlight_id=?', [id(path[1])]);
      await dbRun('INSERT INTO social_highlight_items(highlight_id,story_id,position) VALUES(?,?,?) ON CONFLICT DO NOTHING', [id(path[1]), storyId, Number(max?.position || -1) + 1]);
      return NextResponse.json({ ok: true });
    }
    if (path[0] === 'highlights') {
      const data = await bodyJson(request);
      return NextResponse.json({ id: await createHighlight(user, boundedText(data.title, 100, 'Title'), Array.isArray(data.story_ids) ? data.story_ids.map(Number).filter(Number.isSafeInteger) : []) }, { status: 201 });
    }
    if (path[0] === 'circles' && path[1] && path[2] === 'join') return NextResponse.json(await joinCircle(user, id(path[1])));
    if (path[0] === 'circles' && path[1] && path[2] === 'leave') return NextResponse.json(await leaveCircle(user, id(path[1])));
    if (path[0] === 'circles') {
      const data = await bodyJson(request);
      return NextResponse.json({ id: await createCircle(user, boundedText(data.name, 100, 'Name'), boundedText(data.description, 500, 'Description', false), String(data.visibility || 'public')) }, { status: 201 });
    }
    if (path[0] === 'drafts') {
      const data = await bodyJson(request);
      return NextResponse.json(await createSocialRecord(user, { ...data, state: 'draft' }), { status: 201 });
    }
    if (path[0] === 'schedule') {
      const data = await bodyJson(request);
      return NextResponse.json(await createSocialRecord(user, { ...data, state: 'draft', due: data.due }), { status: 201 });
    }
    if (path[0] === 'polls' && path[1] && path[2] === 'vote') {
      const data = await bodyJson(request);
      return NextResponse.json(await voteOnPoll(user, id(path[1]), Number(data.choice)));
    }
    if (path[0] === 'follow-requests' && path[1] && ['accept', 'reject'].includes(path[2] || '')) {
      const requestId = id(path[1]);
      const pending = await dbGet<{ requester: number; target: number }>('SELECT requester,target FROM social_follow_requests WHERE id=? AND target=? AND status=?', [requestId, user.id, 'pending']);
      if (!pending) throw new Error('Follow request unavailable.');
      const status = path[2] === 'accept' ? 'accepted' : 'rejected';
      await dbRun('UPDATE social_follow_requests SET status=? WHERE id=?', [status, requestId]);
      if (status === 'accepted') {
        await dbRun('INSERT INTO follows(follower_id,following_id) VALUES(?,?) ON CONFLICT DO NOTHING', [pending.requester, user.id]);
        await createNotice(pending.requester, user.id, 'follow_accept', user.id);
      }
      return NextResponse.json({ status });
    }
    if (path[0] === 'accounts' && path[1] && path[2] === 'block') {
      const account = /^\d+$/.test(path[1]) ? Number(path[1]) : Number((await dbGet<{ id: number }>('SELECT id FROM users WHERE LOWER(handle)=LOWER(?)', [path[1]]))?.id || 0);
      const data = await bodyJson(request);
      return NextResponse.json(await setBlocked(user, account, Boolean(data.active)));
    }
    return NextResponse.json({ error: 'Social route not found.' }, { status: 404 });
  } catch (error) { return handleError(error); }
}

export async function PUT(request: Request, context: Context) {
  try {
    await ensureDatabaseSchema();
    const path = segments((await context.params).path || []);
    const user = authRequired(await currentUser(request));
    const data = await bodyJson(request);
    if (path[0] === 'messages' && path[1] === 'preferences') return NextResponse.json(await setMessageMode(user, String(data.mode) as 'off' | 'following' | 'all'));
    if (path[0] === 'drafts' && path[1]) {
      const recordId = id(path[1]);
      const owned = await dbGet('SELECT 1 AS ok FROM records WHERE id=? AND owner=? AND state=?', [recordId, user.id, 'draft']);
      if (!owned) throw new Error('Draft unavailable.');
      const extra = data.extra && typeof data.extra === 'object' ? JSON.stringify(data.extra) : JSON.stringify({ format: data.format || 'text' });
      await checkAttachedMedia(extra, user);
      await dbRun('UPDATE records SET title=?,body=?,extra=?,updated=? WHERE id=? AND owner=? AND state=?', [boundedText(data.title, 160, 'Title', false), boundedText(data.body, 20_000, 'Body', false), extra, now(), recordId, user.id, 'draft']);
      return NextResponse.json({ id: recordId, updated: true });
    }
    if (path[0] === 'schedule' && path[1]) {
      const due = Number(data.due);
      if (!Number.isSafeInteger(due) || due < Date.now() / 1000 + 60) throw new Error('Invalid schedule time.');
      const scheduled = await dbGet('SELECT s.record_id FROM social_schedule s JOIN records r ON r.id=s.record_id WHERE s.record_id=? AND r.owner=? AND s.status=?', [id(path[1]), user.id, 'pending']);
      if (!scheduled) throw new Error('Schedule unavailable.');
      await dbRun('UPDATE social_schedule SET due=? WHERE record_id=? AND status=?', [due, id(path[1]), 'pending']);
      return NextResponse.json({ updated: true });
    }
    if (path[0] === 'highlights' && path[1]) {
      if (path[2] === 'items' && path[3]) {
        const highlight = await dbGet<{ owner: number }>('SELECT owner FROM social_highlights WHERE id=?', [id(path[1])]);
        if (!highlight || Number(highlight.owner) !== user.id) throw new Error('Only the owner may edit this highlight.');
        await dbRun('UPDATE social_highlight_items SET position=? WHERE highlight_id=? AND story_id=?', [Math.max(0, Number(data.position || 0)), id(path[1]), id(path[3])]);
        return NextResponse.json({ updated: true });
      }
      await dbRun('UPDATE social_highlights SET title=? WHERE id=? AND owner=?', [boundedText(data.title, 100, 'Title'), id(path[1]), user.id]);
      return NextResponse.json({ updated: true });
    }
    if (path[0] === 'circles' && path[1]) {
      await dbRun('UPDATE social_circles SET name=?,description=?,visibility=? WHERE id=? AND owner=?', [boundedText(data.name, 100, 'Name'), boundedText(data.description, 500, 'Description', false), String(data.visibility || 'public'), id(path[1]), user.id]);
      return NextResponse.json({ updated: true });
    }
    return NextResponse.json({ error: 'Social route not found.' }, { status: 404 });
  } catch (error) { return handleError(error); }
}

export async function DELETE(request: Request, context: Context) {
  try {
    await ensureDatabaseSchema();
    const path = segments((await context.params).path || []);
    const user = authRequired(await currentUser(request));
    if (path[0] === 'media' && path[1]) return NextResponse.json(await deleteMedia(user, path[1]));
    if (path[0] === 'messages' && path[1] === 'item' && path[2]) {
      await dbRun('UPDATE direct_messages SET removed=TRUE WHERE id=? AND (sender=? OR recipient=?)', [id(path[2]), user.id, user.id]);
      return NextResponse.json({ removed: true });
    }
    if (path[0] === 'drafts' && path[1]) {
      await deleteDraft(id(path[1]), Number(user.id));
      return NextResponse.json({ deleted: true });
    }
    if (path[0] === 'schedule' && path[1]) {
      await dbRun('DELETE FROM social_schedule WHERE record_id IN (SELECT id FROM records WHERE id=? AND owner=?)', [id(path[1]), user.id]);
      await deleteDraft(id(path[1]), Number(user.id));
      return NextResponse.json({ deleted: true });
    }
    if (path[0] === 'stories' && path[1]) {
      const record = await findRecord(id(path[1]), user);
      if (!record || Number(record.owner) !== user.id || record.extra?.format !== 'story') throw new Error('Story unavailable.');
      await dbRun('UPDATE records SET state=?,updated=? WHERE id=? AND owner=?', ['archived', now(), id(path[1]), user.id]);
      return NextResponse.json({ deleted: true });
    }
    if (path[0] === 'highlights' && path[1]) {
      if (path[2] === 'items' && path[3]) {
        await dbRun('DELETE FROM social_highlight_items WHERE highlight_id=? AND story_id=? AND highlight_id IN (SELECT id FROM social_highlights WHERE owner=?)', [id(path[1]), id(path[3]), user.id]);
        return NextResponse.json({ deleted: true });
      }
      await dbRun('DELETE FROM social_highlights WHERE id=? AND owner=?', [id(path[1]), user.id]);
      return NextResponse.json({ deleted: true });
    }
    if (path[0] === 'circles' && path[1]) {
      await dbRun('DELETE FROM social_circles WHERE id=? AND owner=?', [id(path[1]), user.id]);
      return NextResponse.json({ deleted: true });
    }
    return NextResponse.json({ error: 'Social route not found.' }, { status: 404 });
  } catch (error) { return handleError(error); }
}

type DbRow = Record<string, unknown>;
