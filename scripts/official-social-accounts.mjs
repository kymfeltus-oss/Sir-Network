#!/usr/bin/env node
/**
 * Operator tool for SIR Network's official and automated community accounts (users.is_automated).
 *
 *   node scripts/official-social-accounts.mjs status
 *   node scripts/official-social-accounts.mjs remove [--confirm] [--allow-reprovision]
 *   node scripts/official-social-accounts.mjs set-password <handle>
 *
 * Uses PostgreSQL when DATABASE_URL (or POSTGRES_URL) is set, otherwise local SQLite (SIR_DB or data/sir.sqlite3).
 *
 * remove: deletes every is_automated account and everything attached to it (its posts, Stories, comments, likes,
 *   circles and messages, plus members' comments, likes, votes and reports on its posts) in foreign-key order, in one
 *   transaction. On PostgreSQL it refuses to run without --confirm. The provisioning marker stays, so `npm run
 *   db:migrate` does not bring the accounts back; add --allow-reprovision to clear it too.
 * set-password: lets the team sign in to one automated account. The password comes from SIR_OFFICIAL_ACCOUNT_PASSWORD
 *   or a hidden prompt, and is hashed in the lib/auth.ts format. It is never printed or stored in plain text.
 */
import path from 'node:path';
import readline from 'node:readline';
import { DatabaseSync } from 'node:sqlite';
import postgres from 'postgres';
import { OFFICIAL_SEED_MARKER, passwordHash } from '../lib/official-social.mjs';

const [command = 'status', ...args] = process.argv.slice(2);
const url = process.env.DATABASE_URL || process.env.DATABASE_URL_DATABASE_URL || process.env.DATABASE_URL_POSTGRES_URL || process.env.POSTGRES_URL;
const engine = url ? 'postgres' : 'sqlite';
const automated = engine === 'postgres' ? 'is_automated' : 'is_automated=1';

let pg = null;
let sqlite = null;
if (engine === 'postgres') pg = postgres(url, { max: 1 });
else {
  sqlite = new DatabaseSync(process.env.SIR_DB || path.join(process.cwd(), 'data', 'sir.sqlite3'));
  sqlite.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 10000;');
}

const toPg = statement => { let index = 0; return statement.replace(/\?/g, () => `$${++index}`); };
async function all(statement, params = [], tx = null) {
  return engine === 'postgres' ? [...await (tx || pg).unsafe(toPg(statement), params)] : sqlite.prepare(statement).all(...params);
}
async function run(statement, params = [], tx = null) {
  if (engine === 'postgres') return Number((await (tx || pg).unsafe(toPg(statement), params)).count || 0);
  return Number(sqlite.prepare(statement).run(...params).changes || 0);
}
async function hasTable(name, tx = null) {
  const rows = engine === 'postgres'
    ? await all('SELECT 1 AS ok FROM information_schema.tables WHERE table_schema = current_schema() AND table_name=?', [name], tx)
    : await all("SELECT 1 AS ok FROM sqlite_master WHERE type='table' AND name=?", [name]);
  return rows.length > 0;
}
async function transaction(fn) {
  if (engine === 'postgres') return pg.begin(tx => fn(tx));
  sqlite.exec('BEGIN');
  try { const result = await fn(null); sqlite.exec('COMMIT'); return result; } catch (error) { sqlite.exec('ROLLBACK'); throw error; }
}

function hiddenPrompt(question) {
  return new Promise(resolve => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    rl._writeToOutput = text => { if (text.includes(question)) process.stdout.write(text); };
    rl.question(question, answer => { rl.close(); process.stdout.write('\n'); resolve(answer); });
  });
}

