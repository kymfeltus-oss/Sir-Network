import 'server-only';

import { now, type UserRow } from '@/lib/auth';
import { databaseMode, dbAll, dbBool, dbGet, dbInsert, dbRun, dbTransaction, ensureDatabaseSchema, type DbRow } from '@/lib/db';
import { ApiError } from '@/lib/http';
import { ensureIdentityUserForLegacy } from '@/lib/session-security';
import { findRecord } from '@/lib/sir';
import { suspendedAccount } from '@/lib/suspension';

/* Reports and what an administrator does with them. Posts and direct messages each have their own older report table;
   comments and live chat messages share content_reports. */

export const REPORT_TYPES = ['post', 'comment', 'live_chat', 'message'] as const;
export type ReportType = (typeof REPORT_TYPES)[number];

/** Where each type keeps its reports and the thing reported. */
const SOURCES: Record<ReportType, { reports: string; target: string; open: string; content: string; owner: string; body: string; removed: string; remove: () => [string, unknown[]] }> = {
  post: { reports: 'reports', target: 'record_id', open: '', content: 'records', owner: 'owner', body: "c.title || CASE WHEN c.title<>'' AND c.body<>'' THEN ' · ' ELSE '' END || c.body", removed: "c.state<>'published'", remove: () => ['UPDATE records SET state=? WHERE id=?', ['hidden']] },
  comment: { reports: 'content_reports', target: 'target_id', open: " AND p.kind='comment'", content: 'comments', owner: 'owner', body: 'c.body', removed: 'c.hidden', remove: () => ['UPDATE comments SET hidden=? WHERE id=?', [dbBool(true)]] },
  live_chat: { reports: 'content_reports', target: 'target_id', open: " AND p.kind='live_chat'", content: 'sir_live_chat_messages', owner: 'user_id', body: 'c.body', removed: 'c.hidden', remove: () => ['UPDATE sir_live_chat_messages SET hidden=? WHERE id=?', [dbBool(true)]] },
  message: { reports: 'message_reports', target: 'message_id', open: '', content: 'direct_messages', owner: 'sender', body: 'c.body', removed: 'c.removed', remove: () => ['UPDATE direct_messages SET removed=? WHERE id=?', [dbBool(true)]] }
};

let ready: Promise<void> | null = null;

/** Creates the table on first use, like social_files. */
export function ensureModerationTable() {
  ready ??= (async () => {
    await ensureDatabaseSchema();
    const postgres = databaseMode() === 'postgres';
    const whole = postgres ? 'BIGINT' : 'INTEGER';
    // No foreign keys: the app may not own the tables they would point at. lib/account-deletion.ts clears these rows.
    await dbRun(`CREATE TABLE IF NOT EXISTS content_reports(id ${postgres ? 'BIGSERIAL' : 'INTEGER'} PRIMARY KEY,kind TEXT NOT NULL,target_id ${whole} NOT NULL,owner ${whole},reporter ${whole},reason TEXT NOT NULL,created ${whole} NOT NULL,status TEXT NOT NULL DEFAULT 'open')`);
    await dbRun('CREATE INDEX IF NOT EXISTS content_reports_target ON content_reports(kind,target_id)');
  })().catch(error => { ready = null; throw error; });
  return ready;
}

/** Reports a comment or a live chat message the member can see. Reporting the same thing twice keeps one open report. */
export async function reportContent(user: UserRow, kind: 'comment' | 'live_chat', targetId: number, reason: string) {
  await ensureModerationTable();
  const missing = new ApiError(kind === 'comment' ? 'That comment is no longer available.' : 'That message is no longer available.', 404);
  if (!Number.isSafeInteger(targetId) || targetId < 1) throw missing;
  const target = kind === 'comment'
    ? await dbGet<{ owner: number; record_id: number }>('SELECT owner,record_id FROM comments WHERE id=? AND NOT hidden', [targetId])
    : await dbGet<{ owner: number; record_id: null }>('SELECT user_id AS owner,NULL AS record_id FROM sir_live_chat_messages WHERE id=? AND NOT hidden', [targetId]);
  if (!target || (target.record_id && !await findRecord(Number(target.record_id), user))) throw missing;
  if (Number(target.owner) === Number(user.id)) throw new ApiError("You can't report yourself.", 400);
  if (await dbGet("SELECT 1 AS ok FROM content_reports WHERE kind=? AND target_id=? AND reporter=? AND status='open'", [kind, targetId, user.id])) return;
  await dbInsert('INSERT INTO content_reports(kind,target_id,owner,reporter,reason,created) VALUES(?,?,?,?,?,?)', [kind, targetId, target.owner, user.id, reason, now()]);
}

/** How many reports wait for a decision. */
export async function countOpenReports() {
  await ensureModerationTable();
  const counts = await Promise.all(REPORT_TYPES.map(type => {
    const { reports, target, open, content } = SOURCES[type];
    return dbGet<{ count: number }>(`SELECT COUNT(*) AS count FROM ${reports} p JOIN ${content} c ON c.id=p.${target} WHERE p.status='open'${open}`);
  }));
  return counts.reduce((sum, row) => sum + Number(row?.count || 0), 0);
}

