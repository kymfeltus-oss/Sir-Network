import 'server-only';

import { now, type UserRow } from '@/lib/auth';
import { ensureContentReports, removedByReport } from '@/lib/content-reports';
import { dbAll, dbBool, dbGet, dbInsert, dbRun, dbTransaction, type DbRow } from '@/lib/db';
import { ApiError } from '@/lib/http';
import { ensureIdentityUserForLegacy } from '@/lib/session-security';
import { findRecord } from '@/lib/sir';
import { ensureSocietySchema, societyContentAuthor } from '@/lib/society';
import { suspendedAccount } from '@/lib/suspension';

/* Reports and what an administrator does with them. Posts and direct messages each have their own older report table;
   everything else shares content_reports. */

export const CONTENT_TYPES = ['comment', 'live_chat', 'society_comment', 'society_thread', 'society_reply'] as const;
export type ContentType = (typeof CONTENT_TYPES)[number];
export const REPORT_TYPES = ['post', 'message', ...CONTENT_TYPES] as const;
export type ReportType = (typeof REPORT_TYPES)[number];

/** Where each type keeps its reports and the thing reported. Without a `remove`, the settled report itself hides it. */
const SOURCES: Record<ReportType, { reports: string; target: string; open: string; content: string; owner: string; body: string; removed: string; remove: null | (() => [string, unknown[]]) }> = {
  post: { reports: 'reports', target: 'record_id', open: '', content: 'records', owner: 'owner', body: "c.title || CASE WHEN c.title<>'' AND c.body<>'' THEN ' · ' ELSE '' END || c.body", removed: "c.state<>'published'", remove: () => ['UPDATE records SET state=? WHERE id=?', ['hidden']] },
  comment: { reports: 'content_reports', target: 'target_id', open: " AND p.kind='comment'", content: 'comments', owner: 'owner', body: 'c.body', removed: 'c.hidden', remove: () => ['UPDATE comments SET hidden=? WHERE id=?', [dbBool(true)]] },
  live_chat: { reports: 'content_reports', target: 'target_id', open: " AND p.kind='live_chat'", content: 'sir_live_chat_messages', owner: 'user_id', body: 'c.body', removed: 'c.hidden', remove: () => ['UPDATE sir_live_chat_messages SET hidden=? WHERE id=?', [dbBool(true)]] },
  message: { reports: 'message_reports', target: 'message_id', open: '', content: 'direct_messages', owner: 'sender', body: 'c.body', removed: 'c.removed', remove: () => ['UPDATE direct_messages SET removed=? WHERE id=?', [dbBool(true)]] },
  society_comment: { reports: 'content_reports', target: 'target_id', open: " AND p.kind='society_comment'", content: 'society_post_comments', owner: 'user_id', body: 'c.body', removed: removedByReport('society_comment', 'c.id'), remove: null },
  society_thread: { reports: 'content_reports', target: 'target_id', open: " AND p.kind='society_thread'", content: 'society_threads', owner: 'user_id', body: "c.title || ' · ' || c.body", removed: removedByReport('society_thread', 'c.id'), remove: null },
  society_reply: { reports: 'content_reports', target: 'target_id', open: " AND p.kind='society_reply'", content: 'society_thread_replies', owner: 'user_id', body: 'c.body', removed: removedByReport('society_reply', 'c.id'), remove: null }
};

const MISSING: Record<ContentType, string> = {
  comment: 'That comment is no longer available.', live_chat: 'That message is no longer available.',
  society_comment: 'That comment is no longer available.', society_thread: 'That discussion is no longer available.', society_reply: 'That reply is no longer available.'
};

async function ensureReportTables() {
  await ensureSocietySchema();
  await ensureContentReports();
}

/** Who wrote the comment, message or discussion, or null when this member cannot see it. */
async function visibleAuthor(request: Request, user: UserRow, kind: ContentType, id: number) {
  if (!Number.isSafeInteger(id) || id < 1) return null;
  if (kind === 'live_chat') return (await dbGet<{ owner: number }>('SELECT user_id AS owner FROM sir_live_chat_messages WHERE id=? AND NOT hidden', [id]))?.owner ?? null;
  if (kind !== 'comment') return societyContentAuthor(request, user, kind, id);
  const comment = await dbGet<{ owner: number; record_id: number }>('SELECT owner,record_id FROM comments WHERE id=? AND NOT hidden', [id]);
  return comment && await findRecord(Number(comment.record_id), user) ? comment.owner : null;
}

/** Reports something the member can see. Reporting the same thing twice keeps one open report. */
export async function reportContent(request: Request, user: UserRow, kind: ContentType, targetId: number, reason: string) {
  await ensureReportTables();
  const owner = await visibleAuthor(request, user, kind, targetId);
  if (owner === null) throw new ApiError(MISSING[kind], 404);
  if (Number(owner) === Number(user.id)) throw new ApiError("You can't report yourself.", 400);
  if (await dbGet("SELECT 1 AS ok FROM content_reports WHERE kind=? AND target_id=? AND reporter=? AND status='open'", [kind, targetId, user.id])) return;
  await dbInsert('INSERT INTO content_reports(kind,target_id,owner,reporter,reason,created) VALUES(?,?,?,?,?,?)', [kind, targetId, owner, user.id, reason, now()]);
}

