import 'server-only';

import crypto from 'node:crypto';
import type { UserRow } from '@/lib/auth';
import { databaseMode, dbGet, dbRun, ensureDatabaseSchema } from '@/lib/db';
import { ApiError } from '@/lib/http';
import { normalizeSignupContact, type SignupContactType } from '@/lib/signup';

/* "Notify Me When Live" signups: one row per email address or phone number (E.164), tied to the account when it was
   saved signed in. No foreign key: the app may not own the accounts table. lib/live/alert-sender.ts sends to them. */
const SIGNUPS = "CREATE TABLE IF NOT EXISTS live_alert_signups(contact TEXT PRIMARY KEY,channel TEXT NOT NULL CHECK(channel IN ('email','phone')),user_id BIGINT,created BIGINT NOT NULL)";

/** Added after the first signups: the unsubscribe link's token, and the phone's contact id at SlickText once copied. */
const ADDED_COLUMNS = ['token', 'sms_contact_id'];
/** One row per broadcast that alerted anyone, so a broadcast is announced once. */
const SENDS = 'CREATE TABLE IF NOT EXISTS live_alert_sends(session_id TEXT PRIMARY KEY,status TEXT NOT NULL,started BIGINT NOT NULL,finished BIGINT,emails INTEGER NOT NULL DEFAULT 0,emails_failed INTEGER NOT NULL DEFAULT 0,texts INTEGER NOT NULL DEFAULT 0,detail TEXT)';

/** Accounts opened with a phone number carry a placeholder address here (lib/signup.ts); nothing can be sent to it. */
const PLACEHOLDER_EMAIL = '@phone.sir.network';

type Contact = { channel: SignupContactType; contact: string };

let ready: Promise<void> | null = null;

async function postgresReady() {
  const row = await dbGet<{ ready: boolean }>(
    `SELECT to_regclass('live_alert_sends') IS NOT NULL AND (SELECT COUNT(*) FROM pg_attribute
       WHERE attrelid=to_regclass('live_alert_signups') AND attname IN (?,?) AND NOT attisdropped)=2 AS ready`, ADDED_COLUMNS);
  return Boolean(row?.ready);
}

/** Creates the tables on first use: ensureDatabaseSchema skips a PostgreSQL database that already exists. */
export function ensureAlertsTable() {
  ready ??= (async () => {
    await ensureDatabaseSchema();
    const postgres = databaseMode() === 'postgres';
    if (postgres && await postgresReady()) return;
    try {
      await dbRun(SIGNUPS);
      await dbRun(SENDS);
      for (const column of ADDED_COLUMNS) {
        if (postgres) await dbRun(`ALTER TABLE live_alert_signups ADD COLUMN IF NOT EXISTS ${column} TEXT`);
        else await dbRun(`ALTER TABLE live_alert_signups ADD COLUMN ${column} TEXT`).catch(() => undefined); // Already there.
      }
    } catch (error) {
      // Two server instances can create the tables at once; the loser finds them there.
      if (!postgres || !await postgresReady()) throw error;
    }
  })().catch((error) => { ready = null; throw error; });
  return ready;
}

function normalizePhone(value: string) {
  const digits = value.replace(/[().\s-]/g, '');
  // Ten digits without a country code is a US or Canadian number.
  const phone = normalizeSignupContact('phone', /^[2-9]\d{9}$/.test(digits) ? `+1${digits}` : value);
  if (!canText(phone)) throw new ApiError('Enter a US or Canadian mobile number.', 400);
  return phone;
}

/** SlickText reaches US and Canadian numbers only. */
function canText(phone: string) {
  return /^\+1[2-9]\d{9}$/.test(phone);
}

function accountContacts(user: UserRow): Contact[] {
  const email = String(user.email || '').trim().toLowerCase();
  const phone = String(user.phone_number || '').trim();
  return [
    ...(email && !email.endsWith(PLACEHOLDER_EMAIL) ? [{ channel: 'email' as const, contact: email }] : []),
    ...(canText(phone) ? [{ channel: 'phone' as const, contact: phone }] : []),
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
  if (!contacts.length) throw new ApiError('Add an email address or a US or Canadian mobile number to your account first.', 400);
  await ensureAlertsTable();
  const created = Math.floor(Date.now() / 1000);
  await dbRun(
    `INSERT INTO live_alert_signups(contact,channel,user_id,created,token) VALUES ${contacts.map(() => '(?,?,?,?,?)').join(',')}
     ON CONFLICT(contact) DO UPDATE SET user_id=COALESCE(excluded.user_id,live_alert_signups.user_id)`,
    contacts.flatMap(({ channel, contact }) => [contact, channel, user?.id ?? null, created, crypto.randomBytes(24).toString('base64url')]));
}

/** The link in every alert email. The row is deleted, so nothing about the address is kept. */
export async function removeLiveAlert(token: unknown) {
  if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{32}$/.test(token)) throw new ApiError('That unsubscribe link is incomplete.', 400);
  await ensureAlertsTable();
  await dbRun('DELETE FROM live_alert_signups WHERE token=?', [token]);
}
