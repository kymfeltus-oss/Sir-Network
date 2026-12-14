import { NextResponse } from 'next/server';
import { dbAll, dbGet } from '@/lib/db';
import { handleError, jsonError } from '@/lib/http';
import { extraText } from '@/lib/sir';

export const runtime = 'nodejs';

// GET /api/social/accounts/{uid}/highlights (legacy social_account_highlights). Story media lives in records.extra.
export async function GET(_request: Request, context: { params: Promise<{ account: string }> }) {
  try {
    const { account } = await context.params;
    const uid = Number(account);
    if (!Number.isInteger(uid) || uid <= 0 || !await dbGet('SELECT id FROM users WHERE id=?', [uid])) return jsonError('Account unavailable.', 404);
    const rows = await dbAll<{ id: number; title: string; created: number; cover: string | null }>(`SELECT h.id,h.title,h.created,(SELECT ${extraText('media')} FROM social_highlight_items hi JOIN records r ON r.id=hi.story_id WHERE hi.highlight_id=h.id ORDER BY hi.position LIMIT 1) AS cover FROM social_highlights h WHERE h.owner=? ORDER BY h.id DESC`, [uid]);
    return NextResponse.json({ items: rows.map(row => ({ id: Number(row.id), title: row.title, created: Number(row.created), cover: row.cover || '' })), next: null });
  } catch (error) { return handleError(error); }
}
