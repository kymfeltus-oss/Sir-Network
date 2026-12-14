import { NextResponse } from 'next/server';
import { currentUser } from '@/lib/auth';
import { dbAll } from '@/lib/db';
import { handleError, jsonError } from '@/lib/http';
import { findRecord } from '@/lib/sir';

export const runtime = 'nodejs';

// GET /api/social/comments/{rid}/page (legacy social_comment_page): newest page first, returned oldest-to-newest.
export async function GET(request: Request, context: { params: Promise<{ rid: string }> }) {
  try {
    const { rid } = await context.params;
    const params = new URL(request.url).searchParams;
    const before = Number(params.get('before') || 0);
    const limit = Number(params.get('limit') || 30);
    if (!Number.isInteger(before) || before < 0 || !Number.isInteger(limit) || limit < 1 || limit > 50) throw new Error('Invalid pagination.');
    const user = await currentUser(request);
    const record = await findRecord(Number(rid), user);
    if (!record) return jsonError('Conversation unavailable.', 404);
    if (record.state !== 'published') return NextResponse.json({ items: [], next: null });
    const uid = Number(user?.id || 0);
    const rows = await dbAll<{ id: number; body: string; created: number; owner: number; name: string }>(`SELECT m.id,m.body,m.created,m.owner,u.name FROM comments m JOIN users u ON u.id=m.owner WHERE m.record_id=? AND NOT m.hidden${before ? ' AND m.id<?' : ''} AND NOT EXISTS (SELECT 1 FROM blocks b WHERE (b.user_id=? AND b.blocked_id=m.owner) OR (b.blocked_id=? AND b.user_id=m.owner)) ORDER BY m.id DESC LIMIT ?`, [record.id, ...(before ? [before] : []), uid, uid, limit + 1]);
    const items = rows.slice(0, limit).map(row => ({ ...row, id: Number(row.id), owner: Number(row.owner), created: Number(row.created) }));
    return NextResponse.json({ items: items.reverse(), next: rows.length > limit ? Number(rows[limit - 1].id) : null });
  } catch (error) { return handleError(error); }
}
