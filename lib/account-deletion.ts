import 'server-only';

import crypto from 'node:crypto';
import { now, type UserRow } from '@/lib/auth';
import { databaseMode, dbAll, dbGet, dbRun, dbTransaction, ensureDatabaseSchema } from '@/lib/db';
import { ApiError } from '@/lib/http';
import { SUPPORT_EMAIL } from '@/lib/legal';
import { removeCohostLinesFor } from '@/lib/live/cohost';
import { removeTextContact } from '@/lib/live/slicktext';
import { closeOpenCoinCheckouts } from '@/lib/monetization/coins';
import { removeAbandonedAttachments } from '@/lib/contact';
import { removeExecutiveSettings } from '@/lib/executive/store';
import { removeLook } from '@/lib/profile-look-store';
import { deleteAllStoredMedia } from '@/lib/social-storage';
import { ensureSocietySchema } from '@/lib/society';
import { endSocietyBilling } from '@/lib/society-stripe';

/* Deleting an account. Everything personal is erased. Purchases, invoices and the coin ledger must be kept, and they
   point at the users row, so that row stays as an anonymous placeholder: no name, contact, picture, password or date
   of birth, and role DELETED_ROLE, which keeps it out of search and member counts. */

export const DELETED_ROLE = 'deleted';

/** Why this account cannot be deleted by its holder, or null. The Society and its members' billing belong to its owner. */
async function deletionBlock(user: UserRow) {
  const owns = String(user.role).toLowerCase() === 'owner'
    || await dbGet('SELECT 1 AS ok FROM creator_societies WHERE owner=? LIMIT 1', [user.id]);
  return owns ? `This account runs SIR. NETWORK or a Society with members, so it can't be deleted here. Email ${SUPPORT_EMAIL} to hand it over first.` : null;
}

/** What the person gives up, shown before they confirm. */
export async function deletionSummary(user: UserRow) {
  await ensureSocietySchema();
  const wallet = await dbGet<{ balance: number }>('SELECT balance FROM coin_wallets WHERE user_id=?', [user.id]);
  const earned = await dbGet<{ earned_coins: number }>('SELECT earned_coins FROM creator_balances WHERE user_id=?', [user.id]);
  const membership = await dbGet<{ status: string }>("SELECT status FROM society_memberships WHERE user_id=? AND stripe_subscription_id IS NOT NULL AND status NOT IN ('inactive','canceled')", [user.id]);
  return { handle: String(user.handle), blocked: await deletionBlock(user), coins: Number(wallet?.balance || 0), earnedCoins: Number(earned?.earned_coins || 0), membership: Boolean(membership) };
}

/** Some tables are created on first use, and on PostgreSQL naming a missing one would undo the whole deletion. */
async function existingTables() {
  const rows = await dbAll<{ name: string }>(databaseMode() === 'postgres'
    ? "SELECT tablename AS name FROM pg_tables WHERE schemaname='public'"
    : "SELECT name FROM sqlite_master WHERE type='table'");
  return new Set(rows.map(row => String(row.name)));
}

/** A circle belongs to everyone in it, so it passes to its longest-standing other member. An empty one is deleted. */
async function handOverCircles(userId: number) {
  for (const circle of await dbAll<{ id: number }>('SELECT id FROM social_circles WHERE owner=?', [userId])) {
    const heir = await dbGet<{ user_id: number }>('SELECT user_id FROM social_circle_members WHERE circle_id=? AND user_id<>? ORDER BY created,user_id LIMIT 1', [circle.id, userId]);
    if (!heir) { await dbRun('DELETE FROM social_circles WHERE id=?', [circle.id]); continue; }
    await dbRun('UPDATE social_circles SET owner=? WHERE id=?', [heir.user_id, circle.id]);
    await dbRun("UPDATE social_circle_members SET role='owner' WHERE circle_id=? AND user_id=?", [circle.id, heir.user_id]);
  }
}

const MINE = 'SELECT id FROM records WHERE owner=?';
const MY_MESSAGES = 'SELECT id FROM direct_messages WHERE sender=?';
const MY_CHAT = 'SELECT id FROM sir_live_chat_messages WHERE user_id=?';

