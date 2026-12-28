import { now, type UserRow } from '@/lib/auth';
import { dbAll, dbGet, dbInsert, dbRun, dbTransaction, type DbRow } from '@/lib/db';
import { ApiError } from '@/lib/http';
import { findRecord, parseExtra } from '@/lib/sir';
import { hiddenAccount } from '@/lib/suspension';
import { pollPayload, socialItemWithPoll, withOwnerProfiles } from '@/lib/social';

/**
 * Discover polls: ordinary social poll posts (records + social_details, votes in social_votes, comments in comments)
 * whose `extra.discover` holds the extra copy Discover shows around the poll. One of them can be selected for
 * Discover; the choice is the `discover_poll` row in network_settings.
 *
 * - The poll's question is the record title and its supporting copy the record body, as for every other poll.
 * - Votes are one row per member per poll (social_votes' primary key). On a Discover poll the first vote stands:
 *   see voteOnPoll() in lib/social.ts.
 * - Deactivating a poll moves its record to draft, so it leaves Discover, the feed and voting, and keeps its votes.
 * - Its author is an existing account the admin names by email or @handle; the post is that member's own post, on
 *   their profile. The email is only ever used here, on the server, to find the account.
 */

export const DISCOVER_POLL_SETTING = 'discover_poll';
/** The founding personality's existing account, linked from Discover's welcome section. Found by handle on the server. */
const FOUNDER_HANDLE = 'sirwilliamgmccrayiii';

export type DiscoverPollCopy = { headline: string; prompt_title: string; prompt_body: string };

const LIMITS = { headline: 80, question: 160, body: 500, prompt_title: 80, prompt_body: 300, option: 120 };

function cleanText(value: unknown) {
  return typeof value === 'string' ? value.trim() : '';
}

export function discoverPollCopy(extra: unknown): DiscoverPollCopy | null {
  const parsed = parseExtra(extra);
  const value = parsed.discover;
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  return { headline: cleanText(value.headline), prompt_title: cleanText(value.prompt_title), prompt_body: cleanText(value.prompt_body) };
}

export type PollAuthor = { id: number; handle: string; name: string; avatar: string };

function authorOutput(row: DbRow | null): PollAuthor | null {
  return row ? { id: Number(row.id), handle: String(row.handle || ''), name: String(row.name || ''), avatar: String(row.avatar_url || '') } : null;
}

/** An existing account named by email or @handle (admin only). Never creates one. */
export async function findPollAuthor(value: unknown) {
  const raw = typeof value === 'string' ? value.trim() : '';
  if (!raw || raw.length > 254) return null;
  const byEmail = raw.includes('@') && !raw.startsWith('@');
  return authorOutput(await dbGet(`SELECT id,handle,name,avatar_url FROM users WHERE ${byEmail ? 'LOWER(email)=LOWER(?)' : 'LOWER(handle)=LOWER(?)'}`, [byEmail ? raw : raw.replace(/^@/, '')]));
}

async function requiredPollAuthor(value: unknown) {
  if (typeof value !== 'string' || !value.trim()) throw new ApiError('Choose the author: an existing account’s email or @handle.', 400);
  const author = await findPollAuthor(value);
  if (!author) throw new ApiError('No existing account matches that email or @handle.', 400);
  return author;
}

/** The founder's public profile for Discover's welcome section, or null if the account is not there. */
export async function discoverFounder() {
  return authorOutput(await dbGet('SELECT id,handle,name,avatar_url FROM users WHERE LOWER(handle)=LOWER(?)', [FOUNDER_HANDLE]));
}

