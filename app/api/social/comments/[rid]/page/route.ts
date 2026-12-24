import { NextResponse } from 'next/server';
import { currentUser } from '@/lib/auth';
import { dbAll } from '@/lib/db';
import { handleError, jsonError, pageParams } from '@/lib/http';
import { findRecord } from '@/lib/sir';
import { COMMENT_SELECT, commentWithBadge } from '@/lib/social';
import { suspendedAccount } from '@/lib/suspension';

export const runtime = 'nodejs';

// GET /api/social/comments/{rid}/page (legacy social_comment_page): newest page first, returned oldest-to-newest.
export async function GET(request: Request, context: { params: Promise<{ rid: string }> }) {
  try {
    const { rid } = await context.params;
    const { before, limit } = pageParams(request, 30, 50);
    const user = await currentUser(request);
    const record = await findRecord(Number(rid), user);
    if (!record) return jsonError('Conversation unavailable.', 404);
    if (record.state !== 'published') return NextResponse.json({ items: [], next: null });
    const uid = Number(user?.id || 0);
    const rows = await dbAll<Parameters<typeof commentWithBadge>[0]>(`${COMMENT_SELECT} WHERE m.record_id=? AND NOT m.hidden AND NOT ${suspendedAccount('m.owner')}${before ? ' AND m.id<?' : ''} AND NOT EXISTS (SELECT 1 FROM blocks b WHERE (b.user_id=? AND b.blocked_id=m.owner) OR (b.blocked_id=? AND b.user_id=m.owner)) ORDER BY m.id DESC LIMIT ?`, [record.id, ...(before ? [before] : []), uid, uid, limit + 1]);
    const items = rows.slice(0, limit).map(commentWithBadge);
    return NextResponse.json({ items: items.reverse(), next: rows.length > limit ? Number(rows[limit - 1].id) : null });
  } catch (error) { return handleError(error); }
}
