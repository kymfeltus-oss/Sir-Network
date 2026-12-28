import 'server-only';

import { dbGet } from '@/lib/db';
import { suspendedAccount } from '@/lib/suspension';

/* The two executive profiles. Which account is which comes only from server settings holding the account's id, checked
   against the account itself on every read. A handle, a name or anything a browser sends never decides it. */

export type ExecutiveSlug = 'sir-william' | 'kym-feltus';

export type ExecutiveIdentity = {
  slug: ExecutiveSlug;
  designation: string;
  /** The name in the profile's design, where it is fuller than the account's own. The account is not changed. */
  displayName: string | null;
  emblem: 'gold-crown' | 'platinum-engineering';
  verification: 'gold' | 'platinum';
  collection: string;
  /** Replays shown on the profile are limited to this category of the replay library. */
  replayCategory: string | null;
};

type IdentityConfig = ExecutiveIdentity & { setting: string; requiredRole: 'owner' | null };

const IDENTITIES: readonly IdentityConfig[] = [
  { slug: 'sir-william', designation: 'NETWORK OWNER', displayName: null, emblem: 'gold-crown', verification: 'gold', collection: 'Sir’s Picks', replayCategory: 'Sunday Night Live', setting: 'EXECUTIVE_SIR_WILLIAM_USER_ID', requiredRole: 'owner' },
  // The engineering designation says nothing about permissions: no role is asked for, and none is given.
  { slug: 'kym-feltus', designation: 'ENGINEER / DEVELOPER', displayName: 'Kym Feltus', emblem: 'platinum-engineering', verification: 'platinum', collection: 'Kym’s Lab', replayCategory: null, setting: 'EXECUTIVE_KYM_FELTUS_USER_ID', requiredRole: null }
];

function configuredId(setting: string) {
  const value = String(process.env[setting] || '').trim();
  const id = /^[1-9]\d*$/.test(value) ? Number(value) : 0;
  return Number.isSafeInteger(id) ? id : 0;
}

export const executiveAccountId = (slug: ExecutiveSlug) => configuredId(IDENTITIES.find(entry => entry.slug === slug)?.setting || '');

/** The verified account behind an identity, or null. */
export async function executiveAccount(slug: ExecutiveSlug) {
  const id = executiveAccountId(slug);
  const identity = await executiveIdentity(id);
  return identity?.slug === slug ? { id, identity } : null;
}

/** The executive identity of an account, or null: not named, named twice, deleted, suspended, or without the required role. */
export async function executiveIdentity(userId: number): Promise<ExecutiveIdentity | null> {
  if (!Number.isSafeInteger(userId) || userId < 1) return null;
  const matches = IDENTITIES.filter(entry => configuredId(entry.setting) === userId);
  if (matches.length !== 1) return null;
  const { setting: _setting, requiredRole, ...identity } = matches[0];
  const account = await dbGet<{ role: string }>(`SELECT role FROM users WHERE id=? AND role<>'deleted' AND NOT ${suspendedAccount('users.id')}`, [userId]);
  if (!account || (requiredRole && String(account.role || '').toLowerCase() !== requiredRole)) return null;
  return identity;
}