/** Reported direct messages are private correspondence, so only the Platform Administrator is shown them. */
const reportTypes = (withMessages: boolean) => REPORT_TYPES.filter(type => withMessages || type !== 'message');

/** How many reports wait for a decision. */
export async function countOpenReports(withMessages: boolean) {
  await ensureReportTables();
  const counts = await Promise.all(reportTypes(withMessages).map(type => {
    const { reports, target, open, content } = SOURCES[type];
    return dbGet<{ count: number }>(`SELECT COUNT(*) AS count FROM ${reports} p JOIN ${content} c ON c.id=p.${target} WHERE p.status='open'${open}`);
  }));
  return counts.reduce((sum, row) => sum + Number(row?.count || 0), 0);
}

/** Every report, open ones first, with what was reported and who wrote it. `platform` adds reported direct messages and
    the suspended accounts. */
export async function moderationQueue(platform: boolean) {
  await ensureReportTables();
  const lists = await Promise.all(reportTypes(platform).map(async type => {
    const { reports, target, open, content, owner, body, removed } = SOURCES[type];
    const rows = await dbAll<DbRow>(`SELECT p.id,p.${target} AS target_id,p.reason,p.created,p.status,${body} AS body,CASE WHEN ${removed} THEN 1 ELSE 0 END AS removed,${type === 'comment' ? 'c.record_id' : type === 'post' ? 'c.id' : type === 'message' ? 'c.shared_record_id' : 'NULL'} AS post_id,
        u.id AS author_id,u.handle AS author_handle,u.name AS author_name,CASE WHEN ${suspendedAccount('u.id')} THEN 1 ELSE 0 END AS suspended,CASE WHEN u.admin OR u.role IN ('owner','admin') THEN 1 ELSE 0 END AS staff,r.handle AS reporter_handle
      FROM ${reports} p JOIN ${content} c ON c.id=p.${target} JOIN users u ON u.id=c.${owner} LEFT JOIN users r ON r.id=p.reporter
      WHERE 1=1${open} ORDER BY CASE WHEN p.status='open' THEN 0 ELSE 1 END,p.id DESC LIMIT 60`);
    return rows.map(row => ({
      type, id: Number(row.id), reason: String(row.reason), created: Number(row.created), status: String(row.status), text: String(row.body || '').slice(0, 600), removed: Boolean(Number(row.removed)),
      postId: row.post_id == null ? null : Number(row.post_id), reporter: row.reporter_handle ? String(row.reporter_handle) : null,
      author: { id: Number(row.author_id), handle: String(row.author_handle), name: String(row.author_name), suspended: Boolean(Number(row.suspended)), staff: Boolean(Number(row.staff)) }
    }));
  }));
  const suspended = !platform ? [] : await dbAll<DbRow>(`SELECT u.id,u.handle,u.name FROM users u WHERE ${suspendedAccount('u.id')} ORDER BY u.handle LIMIT 200`);
  return {
    reports: lists.flat().sort((left, right) => Number(right.status === 'open') - Number(left.status === 'open') || right.created - left.created),
    suspended: suspended.map(row => ({ id: Number(row.id), handle: String(row.handle), name: String(row.name) }))
  };
}

/** Removes the reported content, or leaves it. Either way every open report about it is settled. */
export async function settleReport(admin: UserRow, type: ReportType, reportId: number, decision: 'remove' | 'dismiss') {
  await ensureReportTables();
  const { reports, target, open, remove } = SOURCES[type];
  const report = await dbGet<{ target_id: number | null; status: string }>(`SELECT p.${target} AS target_id,p.status FROM ${reports} p WHERE p.id=?${open}`, [reportId]);
  if (!report?.target_id) throw new ApiError('That report is no longer available.', 404);
  if (report.status !== 'open') throw new ApiError('That report is already settled. Refresh to see the latest.', 409);
  // The words these tables have always used for a removed post and a removed message.
  const status = decision === 'dismiss' ? 'dismiss' : type === 'post' ? 'hide' : 'remove';
  await dbTransaction(async () => {
    if (decision === 'remove' && remove) { const [statement, params] = remove(); await dbRun(statement, [...params, report.target_id]); }
    await dbRun(`UPDATE ${reports} SET status=? WHERE id=?`, [status, reportId]);
    await dbRun(`UPDATE ${reports} SET status=? WHERE ${target}=? AND status='open'${open.replace('p.', '')}`, [status, report.target_id]);
    await dbRun('INSERT INTO audit(actor,action,object_id,created) VALUES(?,?,?,?)', [admin.id, `${type === 'post' ? 'moderation' : `${type}_moderation`}.${status}`, report.target_id, now()]);
  });
}

/** Suspends an account, or lifts it. Only the Platform Administrator may (the route checks). Suspending signs it out everywhere; lib/auth.ts then refuses it a new session. */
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
