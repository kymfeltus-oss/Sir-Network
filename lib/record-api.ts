import { NextResponse } from 'next/server';
import { textsIn } from '@/lib/ai/member-guard';
import { currentUser, now } from '@/lib/auth';
import { dbInsert, dbGet } from '@/lib/db';
import { authRequired, handleError, readJson, safeUrl, text, refuseObjectionable } from '@/lib/http';
import { getChannelForUser, updateOwnedRecord } from '@/lib/sir';
import { checkAttachedMedia } from '@/lib/social';

const KINDS = new Set(['post', 'article', 'live', 'event', 'tier', 'product', 'giving', 'contact', 'campaign', 'collab']);

export async function saveRecord(request: Request, recordId?: number) {
  try {
    const data = await readJson(request);
    const user = authRequired(await currentUser(request));
    const kind = text(data.kind, 'kind', 20);
    const title = text(data.title, 'title', 160);
    const body = text(data.body, 'body', 20_000, false);
    const visibility = text(data.visibility || 'public', 'visibility', 12, false) || 'public';
    const state = text(data.state || 'published', 'state', 12, false) || 'published';
    if (!KINDS.has(kind) || !['public', 'members'].includes(visibility) || !['draft', 'published', 'ended'].includes(state)) throw new Error('Invalid content settings.');
    const extra = data.extra && typeof data.extra === 'object' && !Array.isArray(data.extra) ? { ...(data.extra as Record<string, unknown>) } : {};
    for (const key of ['media', 'source']) if (extra[key] !== undefined) extra[key] = safeUrl(extra[key]);
    // Everything else a post carries, such as poll options, is words people see.
    const { media: _media, source: _source, ...words } = extra;
    refuseObjectionable(...textsIn(words));
    await checkAttachedMedia(extra, user);
    const channel = await getChannelForUser(user);
    if (['article', 'live', 'event', 'tier', 'product', 'giving', 'contact', 'collab'].includes(kind) && !channel) throw new Error('Create a channel first.');
    const time = now();
    if (recordId) {
      const existing = await dbGet<any>('SELECT * FROM records WHERE id=?', [recordId]);
      if (!existing || Number(existing.owner) !== Number(user.id)) throw new Error('Only the owner may edit.');
      await updateOwnedRecord(recordId, user, { kind, title, body, extra: JSON.stringify(extra), visibility, state });
      return NextResponse.json({ id: recordId, ok: true });
    }
    const id = await dbInsert('INSERT INTO records(kind,owner,channel_id,title,body,extra,visibility,state,created,updated) VALUES(?,?,?,?,?,?,?,?,?,?)', [kind, user.id, channel?.id || null, title, body, JSON.stringify(extra), visibility, state, time, time]);
    return NextResponse.json({ id, ok: true }, { status: 201 });
  } catch (error) { return handleError(error); }
}
