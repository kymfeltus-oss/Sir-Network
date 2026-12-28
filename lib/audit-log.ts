import 'server-only';

import { dbAll, type DbRow } from '@/lib/db';
import { STREAM_PLATFORMS } from '@/lib/live/destination-platforms';

/* The audit table as an administrator reads it: who did what, to what. Admin and production actions are listed apart
   from what members do on their own accounts, which shares the table. */

/** What staff do. Every other action is a member's own. A new staff action must match one of these to be listed with them. */
const ADMIN_ACTIONS = "(a.action LIKE 'live_catalog.%' OR a.action LIKE 'discover_poll.%' OR a.action LIKE 'stream_destination.%' OR a.action LIKE 'moderation.%' OR a.action LIKE '%_moderation.%' OR a.action LIKE 'founder.%' OR a.action LIKE 'broadcast.%' OR a.action LIKE 'admin.%' OR a.action LIKE 'platform.%' OR a.action LIKE 'managed_%' OR a.action IN ('launch.edit','account.suspended','account.unsuspended'))";

type AuditRow = DbRow & { id: number; actor: number | null; action: string; object_id: number | null; created: number; actor_handle: string | null; actor_role: string | null };
export type AuditEntry = { id: number; actor: number | null; action: string; object_id: number | null; created: number; who: string; did: string };

type Kind = 'video' | 'record' | 'poll' | 'account' | 'channel' | 'destination' | 'comment' | 'live_chat' | 'message' | 'society_comment' | 'society_thread' | 'society_reply';

const account = (handle: unknown, role: unknown) => role === 'deleted' ? 'a deleted account' : `@${handle}`;
const quoted = (value: unknown) => {
  const clean = String(value || '').replace(/\s+/g, ' ').trim();
  return clean.length > 80 ? `“${clean.slice(0, 79)}…”` : `“${clean}”`;
};
const authored = (noun: string) => (row: DbRow) => `${noun} by ${account(row.handle, row.role)}`;
const written = (table: string, owner: string) => `SELECT c.id,u.handle,u.role FROM ${table} c JOIN users u ON u.id=c.${owner}`;

/** How each kind of thing is found and named. Private words, such as a direct message, are never shown. */
const KINDS: Record<Kind, { noun: string; select: string; name: (row: DbRow) => string }> = {
  video: { noun: 'video', select: 'SELECT c.id,c.title FROM live_catalog_videos c', name: row => `video ${quoted(row.title)}` },
  record: { noun: 'post', select: 'SELECT c.id,c.title,u.handle,u.role FROM records c JOIN users u ON u.id=c.owner', name: row => `${row.title ? `post ${quoted(row.title)}` : 'post'} by ${account(row.handle, row.role)}` },
  poll: { noun: 'poll', select: 'SELECT c.id,c.title,u.handle,u.role FROM records c JOIN users u ON u.id=c.owner', name: row => `poll ${quoted(row.title)} by ${account(row.handle, row.role)}` },
  account: { noun: 'account', select: 'SELECT c.id,c.handle,c.role FROM users c', name: row => account(row.handle, row.role) },
  channel: { noun: 'channel', select: 'SELECT c.id,c.name FROM channels c', name: row => `channel ${quoted(row.name)}` },
  destination: { noun: 'stream destination', select: 'SELECT c.id,c.platform FROM stream_destinations c', name: row => `stream destination ${STREAM_PLATFORMS.find(item => item.id === row.platform)?.label ?? row.platform}` },
  comment: { noun: 'comment', select: written('comments', 'owner'), name: authored('comment') },
  live_chat: { noun: 'live chat message', select: written('sir_live_chat_messages', 'user_id'), name: authored('live chat message') },
  message: { noun: 'direct message', select: written('direct_messages', 'sender'), name: authored('direct message') },
  society_comment: { noun: 'Society comment', select: written('society_post_comments', 'user_id'), name: authored('Society comment') },
  society_thread: { noun: 'Society discussion', select: written('society_threads', 'user_id'), name: authored('Society discussion') },
  society_reply: { noun: 'Society reply', select: written('society_thread_replies', 'user_id'), name: authored('Society reply') }
};

/** Words for an action, with * where the thing it was done to goes. The video form saves every setting at once, so
    feature, unfeature and hide can also be an ordinary edit: the words say only how the video was saved. */
