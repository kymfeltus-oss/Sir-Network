import 'server-only';

import { databaseMode, dbRun, ensureDatabaseSchema } from '@/lib/db';

let ready: Promise<void> | null = null;

async function create() {
  await ensureDatabaseSchema();
  const postgres = databaseMode() === 'postgres';
  const whole = postgres ? 'BIGINT' : 'INTEGER';
  // No foreign keys: the app may not own the tables they would point at. lib/account-deletion.ts clears these rows.
  await dbRun(`CREATE TABLE IF NOT EXISTS content_reports(id ${postgres ? 'BIGSERIAL' : 'INTEGER'} PRIMARY KEY,kind TEXT NOT NULL,target_id ${whole} NOT NULL,owner ${whole},reporter ${whole},reason TEXT NOT NULL,created ${whole} NOT NULL,status TEXT NOT NULL DEFAULT 'open')`);
  await dbRun('CREATE INDEX IF NOT EXISTS content_reports_target ON content_reports(kind,target_id)');
}

/** Creates the table on first use, like social_files. Tried twice: two servers creating it at once can make one of them fail. */
export function ensureContentReports() {
  ready ??= create().catch(create).catch(error => { ready = null; throw error; });
  return ready;
}

/** SQL: whether an administrator removed this Society comment, discussion or reply. Those tables have no hidden column, so
    the settled report is what hides them. */
export const removedByReport = (kind: 'society_comment' | 'society_thread' | 'society_reply', column: string) => `EXISTS (SELECT 1 FROM content_reports rr WHERE rr.kind='${kind}' AND rr.target_id=${column} AND rr.status='remove')`;