async function main() {
  console.log(`Database: ${engine}`);
  if (!(await all('SELECT 1 AS ok FROM users LIMIT 1').then(() => true).catch(() => false))) throw new Error('users table not found.');
  const accounts = await all(`SELECT id,handle,badge_label FROM users WHERE ${automated} ORDER BY id`);
  const ids = accounts.map(row => Number(row.id)).filter(id => Number.isSafeInteger(id) && id > 0);

  if (command === 'status') {
    const marker = await all('SELECT value FROM network_settings WHERE key=?', [OFFICIAL_SEED_MARKER]);
    console.log(`Provisioning marker: ${marker.length ? 'present' : 'absent'}`);
    console.log(`Automated accounts: ${accounts.length}${accounts.length ? `\n${accounts.map(row => `  @${row.handle} (${row.badge_label || 'no label'})`).join('\n')}` : ''}`);
    if (ids.length) {
      const [records] = await all(`SELECT COUNT(*) AS count FROM records WHERE owner IN (${ids.join(',')})`);
      const [comments] = await all(`SELECT COUNT(*) AS count FROM comments WHERE owner IN (${ids.join(',')})`);
      console.log(`Posts and Stories: ${Number(records.count)}, comments: ${Number(comments.count)}`);
    }
    return;
  }

  if (command === 'set-password') {
    const handle = String(args[0] || '').replace(/^@/, '').toLowerCase();
    const target = accounts.find(row => String(row.handle).toLowerCase() === handle);
    if (!target) throw new Error(`@${handle || '?'} is not an automated account.`);
    const password = process.env.SIR_OFFICIAL_ACCOUNT_PASSWORD || await hiddenPrompt(`New password for @${target.handle}: `);
    if (String(password).length < 12) throw new Error('Use at least 12 characters.');
    await run('UPDATE users SET password=? WHERE id=?', [passwordHash(password), target.id]);
    console.log(`Password set for @${target.handle}.`);
    return;
  }

  if (command !== 'remove') throw new Error('Usage: status | remove [--confirm] [--allow-reprovision] | set-password <handle>');
  if (engine === 'postgres' && !args.includes('--confirm')) throw new Error(`Refusing to delete ${ids.length} automated accounts from PostgreSQL without --confirm.`);
  if (!ids.length) {
    console.log('No automated accounts to remove.');
  } else {
    const users = ids.join(',');
    const records = `SELECT id FROM records WHERE owner IN (${users})`;
    const messages = `SELECT id FROM direct_messages WHERE sender IN (${users}) OR recipient IN (${users})`;
    const steps = [
      ['social_notices', `DELETE FROM social_notices WHERE recipient IN (${users}) OR actor IN (${users}) OR (kind IN ('like','comment','repost','mention') AND object_id IN (${records}))`],
      ['message_reports', `DELETE FROM message_reports WHERE reporter IN (${users}) OR message_id IN (${messages})`],
      ['direct_messages', `DELETE FROM direct_messages WHERE sender IN (${users}) OR recipient IN (${users}) OR shared_record_id IN (${records})`],
      ['reports', `DELETE FROM reports WHERE reporter IN (${users}) OR record_id IN (${records})`],
      ['comments', `DELETE FROM comments WHERE owner IN (${users}) OR record_id IN (${records})`],
      ['social_highlight_items', `DELETE FROM social_highlight_items WHERE story_id IN (${records}) OR highlight_id IN (SELECT id FROM social_highlights WHERE owner IN (${users}))`],
      ['social_schedule', `DELETE FROM social_schedule WHERE record_id IN (${records})`],
      ['social_story_views', `DELETE FROM social_story_views WHERE story_id IN (${records}) OR user_id IN (${users})`],
      ['social_votes', `DELETE FROM social_votes WHERE record_id IN (${records}) OR user_id IN (${users})`],
      ['actions', `DELETE FROM actions WHERE record_id IN (${records}) OR user_id IN (${users})`],
      ['social_details', `DELETE FROM social_details WHERE record_id IN (${records})`],
      ['records', `DELETE FROM records WHERE owner IN (${users})`],
      ['social_circle_members', `DELETE FROM social_circle_members WHERE user_id IN (${users}) OR circle_id IN (SELECT id FROM social_circles WHERE owner IN (${users}))`],
      ['social_circles', `DELETE FROM social_circles WHERE owner IN (${users})`],
      ['social_highlights', `DELETE FROM social_highlights WHERE owner IN (${users})`],
      ['social_media', `DELETE FROM social_media WHERE owner IN (${users})`],
      ['follows', `DELETE FROM follows WHERE follower_id IN (${users}) OR following_id IN (${users})`],
      ['social_follow_requests', `DELETE FROM social_follow_requests WHERE requester IN (${users}) OR target IN (${users})`],
      ['blocks', `DELETE FROM blocks WHERE user_id IN (${users}) OR blocked_id IN (${users})`],
      ['message_preferences', `DELETE FROM message_preferences WHERE user_id IN (${users})`],
      ['sessions', `DELETE FROM sessions WHERE user_id IN (${users})`],
      ['users', `DELETE FROM users WHERE id IN (${users}) AND ${automated}`]
    ];
    await transaction(async tx => {
      for (const [table, statement] of steps) {
        if (!(await hasTable(table, tx))) continue;
        const changes = await run(statement, [], tx);
        if (changes) console.log(`  ${table}: ${changes} removed`);
      }
    });
    console.log(`Removed ${ids.length} automated accounts and their content.`);
  }
  if (args.includes('--allow-reprovision')) {
    await run('DELETE FROM network_settings WHERE key=?', [OFFICIAL_SEED_MARKER]);
    console.log('Provisioning marker cleared: the next db:migrate (or local SQLite start) provisions the accounts again.');
  } else {
    console.log('Provisioning marker kept: db:migrate will not recreate the accounts.');
  }
}

try {
  await main();
} catch (error) {
  console.error(`FAILED: ${error instanceof Error ? error.message : error}`);
  process.exitCode = 1;
} finally {
  if (pg) await pg.end({ timeout: 5 });
  if (sqlite) sqlite.close();
}
