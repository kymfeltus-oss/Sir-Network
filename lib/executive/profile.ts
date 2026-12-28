import 'server-only';

import { now, type UserRow } from '@/lib/auth';
import { dbGet, dbRun, dbTransaction } from '@/lib/db';
import { ApiError } from '@/lib/http';
import type { CatalogMediaRow } from '@/lib/live/catalog-media';
import { profileHeader, type ProfileHeaderData } from '@/lib/profile-header';
import { findRecord } from '@/lib/sir';
import { getProfileByHandle, socialItemWithPoll, withOwnerProfiles } from '@/lib/social';
import { ownsStoredMedia, storedMedia, storedMediaLink } from '@/lib/social-storage';
import { EXECUTIVE_AUDIO_TYPES } from '@/lib/social-upload';
import { executiveIdentity, type ExecutiveIdentity } from './identity';
import { readExecutiveRow, writeExecutiveRow, type ExecutiveContent, type ExecutiveGreeting, type ExecutiveSettings } from './store';

/* An executive profile is two layers: the ordinary profile header (lib/profile-header.ts), and the executive layer on
   top of it, which exists only while the account's identity is verified. */

const PICTURE_TYPES = ['image/png', 'image/jpeg', 'image/webp'];
/** A signature sits on the portrait, so its file must be able to have a clear background. */
const SIGNATURE_TYPES = ['image/png', 'image/webp'];
const MAX_PICKS = 24;
const MAX_PEAKS = 200;
const MAX_GREETING_SECONDS = 120;

export const EXECUTIVE_SLOTS = ['portrait', 'signature', 'banner', 'greeting'] as const;
export type ExecutiveSlot = typeof EXECUTIVE_SLOTS[number];

function onlyFields(value: unknown, allowed: string[], what: string) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new ApiError(`${what} is not valid.`, 400);
  const extra = Object.keys(value).find(key => !allowed.includes(key));
  if (extra) throw new ApiError(`${what} has a field that can't be set: ${extra.slice(0, 40)}.`, 400);
  return value as Record<string, unknown>;
}

function line(value: unknown, field: string, max: number) {
  if (typeof value !== 'string' || value.trim().length > max) throw new ApiError(`${field} must be text of up to ${max} characters.`, 400);
  return value.trim();
}

/** The type of a file this account uploaded. Someone else's file, or one that never arrived, is refused. */
async function ownMediaType(id: string, userId: number) {
  if (await ownsStoredMedia(id, userId)) return String((await storedMedia(id))?.mime || '');
  // Without a file store (a local copy, the tests) uploads are kept in this table.
  const row = await dbGet<{ mime: string }>('SELECT mime FROM social_media WHERE id=? AND owner=?', [id, userId]);
  if (!row) throw new ApiError('That file does not belong to this account.', 403);
  return String(row.mime);
}

async function mediaField(value: unknown, field: string, types: readonly string[], userId: number) {
  if (typeof value !== 'string' || !/^[a-zA-Z0-9_-]{20,80}$/.test(value)) throw new ApiError(`${field} is not a valid file.`, 400);
  if (!types.includes(await ownMediaType(value, userId))) throw new ApiError(`${field} is the wrong type of file.`, 400);
  return value;
}

async function greetingField(value: unknown, userId: number): Promise<ExecutiveGreeting> {
  const data = onlyFields(value, ['media', 'title', 'duration', 'peaks'], 'The greeting');
  const duration = Number(data.duration);
  if (typeof data.duration !== 'number' || !(duration > 0) || duration > MAX_GREETING_SECONDS) throw new ApiError(`The greeting can be up to ${MAX_GREETING_SECONDS} seconds long.`, 400);
  if (!Array.isArray(data.peaks) || data.peaks.length > MAX_PEAKS || data.peaks.some(peak => !Number.isInteger(peak) || peak < 0 || peak > 100)) throw new ApiError('The greeting waveform is not valid.', 400);
  return { media: await mediaField(data.media, 'The greeting', Object.keys(EXECUTIVE_AUDIO_TYPES), userId), title: line(data.title, 'The greeting title', 80), duration, peaks: data.peaks as number[] };
}

/** Collections hold posts anyone may see, so picking a post never opens a private or members-only one. One picked before
    that has since been deleted or closed drops out, so the rest can still be saved. */
async function collectionField(value: unknown, current: number[]) {
  if (!Array.isArray(value) || value.length > MAX_PICKS || value.some(id => !Number.isSafeInteger(id) || id < 1) || new Set(value).size !== value.length) throw new ApiError(`Choose up to ${MAX_PICKS} different posts.`, 400);
  const picks: number[] = [];
  for (const id of value as number[]) {
    if (isPick(await findRecord(id, null))) picks.push(id);
    else if (!current.includes(id)) throw new ApiError('Only published posts that everyone can see can be added.', 400);
  }
  return picks;
}

const isPick = (record: Awaited<ReturnType<typeof findRecord>>) => Boolean(record && record.kind === 'post' && record.extra.format !== 'story');

async function changedContent(current: ExecutiveContent, input: unknown, userId: number): Promise<ExecutiveContent> {
  const data = onlyFields(input, ['headline', 'portrait', 'signature', 'banner', 'greeting', 'collection'], 'The profile');
  return {
    headline: data.headline === undefined ? current.headline : line(data.headline, 'The headline', 120),
    portrait: data.portrait === undefined ? current.portrait : data.portrait === null ? null : await mediaField(data.portrait, 'The portrait', PICTURE_TYPES, userId),
    signature: data.signature === undefined ? current.signature : data.signature === null ? null : await mediaField(data.signature, 'The signature', SIGNATURE_TYPES, userId),
    banner: data.banner === undefined ? current.banner : data.banner === null ? null : await mediaField(data.banner, 'The banner', PICTURE_TYPES, userId),
    greeting: data.greeting === undefined ? current.greeting : data.greeting === null ? null : await greetingField(data.greeting, userId),
    collection: data.collection === undefined ? current.collection : await collectionField(data.collection, current.collection)
  };
}

