import postgres from 'postgres';

// One-time coin grant to an existing account. Credits the wallet and writes an "adjustment" entry to the
// append-only coin ledger in one transaction. GRANT_KEY makes it safe to run twice: a key that was already
// used credits nothing. GRANT_DRY_RUN=1 runs everything and then rolls it back.
//   GRANT_EMAIL=you@example.com GRANT_COINS=20000 GRANT_KEY=owner-grant-2026-12-20 node scripts/grant-coins.mjs

const databaseUrl = process.env.DATABASE_URL || process.env.DATABASE_URL_DATABASE_URL || process.env.DATABASE_URL_POSTGRES_URL || process.env.POSTGRES_URL;
const email = String(process.env.GRANT_EMAIL || '').trim().toLowerCase();
const coins = Number(process.env.GRANT_COINS);
const key = String(process.env.GRANT_KEY || '').trim();
const memo = String(process.env.GRANT_MEMO || 'Coin grant').trim().slice(0, 120);
const dryRun = ['1', 'true', 'yes'].includes(String(process.env.GRANT_DRY_RUN || '').trim().toLowerCase());
const ROLLBACK = Symbol('rollback');

if (!databaseUrl) {
  console.error('BLOCKED: DATABASE_URL is not configured; no coins were granted.');
  process.exitCode = 2;
} else if (!email.includes('@')) {
  console.error('BLOCKED: GRANT_EMAIL must be a valid email address.');
  process.exitCode = 2;
} else if (!Number.isSafeInteger(coins) || coins <= 0 || coins > 1_000_000) {
  console.error('BLOCKED: GRANT_COINS must be a whole number from 1 to 1,000,000.');
  process.exitCode = 2;
} else if (!/^[A-Za-z0-9:_-]{6,80}$/.test(key)) {
  console.error('BLOCKED: GRANT_KEY must be 6-80 letters, digits, colons, dashes or underscores.');
  process.exitCode = 2;
} else {
  const sql = postgres(databaseUrl, { max: 1 });
  const ledgerKey = `grant:${key}`;
  try {
    await sql.begin(async (tx) => {
      const [user] = await tx`SELECT id, email FROM users WHERE lower(email) = ${email}`;
      if (!user) {
        console.error(`BLOCKED: no account exists for ${email}; no coins were granted.`);
        process.exitCode = 1;
        return;
      }
      const [already] = await tx`SELECT balance_after FROM coin_ledger WHERE idempotency_key = ${ledgerKey}`;
      if (already) {
        console.log(`SKIP: grant ${key} was already applied (balance after it: ${already.balance_after}); nothing changed.`);
        return;
      }
      const at = Math.floor(Date.now() / 1000);
      await tx`INSERT INTO coin_wallets(user_id, balance, frozen, lifetime_purchased, lifetime_spent, updated) VALUES(${user.id}, 0, FALSE, 0, 0, ${at}) ON CONFLICT(user_id) DO NOTHING`;
      const [wallet] = await tx`UPDATE coin_wallets SET balance = balance + ${coins}, updated = ${at} WHERE user_id = ${user.id} RETURNING balance`;
      await tx`INSERT INTO coin_ledger(user_id, account, delta, balance_after, kind, idempotency_key, memo, created) VALUES(${user.id}, 'wallet', ${coins}, ${wallet.balance}, 'adjustment', ${ledgerKey}, ${memo}, ${at})`;
      console.log(`${dryRun ? 'DRY RUN (rolled back): would credit' : 'PASS: credited'} ${coins} coins to ${user.email}; wallet balance ${dryRun ? 'would be' : 'is now'} ${wallet.balance}.`);
      if (dryRun) throw ROLLBACK;
    });
  } catch (error) {
    if (error !== ROLLBACK) throw error;
  } finally {
    await sql.end({ timeout: 5 });
  }
}
