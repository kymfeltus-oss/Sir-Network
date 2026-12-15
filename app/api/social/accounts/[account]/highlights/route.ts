import { NextResponse } from 'next/server';
import { dbAll, dbGet } from '@/lib/db';
import { currentUser } from '@/lib/auth';
import { handleError, jsonError } from '@/lib/http';
import { extraText } from '@/lib/sir';

export const runtime = 'nodejs';

// GET /api/social/accounts/{uid}/highlights (legacy social_account_highlights). Story media lives in records.extra.
export async function GET(request: Request, context: { params: Promise<{ account: string }> }) {
  try {
    const { account } = await context.params;
    const uid = Number(account);
    const viewer = await currentUser(request);
    const target = Number.isInteger(uid) && uid > 0 ? await dbGet<{ id: number; is_private: boolean }>('SELECT id,is_private FROM users WHERE id=?', [uid]) : null;
    if (!target) return jsonError('Account unavailable.', 404);
    if (target.is_private && Number(viewer?.id || 0) !== uid && !await dbGet('SELECT 1 AS ok FROM follows WHERE follower_id=? AND following_id=?', [viewer?.id || 0, uid])) return NextResponse.json({ items: [], next: null, private: true });
    const rows = await dbAll<{ id: number; title: string; created: number; cover: string | null }>(`SELECT h.id,h.title,h.created,(SELECT ${extraText('media')} FROM social_highlight_items hi JOIN records r ON r.id=hi.story_id WHERE hi.highlight_id=h.id ORDER BY hi.position LIMIT 1) AS cover FROM social_highlights h WHERE h.owner=? ORDER BY h.id DESC`, [uid]);
    return NextResponse.json({ items: rows.map(row => ({ id: Number(row.id), title: row.title, created: Number(row.created), cover: row.cover || '' })), next: null });
  } catch (error) { return handleError(error); }
}