/** The signed-in account's own identity. The only way to an editor: there is no way to name another account. */
export async function requireExecutive(user: UserRow) {
  const identity = await executiveIdentity(Number(user.id));
  if (!identity) throw new ApiError('This account does not have an executive profile.', 403);
  return identity;
}

export async function ownExecutiveProfile(user: UserRow) {
  const identity = await requireExecutive(user);
  return { identity, ...(await readExecutiveRow(Number(user.id))).settings };
}

/** `by` is who is signed in: the account itself, or whoever manages it (lib/executive/manager.ts). */
async function change(user: UserRow, by: UserRow, version: unknown, action: string, next: (settings: ExecutiveSettings) => Promise<Pick<ExecutiveSettings, 'draft' | 'published'>>) {
  const identity = await requireExecutive(user);
  const id = Number(user.id);
  const { raw, settings } = await readExecutiveRow(id);
  const stale = () => new ApiError('This profile was changed somewhere else. Reload it and try again.', 409);
  if (version !== settings.version) throw stale();
  const saved: ExecutiveSettings = { ...await next(settings), version: settings.version + 1, updated: now() };
  await dbTransaction(async () => {
    if (!await writeExecutiveRow(id, raw, saved)) throw stale();
    // No object id: deleting a post looks for its number in this table.
    await dbRun('INSERT INTO audit(actor,action,object_id,created) VALUES(?,?,?,?)', [Number(by.id), `${Number(by.id) === id ? 'executive_profile' : 'managed_profile'}.${action}`, null, now()]);
  });
  return { identity, ...saved };
}

export const saveExecutiveDraft = (user: UserRow, version: unknown, content: unknown, by = user) =>
  change(user, by, version, 'save', async settings => ({ draft: await changedContent(settings.draft, content, Number(user.id)), published: settings.published }));

export const publishExecutiveProfile = (user: UserRow, version: unknown, published: boolean, by = user) =>
  change(user, by, version, published ? 'publish' : 'unpublish', async ({ draft }) => ({ draft, published: published ? draft : null }));

/** The published settings of the account behind a handle, as this visitor may see them. The handle only finds the
    account; whether it is an executive is decided from its id. Null means: show the standard profile. */
async function publishedFor(handle: string, viewer: UserRow | null) {
  const card = await getProfileByHandle(handle, viewer);
  if (!card) return { card: null, identity: null, content: null };
  const identity = card.can_view ? await executiveIdentity(card.id) : null;
  const content = identity ? (await readExecutiveRow(card.id)).settings.published : null;
  return { card, identity, content };
}

async function collectionFor(ids: number[], viewer: UserRow | null) {
  const records = await Promise.all(ids.map(id => findRecord(id, viewer)));
  const visible = records.filter((record): record is NonNullable<typeof record> => isPick(record));
  return withOwnerProfiles(await Promise.all(visible.map(record => socialItemWithPoll(viewer, record))));
}

export type ExecutiveLayer = {
  identity: ExecutiveIdentity;
  headline: string;
  signature: string | null;
  banner: string | null;
  greeting: { url: string; title: string; duration: number; peaks: number[] } | null;
  collection: { title: string; items: Awaited<ReturnType<typeof collectionFor>> };
};

/** Null when there is no such account. `executive` is null for everyone whose profile is the standard one. */
export async function publicExecutiveProfile(handle: string, viewer: UserRow | null): Promise<{ executive: null } | { header: ProfileHeaderData; executive: ExecutiveLayer } | null> {
  const { card, identity, content } = await publishedFor(handle, viewer);
  if (!card) return null;
  if (!identity || !content) return { executive: null };
  // The file's id changes the address when the file changes; which file is served is decided by the settings.
  const url = (slot: ExecutiveSlot, media: string) => `/api/social/accounts/${encodeURIComponent(card.handle)}/executive/${slot}?v=${encodeURIComponent(media)}`;
  const [header, items] = await Promise.all([
    profileHeader(card, Number(viewer?.id || 0), content.portrait ? url('portrait', content.portrait) : null),
    collectionFor(content.collection, viewer)
  ]);
  const { greeting } = content;
  return {
    header,
    executive: {
      identity,
      headline: content.headline,
      signature: content.signature ? url('signature', content.signature) : null,
      banner: content.banner ? url('banner', content.banner) : null,
      greeting: greeting ? { url: url('greeting', greeting.media), title: greeting.title, duration: greeting.duration, peaks: greeting.peaks } : null,
      collection: { title: identity.collection, items }
    }
  };
}

/** The published portrait, signature, banner or greeting, for whoever may see the profile: a link into the file store, or the bytes. */
export async function publicExecutiveMedia(handle: string, slot: ExecutiveSlot, viewer: UserRow | null) {
  const { card, content } = await publishedFor(handle, viewer);
  const id = slot === 'greeting' ? content?.greeting?.media : content?.[slot];
  if (!card || !id) throw new ApiError('Media unavailable.', 404);
  const stored = await storedMedia(id);
  if (stored && Number(stored.owner) === card.id) return { link: await storedMediaLink(stored) };
  const row = stored ? null : await dbGet<CatalogMediaRow>('SELECT id,mime,bytes,data FROM social_media WHERE id=? AND owner=?', [id, card.id]);
  if (!row) throw new ApiError('Media unavailable.', 404);
  return { row };
}