/** [table, statement]. Every ? is the account's id. Children come before what they point at. */
const ERASE: [string, string][] = [
  // Sign-in and security
  ['sessions', 'DELETE FROM sessions WHERE user_id=?'],
  ['email_verification_tokens', 'DELETE FROM email_verification_tokens WHERE user_id=?'],
  ['user_two_factor', 'DELETE FROM user_two_factor WHERE user_id=?'],
  ['user_privacy_preferences', 'DELETE FROM user_privacy_preferences WHERE user_id=?'],
  ['user_consent_events', 'DELETE FROM user_consent_events WHERE user_id=?'],
  // Posts, with everyone's comments, likes and votes on them. A report keeps its reason but no longer names the post or the reporter.
  ['reports', `UPDATE reports SET record_id=NULL WHERE record_id IN (${MINE})`],
  ['reports', 'UPDATE reports SET reporter=NULL WHERE reporter=?'],
  ['content_reports', 'DELETE FROM content_reports WHERE owner=?'],
  ['content_reports', 'UPDATE content_reports SET reporter=NULL WHERE reporter=?'],
  ['contact_messages', 'DELETE FROM contact_messages WHERE user_id=?'],
  ['social_notices', 'DELETE FROM social_notices WHERE recipient=? OR actor=?'],
  ['social_highlight_items', `DELETE FROM social_highlight_items WHERE story_id IN (${MINE})`],
  ['social_highlights', 'DELETE FROM social_highlights WHERE owner=?'],
  ['social_schedule', `DELETE FROM social_schedule WHERE record_id IN (${MINE})`],
  ['social_story_views', `DELETE FROM social_story_views WHERE user_id=? OR story_id IN (${MINE})`],
  ['social_votes', `DELETE FROM social_votes WHERE user_id=? OR record_id IN (${MINE})`],
  ['social_details', `DELETE FROM social_details WHERE record_id IN (${MINE})`],
  ['comments', `DELETE FROM comments WHERE owner=? OR record_id IN (${MINE})`],
  ['actions', `DELETE FROM actions WHERE user_id=? OR record_id IN (${MINE})`],
  ['entitlements', `DELETE FROM entitlements WHERE user_id=? OR tier_id IN (${MINE})`],
  ['records', 'DELETE FROM records WHERE owner=?'],
  ['records', 'UPDATE records SET channel_id=NULL WHERE channel_id IN (SELECT id FROM channels WHERE owner=?)'],
  ['channel_follows', 'DELETE FROM channel_follows WHERE user_id=? OR channel_id IN (SELECT id FROM channels WHERE owner=?)'],
  ['channels', 'DELETE FROM channels WHERE owner=?'],
  ['brands', 'DELETE FROM brands WHERE owner=?'],
  ['social_media', 'DELETE FROM social_media WHERE owner=?'],
  // Messages this person sent. What others wrote to them stays in the other person's inbox.
  ['message_reports', `DELETE FROM message_reports WHERE message_id IN (${MY_MESSAGES})`],
  ['direct_messages', 'DELETE FROM direct_messages WHERE sender=?'],
  ['message_preferences', 'DELETE FROM message_preferences WHERE user_id=?'],
  // Connections
  ['follows', 'DELETE FROM follows WHERE follower_id=? OR following_id=?'],
  ['social_follow_requests', 'DELETE FROM social_follow_requests WHERE requester=? OR target=?'],
  ['blocks', 'DELETE FROM blocks WHERE user_id=? OR blocked_id=?'],
  ['social_circle_members', 'DELETE FROM social_circle_members WHERE user_id=?'],
  ['launch_rsvps', 'DELETE FROM launch_rsvps WHERE user_id=?'],
  // Live
  ['prompt_reactor_log', `UPDATE prompt_reactor_log SET question='' WHERE item_id IN (SELECT id FROM prompt_reactor_items WHERE message_id IN (${MY_CHAT}))`],
  ['prompt_reactor_items', `DELETE FROM prompt_reactor_items WHERE message_id IN (${MY_CHAT})`],
  ['sir_live_chat_messages', 'DELETE FROM sir_live_chat_messages WHERE user_id=?'],
  ['live_chat_messages', 'DELETE FROM live_chat_messages WHERE user_id=?'],
  ['live_chat_blocks', 'DELETE FROM live_chat_blocks WHERE user_id=?'],
  ['live_session_reactions', 'DELETE FROM live_session_reactions WHERE user_id=?'],
  ['live_session_participants', 'DELETE FROM live_session_participants WHERE user_id=?'],
  ['live_session_events', "UPDATE live_session_events SET actor_user_id=NULL,payload='{}' WHERE actor_user_id=?"],
  ['live_viewer_presence', 'DELETE FROM live_viewer_presence WHERE user_id=?'],
  ['live_signal_peers', 'DELETE FROM live_signal_peers WHERE user_id=?'],
  ['live_alert_signups', 'DELETE FROM live_alert_signups WHERE user_id=?'],
  // Society activity. Memberships, unlocks, checkouts and invoices are payment records: kept, without the private feed
  // address or the invoice page, which shows the payer's name and email.
  ['society_post_likes', 'DELETE FROM society_post_likes WHERE user_id=?'],
  ['society_post_saves', 'DELETE FROM society_post_saves WHERE user_id=?'],
  ['society_post_comments', 'DELETE FROM society_post_comments WHERE user_id=?'],
  ['society_poll_votes', 'DELETE FROM society_poll_votes WHERE user_id=?'],
  ['society_thread_replies', 'DELETE FROM society_thread_replies WHERE user_id=?'],
  ['society_threads', 'DELETE FROM society_threads WHERE user_id=?'],
  ['society_benefit_fulfillments', 'DELETE FROM society_benefit_fulfillments WHERE user_id=?'],
  ['society_media', 'DELETE FROM society_media WHERE owner=?'],
  ['society_invoices', 'UPDATE society_invoices SET hosted_invoice_url=NULL WHERE user_id=?'],
  ['coin_wallets', 'UPDATE coin_wallets SET frozen=TRUE WHERE user_id=?']
];

