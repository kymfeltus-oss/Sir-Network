import postgres from 'postgres';

/* The last way back in for the Platform Administrator who has lost both the phone and every recovery code. It removes
   the authenticator and the codes and signs the account out everywhere; signing in again and opening /platform/security
   sets up new ones. It needs the production database, which only the platform's owner can reach. Without --apply it
   only shows the account. DATABASE_URL and PLATFORM_ADMIN_USER_ID must be set as on the site. */

const id = /^[1-9]\d*$/.test(String(process.env.PLATFORM_ADMIN_USER_ID || '').trim()) ? Number(process.env.PLATFORM_ADMIN_USER_ID) : 0;
if (!process.env.DATABASE_URL || !id) { console.error('BLOCKED: set DATABASE_URL and PLATFORM_ADMIN_USER_ID as on the site. Nothing was changed.'); process.exit(2); }

const sql = postgres(process.env.DATABASE_URL, { max: 1, prepare: false });
try {
  await sql.begin(async (tx) => {
    const [account] = await tx`SELECT handle FROM users WHERE id=${id} AND role<>'deleted' FOR UPDATE`;
    if (!account) throw new Error('that account does not exist.');
    if (!process.argv.includes('--apply')) { console.log(`DRY RUN: would reset two-step sign-in for account ${id} @${account.handle} and sign it out everywhere. Add --apply to do it.`); return; }
    // Two-step sign-in itself goes off too when it relied on what is being removed; the emailed code for a new device stays.
    await tx`UPDATE user_two_factor SET totp_secret='',recovery_codes='[]',enabled=FALSE,updated_at=${Date.now()} WHERE user_id=${id}`;
    await tx`DELETE FROM sessions WHERE user_id=${id}`;
    await tx`UPDATE identity_sessions SET is_revoked=TRUE WHERE user_id IN (SELECT id FROM identity_users WHERE legacy_user_id=${id})`;
    await tx`INSERT INTO audit(actor,action,object_id,created) VALUES(${id},'platform.two_step.reset',${id},${Math.floor(Date.now() / 1000)})`;
    console.log(`DONE: account ${id} @${account.handle} can set up a new authenticator at /platform/security.`);
  });
} catch (error) {
  console.error(`BLOCKED: ${error instanceof Error ? error.message : error} Nothing was changed.`);
  process.exitCode = 1;
} finally { await sql.end({ timeout: 5 }); }
