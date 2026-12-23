import 'server-only';

import crypto from 'node:crypto';
import { dbAll, dbGet, dbRun } from '@/lib/db';
import { ensureAlertsTable } from '@/lib/live/alerts';
import { getActiveLiveSession } from '@/lib/live/session';
import { addTextContact, slickTextConfigured, textLiveList } from '@/lib/live/slicktext';

/* Announces a broadcast to everyone who asked for live alerts: email through Resend, text through SlickText. */

/** A broadcast that ends inside this time (a quick test) alerts nobody. */
const SETTLE_MS = Number(process.env.LIVE_ALERTS_SETTLE_MS) || 60_000;
/** A broadcast restarted inside this time (a dropped connection, say) is the same show: no second alert. */
const COOLDOWN_SECONDS = 4 * 60 * 60;
/** The route may run for 300 seconds, the settle time included. */
const SEND_BUDGET_MS = 210_000;
const EMAILS_PER_REQUEST = 100;
/** network_settings row; anything but '0' means on. */
const ENABLED_KEY = 'live_alerts_enabled';

type EmailRow = { contact: string; token: string };
export type AlertSend = { status: string; started: number; emails: number; emailsFailed: number; texts: number; detail: string | null };

const seconds = () => Math.floor(Date.now() / 1000);
const setting = (name: string) => String(process.env[name] || '').trim();
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Real people are on the list, so only the production site sends: not a preview, nor a local copy using its database. */
function sendingAllowed() {
  return process.env.VERCEL_ENV === 'production' || process.env.LIVE_ALERTS_FORCE === '1';
}

const emailConfigured = () => Boolean(setting('RESEND_API_KEY') && setting('EMAIL_FROM'));

async function alertsEnabled() {
  return (await dbGet<{ value: string }>('SELECT value FROM network_settings WHERE key=?', [ENABLED_KEY]))?.value !== '0';
}

export async function setAlertsEnabled(enabled: boolean) {
  await dbRun('INSERT INTO network_settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', [ENABLED_KEY, enabled ? '1' : '0']);
}

export async function alertsOverview() {
  await ensureAlertsTable();
  const [enabled, counts, last] = await Promise.all([
    alertsEnabled(),
    dbAll<{ channel: string; count: number }>('SELECT channel,COUNT(*) AS count FROM live_alert_signups GROUP BY channel'),
    dbGet<{ status: string; started: number; emails: number; emails_failed: number; texts: number; detail: string | null }>('SELECT * FROM live_alert_sends ORDER BY started DESC LIMIT 1'),
  ]);
  const count = (channel: string) => Number(counts.find((row) => row.channel === channel)?.count || 0);
  const lastSend: AlertSend | null = last && { status: last.status, started: Number(last.started), emails: Number(last.emails), emailsFailed: Number(last.emails_failed), texts: Number(last.texts), detail: last.detail };
  return { enabled, emails: count('email'), phones: count('phone'), emailReady: emailConfigured(), textReady: slickTextConfigured(), last: lastSend };
}

/** Copies saved numbers to SlickText until `deadline`; one that fails stays uncopied and is tried again next time. */
export async function syncTextContacts(deadline: number) {
  if (!sendingAllowed() || !slickTextConfigured()) return;
  await ensureAlertsTable();
  const rows = await dbAll<{ contact: string }>("SELECT contact FROM live_alert_signups WHERE channel='phone' AND sms_contact_id IS NULL ORDER BY created");
  let failures = 0;
  for (const { contact } of rows) {
    if (Date.now() > deadline) return;
    try {
      await dbRun('UPDATE live_alert_signups SET sms_contact_id=? WHERE contact=?', [await addTextContact(contact), contact]);
    } catch (error) {
      console.error('[live alerts] A number could not be copied to SlickText:', error instanceof Error ? error.message : error);
      if ((failures += 1) >= 5) return; // The service or key is failing, not one number.
    }
  }
}

function publicOrigin(request: Request) {
  for (const candidate of [setting('BASE_PUBLIC_URL'), setting('NEXT_PUBLIC_SITE_URL')]) {
    try { return new URL(candidate).origin; } catch { /* Not set: the address the owner is using. */ }
  }
  const host = request.headers.get('host');
  return host ? `${new URL(request.url).protocol}//${host}` : new URL(request.url).origin;
}