async function eraseAccount(user: UserRow) {
  const id = Number(user.id);
  const tables = await existingTables();
  await handOverCircles(id);
  await removeExecutiveSettings(id);
  await removeLook(id);
  for (const [table, statement] of ERASE) {
    if (!tables.has(table) || (statement.includes('prompt_reactor_items') && !tables.has('prompt_reactor_items'))) continue;
    await dbRun(statement, Array(statement.split('?').length - 1).fill(id));
  }
  await dbRun("UPDATE society_memberships SET tier='visitor',tier_rank=0,tier_id=NULL,status='inactive',cancel_at_period_end=0,scheduled_tier=NULL,scheduled_at=NULL,rss_token=?,updated=? WHERE user_id=?", [crypto.randomUUID(), now(), id]);
  // Codes and unfinished signups are filed under the address or number, not the account. The sign-in identity goes
  // last: its profile, devices and linked profiles are deleted with it.
  const identities = await dbAll<{ email: string | null; phone_number: string | null }>('SELECT email,phone_number FROM identity_users WHERE legacy_user_id=?', [id]);
  const contacts = [...new Set([user.email, user.phone_number, ...identities.flatMap(row => [row.email, row.phone_number])].filter(Boolean).map(value => String(value).toLowerCase()))];
  for (const contact of contacts) {
    await dbRun('DELETE FROM signup_drafts WHERE LOWER(contact_target)=?', [contact]);
    await dbRun('DELETE FROM verification_challenges WHERE LOWER(contact_target)=?', [contact]);
    if (tables.has('contact_messages')) await dbRun('DELETE FROM contact_messages WHERE LOWER(email)=?', [contact]);
    if (tables.has('live_alert_signups')) await dbRun('DELETE FROM live_alert_signups WHERE LOWER(contact)=?', [contact]);
  }
  await dbRun('DELETE FROM identity_users WHERE legacy_user_id=?', [id]);
  const placeholder = `deleted-${id}-${crypto.randomBytes(4).toString('hex')}`;
  await dbRun(
    `UPDATE users SET email=?,handle=?,name='Deleted account',password='',admin=FALSE,bio='',interests='',alerts=FALSE,website_url='',avatar_url='',
       interests_json='[]',onboarding_completed=FALSE,role=?,is_private=TRUE,birth_year=NULL,email_verified_at=NULL,phone_number=NULL,phone_verified_at=NULL,badge_label=NULL WHERE id=?`,
    [`${placeholder}@deleted.invalid`, placeholder, DELETED_ROLE, id]
  );
  await dbRun('INSERT INTO audit(actor,action,object_id,created) VALUES(?,?,?,?)', [id, 'account.deleted', id, now()]);
}

/** Copies held outside the database. Never fails the deletion: the account is already gone, and what stays is logged. */
async function bestEffort(what: string, work: () => Promise<unknown>) {
  try { await work(); } catch (error) { console.error(`[account-deletion] ${what} could not be cleaned up:`, error instanceof Error ? error.message : error); }
}

/** Ends billing first: if Stripe cannot confirm it, nothing is deleted, so nobody is charged for an account they no longer have. */
export async function deleteAccount(user: UserRow) {
  await ensureDatabaseSchema();
  await ensureSocietySchema();
  const blocked = await deletionBlock(user);
  if (blocked) throw new ApiError(blocked, 409);
  await endSocietyBilling(Number(user.id));
  await closeOpenCoinCheckouts(Number(user.id));

  const texting = (await existingTables()).has('live_alert_signups')
    ? await dbAll<Record<string, unknown>>("SELECT * FROM live_alert_signups WHERE channel='phone' AND (user_id=? OR contact=?)", [user.id, user.phone_number || ''])
    : [];
  await bestEffort('co-host lines', () => removeCohostLinesFor(Number(user.id)));
  await dbTransaction(() => eraseAccount(user));

  await bestEffort('uploaded files', () => deleteAllStoredMedia(Number(user.id)));
  await bestEffort('contact attachments', removeAbandonedAttachments);
  for (const row of texting) if (row.sms_contact_id) await bestEffort('text alerts contact', () => removeTextContact(String(row.sms_contact_id)));
  console.info('[account-deletion]', JSON.stringify({ userId: Number(user.id), at: Date.now() }));
}
