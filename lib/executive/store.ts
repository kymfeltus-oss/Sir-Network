import 'server-only';

import { dbGet, dbRun } from '@/lib/db';

/* Where an executive profile's settings are kept: one network_settings row per account. The key holds the account's id,
   so one account's settings can never be read or written as another's. Imports nothing from Social, because the file
   store (lib/social-storage.ts) asks here before it deletes anything. */

export const EXECUTIVE_KEY_PREFIX = 'executive_profile.';
export const executiveKey = (userId: number) => `${EXECUTIVE_KEY_PREFIX}${Number(userId)}`;

export type ExecutiveGreeting = { media: string; title: string; duration: number; peaks: number[] };
export type ExecutiveContent = { headline: string; portrait: string | null; signature: string | null; banner: string | null; greeting: ExecutiveGreeting | null; collection: number[] };
export type ExecutiveSettings = { version: number; draft: ExecutiveContent; published: ExecutiveContent | null; updated: number };

export const emptyContent = (): ExecutiveContent => ({ headline: '', portrait: null, signature: null, banner: null, greeting: null, collection: [] });

export async function readExecutiveRow(userId: number): Promise<{ raw: string | null; settings: ExecutiveSettings }> {
  const raw = (await dbGet<{ value: string }>('SELECT value FROM network_settings WHERE key=?', [executiveKey(userId)]))?.value ?? null;
  const empty: ExecutiveSettings = { version: 0, draft: emptyContent(), published: null, updated: 0 };
  if (raw === null) return { raw, settings: empty };
  try { return { raw, settings: JSON.parse(raw) as ExecutiveSettings }; } catch {
    // Visitors get the standard profile, and the account can save over it.
    console.error('[executive-profile] unreadable settings for account', userId);
    return { raw, settings: empty };
  }
}

/** Saves only if nobody saved since `raw` was read. Answers whether it did. */
export async function writeExecutiveRow(userId: number, raw: string | null, settings: ExecutiveSettings) {
  const value = JSON.stringify(settings);
  const result = raw === null
    ? await dbRun('INSERT INTO network_settings(key,value) VALUES(?,?) ON CONFLICT(key) DO NOTHING', [executiveKey(userId), value])
    : await dbRun('UPDATE network_settings SET value=? WHERE key=? AND value=?', [value, executiveKey(userId), raw]);
  const { changes, count } = result as { changes?: number | bigint; count?: number };
  return Number(changes ?? count ?? 0) > 0;
}

/** Whether the account's executive profile, published or draft, uses this file of theirs. Matches the raw text, so a
    damaged row still protects its files. */
export async function executiveUsesMedia(owner: number, mediaId: string) {
  const value = (await dbGet<{ value: string }>('SELECT value FROM network_settings WHERE key=?', [executiveKey(owner)]))?.value;
  return Boolean(value && value.includes(mediaId));
}

/** Part of deleting an account. */
export async function removeExecutiveSettings(userId: number) {
  await dbRun('DELETE FROM network_settings WHERE key=?', [executiveKey(userId)]);
}
