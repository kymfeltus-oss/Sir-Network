#!/usr/bin/env node
/**
 * Deletes the simulated accounts made before launch (users.is_automated). The app no longer creates them or shows them.
 *
 *   node scripts/simulated-accounts.mjs            lists them and what would go with them; changes nothing
 *   node scripts/simulated-accounts.mjs remove --confirm
 *
 * Uses PostgreSQL when DATABASE_URL (or POSTGRES_URL) is set, otherwise local SQLite (SIR_DB or data/sir.sqlite3).
 * remove deletes the accounts and everything attached to them (posts, Stories, comments, likes, circles, messages, and
 * members' comments, likes, votes and reports on their posts) in one transaction: all of it, or nothing.
 */
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import postgres from 'postgres';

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

async function main() {
  console.log(`Database: ${engine}`);
  if (!(await all('SELECT 1 AS ok FROM users LIMIT 1').then(() => true).catch(() => false))) throw new Error('users table not found.');
  const accounts = await all(`SELECT id,handle,name FROM users WHERE ${automated} ORDER BY id`);
  const ids = accounts.map(row => Number(row.id)).filter(id => Number.isSafeInteger(id) && id > 0);

  if (!['status', 'remove'].includes(command)) throw new Error('Usage: status | remove --confirm');
  console.log(`Simulated accounts: ${accounts.length}${accounts.map(row => `\n  @${row.handle} (${row.name})`).join('')}`);
  if (command === 'status') {
    if (!ids.length) return;
    const list = ids.join(','), theirs = `SELECT id FROM records WHERE owner IN (${list})`;
    const count = async (what, statement) => console.log(`  ${what}: ${Number((await all(`SELECT COUNT(*) AS count FROM ${statement}`))[0].count)}`);
    console.log('Would be deleted with them:');
    await count('their posts and Stories', `records WHERE owner IN (${list})`);
    await count('their comments', `comments WHERE owner IN (${list})`);
    await count('their circles', `social_circles WHERE owner IN (${list})`);
    await count("members' comments on their posts", `comments WHERE record_id IN (${theirs}) AND owner NOT IN (${list})`);
    await count("members' likes, saves and reposts of their posts", `actions WHERE record_id IN (${theirs}) AND user_id NOT IN (${list})`);
    await count("members' votes on their polls", `social_votes WHERE record_id IN (${theirs}) AND user_id NOT IN (${list})`);
    await count('messages between them and members', `direct_messages WHERE (sender IN (${list})) <> (recipient IN (${list}))`);
    await count('members in their circles', `social_circle_members WHERE circle_id IN (SELECT id FROM social_circles WHERE owner IN (${list})) AND user_id NOT IN (${list})`);
    return;
  }
  if (!args.includes('--confirm')) throw new Error(`Refusing to delete ${ids.length} accounts without --confirm.`);
  if (!ids.length) {
    console.log('Nothing to remove.');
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
    console.log(`Removed ${ids.length} simulated accounts and their content.`);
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
