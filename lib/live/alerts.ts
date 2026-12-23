import 'server-only';

import type { UserRow } from '@/lib/auth';
import { databaseMode, dbGet, dbRun, ensureDatabaseSchema } from '@/lib/db';
import { ApiError } from '@/lib/http';
import { normalizeSignupContact, type SignupContactType } from '@/lib/signup';

/* "Notify Me When Live" signups: one row per email address or phone number (E.164), tied to the account when it was
   saved signed in. Same statement as db/schema.live.postgres.sql. No foreign key: the app may not own the accounts table. */
const SCHEMA = "CREATE TABLE IF NOT EXISTS live_alert_signups(contact TEXT PRIMARY KEY,channel TEXT NOT NULL CHECK(channel IN ('email','phone')),user_id BIGINT,created BIGINT NOT NULL)";

/** Accounts opened with a phone number carry a placeholder address here (lib/signup.ts); nothing can be sent to it. */
const PLACEHOLDER_EMAIL = '@phone.sir.network';

type Contact = { channel: SignupContactType; contact: string };

let ready: Promise<void> | null = null;

async function tablePresent() {
  const row = await dbGet<{ present: boolean }>("SELECT to_regclass('live_alert_signups') IS NOT NULL AS present");
  return Boolean(row?.present);
}

/** Creates the table on first use: ensureDatabaseSchema skips a PostgreSQL database that already exists. */
function ensureAlertsTable() {
  ready ??= (async () => {
    await ensureDatabaseSchema();
    const postgres = databaseMode() === 'postgres';
    if (postgres && await tablePresent()) return;
    try {
      await dbRun(SCHEMA);
    } catch (error) {
      // Two server instances can create the table at once; the loser finds it there.
      if (!postgres || !await tablePresent()) throw error;
    }
  })().catch((error) => { ready = null; throw error; });
  return ready;
}

function normalizePhone(value: string) {
  const digits = value.replace(/[().\s-]/g, '');
  // Ten digits without a country code is a US or Canadian number.
  return normalizeSignupContact('phone', /^[2-9]\d{9}$/.test(digits) ? `+1${digits}` : value);
}

function accountContacts(user: UserRow): Contact[] {
  const email = String(user.email || '').trim().toLowerCase();
  const phone = String(user.phone_number || '').trim();
  return [
    ...(email && !email.endsWith(PLACEHOLDER_EMAIL) ? [{ channel: 'email' as const, contact: email }] : []),
    ...(phone ? [{ channel: 'phone' as const, contact: phone }] : []),
  ];
}

function visitorContacts(input: { email?: unknown; phone?: unknown }): Contact[] {
  const email = typeof input.email === 'string' ? input.email.trim() : '';
  const phone = typeof input.phone === 'string' ? input.phone.trim() : '';
  if (!email && !phone) throw new ApiError('Enter your email address or mobile number.', 400);
  return [
    ...(email ? [{ channel: 'email' as const, contact: normalizeSignupContact('email', email) }] : []),
    ...(phone ? [{ channel: 'phone' as const, contact: normalizePhone(phone) }] : []),
  ];
}

export async function hasLiveAlert(user: UserRow) {
  await ensureAlertsTable();
  return Boolean(await dbGet('SELECT 1 AS ok FROM live_alert_signups WHERE user_id=? LIMIT 1', [user.id]));
}

/** Signed in: the account's own email and phone, never ones from the request. Saving twice keeps the one row each. */
export async function saveLiveAlert(user: UserRow | null, input: { email?: unknown; phone?: unknown }) {
  const contacts = user ? accountContacts(user) : visitorContacts(input);
  if (!contacts.length) throw new ApiError('Add an email address or mobile number to your account first.', 400);
  await ensureAlertsTable();
  const created = Math.floor(Date.now() / 1000);
  await dbRun(
    `INSERT INTO live_alert_signups(contact,channel,user_id,created) VALUES ${contacts.map(() => '(?,?,?,?)').join(',')}
     ON CONFLICT(contact) DO UPDATE SET user_id=COALESCE(excluded.user_id,live_alert_signups.user_id)`,
    contacts.flatMap(({ channel, contact }) => [contact, channel, user?.id ?? null, created]));
}