export async function selectedDiscoverPollId() {
  const row = await dbGet<{ value: string }>('SELECT value FROM network_settings WHERE key=?', [DISCOVER_POLL_SETTING]);
  const id = Number(row?.value || 0);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

/** The poll Discover shows to this viewer, with their vote and the live totals; null when none is selected and active. */
export async function discoverPollForViewer(user: UserRow | null) {
  const id = await selectedDiscoverPollId();
  if (!id) return null;
  const record = await findRecord(id, user);
  // findRecord() also returns drafts to their owner; Discover shows only an active (published) poll.
  if (!record || record.kind !== 'post' || record.state !== 'published' || record.extra?.format !== 'poll') return null;
  const copy = discoverPollCopy(record.extra);
  if (!copy) return null;
  const [item] = await withOwnerProfiles([await socialItemWithPoll(user, record)]);
  return { ...item, discover: copy };
}

type PollRow = DbRow & { id: number; title: string; body: string; extra: unknown; state: string; created: number; updated: number; owner_id: number; owner_handle: string; owner_name: string; owner_avatar: string; comments: number };

async function adminPollOutput(row: PollRow, selected: number | null) {
  const extra = parseExtra(row.extra);
  const options = Array.isArray(extra.options) ? extra.options.map(String) : [];
  const { votes } = await pollPayload(null, Number(row.id), options);
  const copy = discoverPollCopy(extra) || { headline: '', prompt_title: '', prompt_body: '' };
  return {
    id: Number(row.id),
    active: row.state === 'published',
    selected: Number(row.id) === selected,
    question: String(row.title || ''),
    body: String(row.body || ''),
    ...copy,
    options,
    votes,
    total: votes.reduce((sum, count) => sum + count, 0),
    comments: Number(row.comments || 0),
    author: { id: Number(row.owner_id), handle: String(row.owner_handle || ''), name: String(row.owner_name || ''), avatar: String(row.owner_avatar || '') },
    created: Number(row.created || 0),
    updated: Number(row.updated || 0)
  };
}

const POLL_SELECT = `SELECT r.id,r.title,r.body,r.extra,r.state,r.created,r.updated,u.id AS owner_id,u.handle AS owner_handle,u.name AS owner_name,u.avatar_url AS owner_avatar,(SELECT COUNT(*) FROM comments c WHERE c.record_id=r.id AND NOT c.hidden AND NOT ${hiddenAccount('c.owner')}) AS comments FROM records r JOIN social_details d ON d.record_id=r.id JOIN users u ON u.id=r.owner WHERE r.kind='post' AND d.format='poll'`;

/** Every Discover poll, active or not, newest first, with vote totals. Admin only. */
export async function listDiscoverPolls() {
  const [rows, selected] = await Promise.all([
    dbAll<PollRow>(`${POLL_SELECT} AND r.state IN ('published','draft') ORDER BY r.id DESC LIMIT 200`),
    selectedDiscoverPollId()
  ]);
  const polls = rows.filter(row => discoverPollCopy(row.extra));
  return { selected, items: await Promise.all(polls.map(row => adminPollOutput(row, selected))) };
}

async function discoverPollRow(id: number) {
  if (!Number.isSafeInteger(id) || id < 1) throw new ApiError('Poll unavailable.', 404);
  const row = await dbGet<PollRow>(`${POLL_SELECT} AND r.id=? AND r.state IN ('published','draft')`, [id]);
  if (!row || !discoverPollCopy(row.extra)) throw new ApiError('Poll unavailable.', 404);
  return row;
}

function boundedField(value: unknown, field: string, max: number, required: boolean) {
  if (value != null && typeof value !== 'string') throw new ApiError(`${field} must be text.`, 400);
  const clean = cleanText(value);
  if (required && !clean) throw new ApiError(`${field} is required.`, 400);
  if (clean.length > max) throw new ApiError(`${field} must be ${max} characters or fewer.`, 400);
  return clean;
}

type OptionInput = { text: string; from: number | null };

/** 2–4 unique options. Each may name the position it had before (`from`), so its votes move with it. */
function optionInputs(value: unknown, previousCount: number): OptionInput[] {
  if (!Array.isArray(value)) throw new ApiError('Options must be a list.', 400);
  const options = value.map((entry, index) => {
    const raw = typeof entry === 'string' ? { text: entry, from: null } : entry && typeof entry === 'object' ? entry as Record<string, unknown> : null;
    if (!raw) throw new ApiError('Each option needs text.', 400);
    const text = boundedField(raw.text, `Option ${index + 1}`, LIMITS.option, true);
    const from = raw.from == null || raw.from === '' ? null : Number(raw.from);
    if (from !== null && (!Number.isInteger(from) || from < 0 || from >= previousCount)) throw new ApiError('An option refers to a position that does not exist.', 400);
    return { text, from };
  });
  if (options.length < 2 || options.length > 4) throw new ApiError('Polls need two to four options.', 400);
  if (new Set(options.map(option => option.text.toLowerCase())).size !== options.length) throw new ApiError('Each option must be different.', 400);
  const sources = options.map(option => option.from).filter((from): from is number => from !== null);
  if (new Set(sources).size !== sources.length) throw new ApiError('Two options cannot both keep the same votes.', 400);
  return options;
}

function contentFields(input: Record<string, unknown>) {
  return {
    headline: boundedField(input.headline, 'Headline', LIMITS.headline, true),
    question: boundedField(input.question, 'Question', LIMITS.question, true),
    body: boundedField(input.body, 'Supporting copy', LIMITS.body, false),
    prompt_title: boundedField(input.prompt_title, 'Comment prompt', LIMITS.prompt_title, false),
    prompt_body: boundedField(input.prompt_body, 'Comment prompt text', LIMITS.prompt_body, false)
  };
}

async function setDiscoverSelection(id: number, selected: boolean) {
  if (selected) {
    await dbRun('INSERT INTO network_settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', [DISCOVER_POLL_SETTING, String(id)]);
  } else {
    await dbRun('DELETE FROM network_settings WHERE key=? AND value=?', [DISCOVER_POLL_SETTING, String(id)]);
  }
}

/** A new Discover poll, posted as `author`. It starts inactive unless `active` is true, so it can be previewed first. */
export async function createDiscoverPoll(input: Record<string, unknown>) {
  const fields = contentFields(input);
  const options = optionInputs(input.options, 0).map(option => option.text);
  const active = input.active === true;
  const owner = (await requiredPollAuthor(input.author)).id;
  const created = now();
  const extra = { format: 'poll', media: '', media_ids: [], source: '', options, discover: { headline: fields.headline, prompt_title: fields.prompt_title, prompt_body: fields.prompt_body } };
  const id = await dbTransaction(async () => {
    const recordId = await dbInsert('INSERT INTO records(kind,owner,title,body,extra,visibility,state,created,updated) VALUES(?,?,?,?,?,?,?,?,?)', ['post', owner, fields.question, fields.body, JSON.stringify(extra), 'public', active ? 'published' : 'draft', created, created]);
    await dbRun('INSERT INTO social_details(record_id,format,media,source,options,expires,circle_id) VALUES(?,?,?,?,?,?,?)', [recordId, 'poll', '', '', JSON.stringify(options), 0, null]);
    if (input.selected === true) await setDiscoverSelection(recordId, true);
    return recordId;
  });
  return adminPollOutput(await discoverPollRow(id), await selectedDiscoverPollId());
}

/**
 * Edit a Discover poll: its copy and options (votes follow each option's `from`; votes for a removed option are
 * deleted), `author`, `active` (published or draft) and `selected` (shown on Discover). Fields left out are unchanged.
 */
export async function updateDiscoverPoll(id: number, input: Record<string, unknown>) {
  const row = await discoverPollRow(id);
  const extra = parseExtra(row.extra);
  const previous = Array.isArray(extra.options) ? extra.options.map(String) : [];
  const hasContent = ['headline', 'question', 'body', 'prompt_title', 'prompt_body'].some(key => key in input);
  const fields = hasContent ? contentFields({
    headline: extra.discover?.headline, question: row.title, body: row.body, prompt_title: extra.discover?.prompt_title, prompt_body: extra.discover?.prompt_body,
    ...input
  }) : null;
  const options = 'options' in input ? optionInputs(input.options, previous.length) : null;
  if ('active' in input && typeof input.active !== 'boolean') throw new ApiError('active must be true or false.', 400);
  if ('selected' in input && typeof input.selected !== 'boolean') throw new ApiError('selected must be true or false.', 400);
  const author = 'author' in input ? await requiredPollAuthor(input.author) : null;

  await dbTransaction(async () => {
    const nextExtra = { ...extra };
    if (fields) nextExtra.discover = { headline: fields.headline, prompt_title: fields.prompt_title, prompt_body: fields.prompt_body };
    if (options) {
      nextExtra.options = options.map(option => option.text);
      const kept = options.map((option, index) => [option.from, index] as const).filter((pair): pair is readonly [number, number] => pair[0] !== null);
      // Votes are stored by option position. Drop votes for removed options, park the rest out of range, then
      // move each to its new position, so a swap cannot overwrite itself.
      const keptSources = kept.map(([from]) => from);
      await dbRun(`DELETE FROM social_votes WHERE record_id=?${keptSources.length ? ` AND choice NOT IN (${keptSources.map(() => '?').join(',')})` : ''}`, [id, ...keptSources]);
      await dbRun('UPDATE social_votes SET choice=choice+1000 WHERE record_id=?', [id]);
      for (const [from, to] of kept) await dbRun('UPDATE social_votes SET choice=? WHERE record_id=? AND choice=?', [to, id, from + 1000]);
      await dbRun('UPDATE social_details SET options=? WHERE record_id=?', [JSON.stringify(nextExtra.options), id]);
    }
    const state = 'active' in input ? (input.active ? 'published' : 'draft') : row.state;
    await dbRun('UPDATE records SET title=?,body=?,extra=?,state=?,owner=?,updated=? WHERE id=?', [fields ? fields.question : row.title, fields ? fields.body : row.body, JSON.stringify(nextExtra), state, author ? author.id : Number(row.owner_id), now(), id]);
    if ('selected' in input) await setDiscoverSelection(id, Boolean(input.selected));
  });
  return adminPollOutput(await discoverPollRow(id), await selectedDiscoverPollId());
}
