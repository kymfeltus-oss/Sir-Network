import postgres from 'postgres';

/* Takes the staff role and admin flag from one account and signs it out. The account, its posts and its history stay.

     node scripts/remove-elevated-access.mjs --user 11 --handle local_test_admin            shows what would change
     node scripts/remove-elevated-access.mjs --user 11 --handle local_test_admin --apply    changes it

   DATABASE_URL names the database. PLATFORM_ADMIN_USER_ID and EXECUTIVE_SIR_WILLIAM_USER_ID must be set as on the
   site: those accounts are refused, and the first is recorded as the one who did it. */

const value = (name) => { const at = process.argv.indexOf(`--${name}`); return at < 0 ? '' : String(process.argv[at + 1] || ''); };
const id = (text) => (/^[1-9]\d*$/.test(String(text || '').trim()) ? Number(text) : 0);
const userId = id(value('user')), handle = value('handle').replace(/^@/, '').toLowerCase(), apply = process.argv.includes('--apply');
const platformAdmin = id(process.env.PLATFORM_ADMIN_USER_ID), sirWilliam = id(process.env.EXECUTIVE_SIR_WILLIAM_USER_ID);
const stop = (message) => { console.error(`BLOCKED: ${message} Nothing was changed.`); process.exit(2); };

if (!process.env.DATABASE_URL) stop('DATABASE_URL is not set.');
if (!userId || !handle) stop('name the account with --user and --handle.');
if (!platformAdmin || !sirWilliam) stop('set PLATFORM_ADMIN_USER_ID and EXECUTIVE_SIR_WILLIAM_USER_ID as on the site.');
if ([platformAdmin, sirWilliam].includes(userId)) stop('that account is the Platform Administrator or Sir William.');

const sql = postgres(process.env.DATABASE_URL, { max: 1, prepare: false });
try {
  await sql.begin(async (tx) => {
    const [account] = await tx`SELECT id,handle,role,admin FROM users WHERE id=${userId} FOR UPDATE`;
    if (!account || String(account.handle).toLowerCase() !== handle) throw new Error('no account has that id and handle.');
    if ((await tx`SELECT 1 FROM creator_societies WHERE owner=${userId}`).length) throw new Error('that account owns a Society. Hand it over first.');
    const [kept] = await tx`SELECT (SELECT COUNT(*)::int FROM audit WHERE actor=${userId}) AS audit, (SELECT COUNT(*)::int FROM records WHERE owner=${userId}) AS posts`;
    console.log(`Account ${userId} @${account.handle}: role=${account.role}, admin=${account.admin}. Kept: ${kept.audit} audit entries, ${kept.posts} posts.`);
    if (!apply) { console.log('DRY RUN: role would become member and admin false, and every device would be signed out. Add --apply to do it.'); return; }
    await tx`UPDATE users SET admin=FALSE,role='member' WHERE id=${userId}`;
    await tx`DELETE FROM sessions WHERE user_id=${userId}`;
    await tx`UPDATE identity_sessions SET is_revoked=TRUE WHERE user_id IN (SELECT id FROM identity_users WHERE legacy_user_id=${userId})`;
    await tx`INSERT INTO audit(actor,action,object_id,created) VALUES(${platformAdmin},'admin.access_removed',${userId},${Math.floor(Date.now() / 1000)})`;
    const [after] = await tx`SELECT role,admin FROM users WHERE id=${userId}`;
    console.log(`DONE: role=${after.role}, admin=${after.admin}. To undo: UPDATE users SET role='${account.role}', admin=${account.admin} WHERE id=${userId};`);
  });
} catch (error) {
  console.error(`BLOCKED: ${error instanceof Error ? error.message : error} Nothing was changed.`);
  process.exitCode = 1;
} finally { await sql.end({ timeout: 5 }); }
