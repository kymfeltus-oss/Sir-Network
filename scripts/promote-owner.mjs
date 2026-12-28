import postgres from 'postgres';

/* Gives an account the owner role: production, content and moderation. It does not make anyone the Platform
   Administrator; only the PLATFORM_ADMIN_USER_ID server setting does. OWNER_EMAIL must name the account. */

const databaseUrl = process.env.DATABASE_URL || process.env.DATABASE_URL_DATABASE_URL || process.env.DATABASE_URL_POSTGRES_URL || process.env.POSTGRES_URL;
const ownerEmail = String(process.env.OWNER_EMAIL || '').trim().toLowerCase();

if (!databaseUrl) {
  console.error('BLOCKED: DATABASE_URL is not configured; no account promotion was attempted.');
  process.exitCode = 2;
} else if (!ownerEmail || !ownerEmail.includes('@')) {
  console.error('BLOCKED: set OWNER_EMAIL to the email address of the account to promote.');
  process.exitCode = 2;
} else {
  const sql = postgres(databaseUrl, { max: 1 });
  try {
    const rows = await sql`
      UPDATE users
         SET admin = TRUE,
             role = 'owner',
             onboarding_completed = TRUE,
             email_verified_at = COALESCE(email_verified_at, (EXTRACT(EPOCH FROM NOW()))::BIGINT)
       WHERE lower(email) = ${ownerEmail}
       RETURNING id, email, admin, role, onboarding_completed, email_verified_at
    `;
    if (rows.length === 0) {
      console.error(`BLOCKED: no account exists for ${ownerEmail}; register the account first.`);
      process.exitCode = 1;
    } else {
      const account = rows[0];
      console.log(`PASS: ${account.email} is now admin=${account.admin}, role=${account.role}, onboarding_completed=${account.onboarding_completed}, email_verified_at=${account.email_verified_at}.`);
    }
  } finally {
    await sql.end({ timeout: 5 });
  }
}
