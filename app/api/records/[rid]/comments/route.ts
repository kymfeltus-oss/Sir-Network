import { NextResponse } from 'next/server';
import { currentUser, now } from '@/lib/auth';
import { dbAll, dbGet, dbInsert, dbTransaction } from '@/lib/db';
import { authRequired, handleError, readJson, text } from '@/lib/http';
import { commentOutput, findRecord, type CommentRow } from '@/lib/sir';
import { createNotice, notifyMentions } from '@/lib/social';
import { suspendedAccount } from '@/lib/suspension';

export const runtime = 'nodejs';

export async function GET(request: Request, context: { params: Promise<{ rid: string }> }) {
  try {
    const { rid } = await context.params;
    const user = await currentUser(request);
    const record = await findRecord(Number(rid), user);
    if (!record) throw new Error('Content unavailable.');
    const uid = Number(user?.id || 0);
    const rows = await dbAll<CommentRow>(`SELECT c.id,c.record_id,c.owner,c.body,c.created,u.name,u.handle,u.avatar_url FROM comments c JOIN users u ON u.id=c.owner WHERE c.record_id=? AND NOT c.hidden AND NOT ${suspendedAccount('c.owner')} AND NOT EXISTS (SELECT 1 FROM blocks b WHERE (b.user_id=? AND b.blocked_id=c.owner) OR (b.blocked_id=? AND b.user_id=c.owner)) ORDER BY c.id ASC LIMIT 100`, [Number(rid), uid, uid]);
    return NextResponse.json(rows.map(commentOutput));
  } catch (error) { return handleError(error); }
}

export async function POST(request: Request, context: { params: Promise<{ rid: string }> }) {
  try {
    const { rid } = await context.params;
    const data = await readJson(request);
    const user = authRequired(await currentUser(request));
    if (!await findRecord(Number(rid), user)) throw new Error('Content unavailable.');
    const body = text(data.body, 'body', 5000);
    const comment = await dbTransaction(async () => {
      const id = await dbInsert('INSERT INTO comments(record_id,owner,body,created) VALUES(?,?,?,?)', [Number(rid), user.id, body, now()]);
      return dbGet<CommentRow>('SELECT c.id,c.record_id,c.owner,c.body,c.created,u.name,u.handle,u.avatar_url FROM comments c JOIN users u ON u.id=c.owner WHERE c.id=?', [id]);
    });
    if (!comment) throw new Error('Comment could not be created.');
    const record = await findRecord(Number(rid), user);
    if (record) await createNotice(Number(record.owner), user.id, 'comment', Number(rid));
    await notifyMentions(body, user, Number(rid));
    return NextResponse.json(commentOutput(comment), { status: 201 });
  } catch (error) { return handleError(error); }
}