const escapeHtml = (value: string) => value.replace(/[&<>'"]/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[character] || character));

function audienceNote(minTierRank: number) {
  if (minTierRank >= 3) return 'This broadcast is for Founding Socialite members.';
  if (minTierRank === 2) return 'This broadcast is for Premier and Founding Socialite members.';
  if (minTierRank === 1) return 'This broadcast is for paid SIR Society members.';
  return '';
}

function email(row: EmailRow, title: string, note: string, origin: string) {
  const watch = `${origin}/live/join`;
  const token = encodeURIComponent(row.token);
  const leave = `${origin}/live/alerts?token=${token}`;
  const address = setting('LIVE_ALERT_POSTAL_ADDRESS');
  const why = 'You asked SIR. NETWORK to tell you when we go live.';
  return {
    from: setting('EMAIL_FROM'),
    to: [row.contact],
    subject: 'SIR. NETWORK is live now',
    headers: { 'List-Unsubscribe': `<${origin}/api/live/alerts/unsubscribe?token=${token}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' },
    text: `We're live: ${title}\n\n${note ? `${note}\n\n` : ''}Watch now: ${watch}\n\n${why}\nUnsubscribe: ${leave}${address ? `\n${address}` : ''}`,
    html: `<div style="background:#09090b;padding:32px 16px;font-family:Arial,sans-serif;color:#f7f6f2"><div style="max-width:520px;margin:auto"><p style="margin:0;font-size:14px;font-weight:700;color:#d4af37">SIR. NETWORK</p><h1 style="margin:14px 0;font-size:36px;line-height:1.05">We’re live now.</h1><p style="font-size:17px;line-height:1.5">${escapeHtml(title)}</p>${note ? `<p style="font-size:15px;line-height:1.5;color:#d0d0d4">${note}</p>` : ''}<p style="margin:26px 0"><a href="${escapeHtml(watch)}" style="display:inline-block;padding:15px 28px;border-radius:999px;background:#c6f832;color:#000;font-weight:700;text-decoration:none">Watch now</a></p><p style="font-size:12px;line-height:1.6;color:#a9a9ae">${why} <a href="${escapeHtml(leave)}" style="color:#a9a9ae">Unsubscribe</a>${address ? `<br>${escapeHtml(address)}` : ''}</p></div></div>`,
  };
}

/** Sends one request of up to 100. One address the provider refuses would sink the rest, so a refused batch is halved. */
async function sendEmails(sessionId: string, rows: EmailRow[], build: (row: EmailRow) => unknown): Promise<number> {
  // The same people in the same broadcast get the same key, so a repeated request is not a repeated email.
  const key = `live-${crypto.createHash('sha256').update(`${sessionId}:${rows.map((row) => row.contact).join()}`).digest('hex')}`;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const response = await fetch('https://api.resend.com/emails/batch', {
      method: 'POST',
      headers: { Authorization: `Bearer ${setting('RESEND_API_KEY')}`, 'Content-Type': 'application/json', 'Idempotency-Key': key },
      body: JSON.stringify(rows.map(build)),
      signal: AbortSignal.timeout(20_000),
    }).catch(() => null);
    if (response?.ok) return rows.length;
    const reason = response ? await response.text().catch(() => '') : '';
    if (/quota_exceeded/.test(reason)) throw new Error('The email plan’s sending limit was reached.');
    if (response && [400, 422].includes(response.status)) {
      if (rows.length === 1) return 0;
      const half = Math.ceil(rows.length / 2);
      return await sendEmails(sessionId, rows.slice(0, half), build) + await sendEmails(sessionId, rows.slice(half), build);
    }
    if (response && response.status !== 429 && response.status < 500) throw new Error(`The email service answered HTTP ${response.status}.`);
    await pause(1_000 * (attempt + 1));
  }
  throw new Error('The email service did not answer.');
}

/** Claims the broadcast. False: already announced, or another announcement went out inside the cooldown. */
async function claim(sessionId: string) {
  const result = await dbRun(
    `INSERT INTO live_alert_sends(session_id,status,started)
     SELECT CAST(? AS TEXT),'sending',CAST(? AS BIGINT)
      WHERE NOT EXISTS(SELECT 1 FROM live_alert_sends WHERE started>? AND status<>'failed')
     ON CONFLICT(session_id) DO NOTHING`,
    [sessionId, seconds(), seconds() - COOLDOWN_SECONDS]) as { changes?: number | bigint; count?: number };
  return Number(result.changes ?? result.count ?? 0) === 1;
}

/** Runs after the go-live response. Never throws: a failed alert must not look like a failed broadcast. */
export async function announceBroadcast(request: Request) {
  try {
    if (!sendingAllowed()) return;
    const session = await getActiveLiveSession();
    if (!session) return;
    await pause(SETTLE_MS);
    if ((await getActiveLiveSession())?.id !== session.id || !await alertsEnabled()) return;
    await ensureAlertsTable();
    await announce(session.id, session.title, publicOrigin(request));
  } catch (error) {
    console.error('[live alerts] The broadcast was not announced:', error instanceof Error ? error.message : error);
  }
}

async function announce(sessionId: string, title: string, origin: string) {
  const deadline = Date.now() + SEND_BUDGET_MS;
  const rows = emailConfigured() ? await dbAll<{ contact: string; token: string | null }>("SELECT contact,token FROM live_alert_signups WHERE channel='email' ORDER BY contact") : [];
  const phones = slickTextConfigured() ? Number((await dbGet<{ count: number }>("SELECT COUNT(*) AS count FROM live_alert_signups WHERE channel='phone'"))?.count || 0) : 0;
  if (!rows.length && !phones) return;
  if (!await claim(sessionId)) return;

  const rank = Number((await dbGet<{ min_tier_rank: number }>('SELECT min_tier_rank FROM society_live_gate WHERE id=?', ['current']).catch(() => null))?.min_tier_rank || 0);
  const note = audienceNote(rank);
  const problems: string[] = [];
  let emails = 0;
  let texts = 0;

  const byEmail = async () => {
    const people: EmailRow[] = [];
    for (const row of rows) {
      const token = row.token || crypto.randomBytes(24).toString('base64url');
      if (!row.token) await dbRun('UPDATE live_alert_signups SET token=? WHERE contact=?', [token, row.contact]);
      people.push({ contact: row.contact, token });
    }
    for (let start = 0; start < people.length; start += EMAILS_PER_REQUEST) {
      if (Date.now() > deadline) throw new Error('Time ran out before every email was sent.');
      emails += await sendEmails(sessionId, people.slice(start, start + EMAILS_PER_REQUEST), (row) => email(row, title, note, origin));
    }
  };
  const byText = async () => {
    if (!phones) return;
    // Leaves time for the campaign request itself.
    await syncTextContacts(deadline - 30_000);
    const ready = Number((await dbGet<{ count: number }>("SELECT COUNT(*) AS count FROM live_alert_signups WHERE channel='phone' AND sms_contact_id IS NOT NULL"))?.count || 0);
    if (!ready) throw new Error('No number could be copied to SlickText.');
    // Plain characters and at most 160 of them, so each alert is one text message.
    const body = `SIR. NETWORK is live now.${rank > 0 ? ' Members only.' : ''} Watch: ${origin}/live/join Reply STOP to opt out.`;
    await textLiveList(`Live alert ${new Date().toISOString().slice(0, 16)}`, body);
    texts = ready;
    if (ready < phones) problems.push(`Not copied to SlickText: ${phones - ready}.`);
  };

  for (const result of await Promise.allSettled([byEmail(), byText()])) {
    if (result.status === 'rejected') problems.push(result.reason instanceof Error ? result.reason.message : 'Sending failed.');
  }
  const failed = rows.length - emails;
  if (failed && !problems.length) problems.push(`${failed} ${failed === 1 ? 'address was' : 'addresses were'} refused.`);
  // "failed" (nothing went out) leaves the next broadcast free to announce itself.
  const status = emails || texts ? problems.length ? 'partial' : 'sent' : 'failed';
  await dbRun('UPDATE live_alert_sends SET status=?,finished=?,emails=?,emails_failed=?,texts=?,detail=? WHERE session_id=?', [status, seconds(), emails, failed, texts, problems.join(' ') || null, sessionId]);
}