/** Every report, open ones first, with what was reported and who wrote it. */
export async function moderationQueue() {
  await ensureModerationTable();
  const lists = await Promise.all(REPORT_TYPES.map(async type => {
    const { reports, target, open, content, owner, body, removed } = SOURCES[type];
    const rows = await dbAll<DbRow>(`SELECT p.id,p.${target} AS target_id,p.reason,p.created,p.status,${body} AS body,CASE WHEN ${removed} THEN 1 ELSE 0 END AS removed,${type === 'comment' ? 'c.record_id' : type === 'post' ? 'c.id' : 'NULL'} AS post_id,
        u.id AS author_id,u.handle AS author_handle,u.name AS author_name,CASE WHEN ${suspendedAccount('u.id')} THEN 1 ELSE 0 END AS suspended,CASE WHEN u.admin OR u.role IN ('owner','admin') THEN 1 ELSE 0 END AS staff,r.handle AS reporter_handle
      FROM ${reports} p JOIN ${content} c ON c.id=p.${target} JOIN users u ON u.id=c.${owner} LEFT JOIN users r ON r.id=p.reporter
      WHERE 1=1${open} ORDER BY CASE WHEN p.status='open' THEN 0 ELSE 1 END,p.id DESC LIMIT 60`);
    return rows.map(row => ({
      type, id: Number(row.id), reason: String(row.reason), created: Number(row.created), status: String(row.status), text: String(row.body || '').slice(0, 600), removed: Boolean(Number(row.removed)),
      postId: row.post_id == null ? null : Number(row.post_id), reporter: row.reporter_handle ? String(row.reporter_handle) : null,
      author: { id: Number(row.author_id), handle: String(row.author_handle), name: String(row.author_name), suspended: Boolean(Number(row.suspended)), staff: Boolean(Number(row.staff)) }
    }));
  }));
  const suspended = await dbAll<DbRow>(`SELECT u.id,u.handle,u.name FROM users u WHERE ${suspendedAccount('u.id')} ORDER BY u.handle LIMIT 200`);
  return {
    reports: lists.flat().sort((left, right) => Number(right.status === 'open') - Number(left.status === 'open') || right.created - left.created),
    suspended: suspended.map(row => ({ id: Number(row.id), handle: String(row.handle), name: String(row.name) }))
  };
}

/** Removes the reported content, or leaves it. Either way every open report about it is settled. */
export async function settleReport(admin: UserRow, type: ReportType, reportId: number, decision: 'remove' | 'dismiss') {
  await ensureModerationTable();
  const { reports, target, open, remove } = SOURCES[type];
  const report = await dbGet<{ target_id: number | null }>(`SELECT p.${target} AS target_id FROM ${reports} p WHERE p.id=?${open}`, [reportId]);
  if (!report?.target_id) throw new ApiError('That report is no longer available.', 404);
  // The words these tables have always used for a removed post and a removed message.
  const status = decision === 'dismiss' ? 'dismiss' : type === 'post' ? 'hide' : 'remove';
  await dbTransaction(async () => {
    if (decision === 'remove') { const [statement, params] = remove(); await dbRun(statement, [...params, report.target_id]); }
    await dbRun(`UPDATE ${reports} SET status=? WHERE id=?`, [status, reportId]);
    await dbRun(`UPDATE ${reports} SET status=? WHERE ${target}=? AND status='open'${open.replace('p.', '')}`, [status, report.target_id]);
    await dbRun('INSERT INTO audit(actor,action,object_id,created) VALUES(?,?,?,?)', [admin.id, `${type === 'post' ? 'moderation' : `${type}_moderation`}.${status}`, report.target_id, now()]);
  });
}

/** Suspends an account, or lifts it. Suspending signs it out everywhere; lib/auth.ts then refuses it a new session. */
export async function setSuspended(admin: UserRow, userId: number, suspended: boolean) {
  const target = await dbGet<UserRow>("SELECT * FROM users WHERE id=? AND role<>'deleted'", [userId]);
  if (!target) throw new ApiError('Account unavailable.', 404);
  if (suspended && (Boolean(target.admin) || ['owner', 'admin'].includes(String(target.role).toLowerCase()))) throw new ApiError("An administrator's account can't be suspended.", 403);
  await dbTransaction(async () => {
    const identity = await ensureIdentityUserForLegacy(userId);
    await dbRun('UPDATE identity_users SET account_status=?,updated_at=? WHERE id=?', [suspended ? 'suspended' : 'active', now() * 1000, identity.id]);
    if (suspended) {
      await dbRun('DELETE FROM sessions WHERE user_id=?', [userId]);
      await dbRun('UPDATE identity_sessions SET is_revoked=TRUE WHERE user_id=?', [identity.id]);
    }
    await dbRun('INSERT INTO audit(actor,action,object_id,created) VALUES(?,?,?,?)', [admin.id, suspended ? 'account.suspended' : 'account.unsuspended', userId, now()]);
  });
}