const ACTIONS: Record<string, [string, Kind?]> = {
  'live_catalog.create': ['Added *', 'video'],
  'live_catalog.update': ['Edited *', 'video'],
  'live_catalog.feature': ['Saved * as featured', 'video'],
  'live_catalog.unfeature': ['Saved * as not featured', 'video'],
  'live_catalog.hide': ['Saved * as hidden', 'video'],
  'live_catalog.publish': ['Published *', 'video'],
  'live_catalog.archive': ['Archived *', 'video'],
  'live_catalog.restore': ['Restored *', 'video'],
  'live_catalog.delete': ['Deleted *', 'video'],
  'live_catalog.publish_recording': ['Published a saved live as *', 'video'],
  'live_catalog.video_upload': ['Uploaded a video file'],
  'live_catalog.thumbnail_upload': ['Uploaded a video thumbnail'],
  'discover_poll.create': ['Created *', 'poll'],
  'discover_poll.update': ['Edited *', 'poll'],
  'discover_poll.activate': ['Activated *', 'poll'],
  'discover_poll.deactivate': ['Deactivated *', 'poll'],
  'discover_poll.select': ['Showed * on Discover', 'poll'],
  'discover_poll.unselect': ['Took * off Discover', 'poll'],
  'stream_destination.created': ['Added *', 'destination'],
  'stream_destination.updated': ['Changed *', 'destination'],
  'stream_destination.key_replaced': ['Replaced the stream key of *', 'destination'],
  'stream_destination.deleted': ['Removed *', 'destination'],
  'stream_destination.livekit_verified': ['Tested the LiveKit connection: every check passed'],
  'broadcast.end_other_host': ['Ended the live hosted by *', 'account'],
  'moderation.hide': ['Removed a reported *', 'record'],
  'moderation.dismiss': ['Dismissed a report: *', 'record'],
  'account.suspended': ['Suspended *', 'account'],
  'account.unsuspended': ['Lifted the suspension of *', 'account'],
  'platform.unlocked': ['Opened the platform tools with a two-step code'],
  'platform.unlocked_with_recovery_code': ['Opened the platform tools with a recovery code'],
  'platform.two_step.code_sent': ['Asked for a code to register the platform authenticator'],
  'platform.two_step.saved': ['Set up the platform authenticator'],
  'platform.two_step.codes_replaced': ['Made new platform recovery codes'],
  'platform.two_step.reset': ['Reset the platform authenticator from the server'],
  'platform.export.society_members': ['Exported the Society member list'],
  'platform.export.analytics': ['Exported the business report'],
  'platform.wallet_release': ['Released the wallet hold on *', 'account'],
  'admin.access_removed': ['Removed the elevated access of *', 'account'],
  'founder.assign': ['Set the founder to *', 'channel'],
  'launch.edit': ['Edited the launch page'],
  'managed_profile.save': ['Saved a draft of Sir William’s executive profile'],
  'managed_profile.publish': ['Published Sir William’s executive profile'],
  'managed_profile.unpublish': ['Took down Sir William’s executive profile'],
  'managed_welcome.pin': ['Saved Sir William’s welcome post, pinned'],
  'managed_welcome.delete': ['Deleted Sir William’s welcome post'],
  'managed_welcome.delete.archived': ['Deleted Sir William’s welcome post, kept as evidence'],
  'managed_welcome.unpin': ['Saved Sir William’s welcome post, not pinned'],
  'account.deleted': ['Deleted their own account'],
  'channel.save': ['Saved their channel'],
  'channel.follow': ['Followed *', 'channel'],
  'channel.unfollow': ['Unfollowed *', 'channel'],
  'user.follow': ['Followed *', 'account'],
  'user.unfollow': ['Unfollowed *', 'account'],
  'owner.delete': ['Deleted their own *', 'record'],
  'owner.delete.archived': ['Deleted their own *, kept as evidence', 'record']
};

function wordsFor(action: string): [string, Kind?] {
  if (Object.hasOwn(ACTIONS, action)) return ACTIONS[action];
  const moderated = /^(\w+)_moderation\.(remove|dismiss)$/.exec(action);
  if (moderated && Object.hasOwn(KINDS, moderated[1])) return [moderated[2] === 'remove' ? 'Removed a reported *' : 'Dismissed a report: *', moderated[1] as Kind];
  const plain = action.replace(/[._]/g, ' ').trim() || 'unknown action';
  return [plain[0].toUpperCase() + plain.slice(1)];
}

async function entries(where: string) {
  const rows = await dbAll<AuditRow>(`SELECT a.id,a.actor,a.action,a.object_id,a.created,u.handle AS actor_handle,u.role AS actor_role FROM audit a LEFT JOIN users u ON u.id=a.actor WHERE ${where} ORDER BY a.id DESC LIMIT 100`);
  const wanted = new Map<Kind, Set<number>>();
  for (const row of rows) {
    const kind = wordsFor(String(row.action))[1];
    if (kind && row.object_id != null) wanted.set(kind, (wanted.get(kind) ?? new Set<number>()).add(Number(row.object_id)));
  }
  const names = new Map<string, string>();
  await Promise.all([...wanted].map(async ([kind, ids]) => {
    const found = await dbAll(`${KINDS[kind].select} WHERE c.id IN (${[...ids].map(() => '?').join(',')})`, [...ids]);
    for (const row of found) names.set(`${kind}-${row.id}`, KINDS[kind].name(row));
  }));
  return rows.map((row): AuditEntry => {
    const [words, kind] = wordsFor(String(row.action));
    // Something deleted since keeps its number, which is all that is left of it.
    const target = kind ? row.object_id == null ? `no ${KINDS[kind].noun}` : names.get(`${kind}-${row.object_id}`) ?? `${KINDS[kind].noun} #${row.object_id}` : '';
    return {
      id: Number(row.id), actor: row.actor == null ? null : Number(row.actor), action: String(row.action), object_id: row.object_id == null ? null : Number(row.object_id), created: Number(row.created),
      who: row.actor_handle ? account(row.actor_handle, row.actor_role).replace(/^a/, 'A') : 'Unknown account',
      did: words.replace('*', () => target)
    };
  });
}

/** The newest 100 of each. The Society tables must exist: countOpenReports() in lib/moderation.ts sees to that. */
export async function auditLog() {
  const [audit, memberActivity] = await Promise.all([entries(ADMIN_ACTIONS), entries(`NOT ${ADMIN_ACTIONS}`)]);
  return { audit, memberActivity };
}
