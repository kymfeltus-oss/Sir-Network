import { dbBool, dbGet, dbRun } from './db';
import { ApiError } from './http';

/* Whether an account is private. users.is_private is the one every access check reads; social_profiles keeps a copy,
   so both are always written together, here. */

export function isUnder18(dateOfBirth: unknown, birthYear: unknown) {
  // PostgreSQL gives a DATE as a Date, SQLite as text.
  const date = dateOfBirth instanceof Date ? dateOfBirth.toISOString().slice(0, 10) : dateOfBirth;
  if (typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date)) {
    const birth = new Date(`${date}T00:00:00.000Z`);
    const today = new Date();
    let age = today.getUTCFullYear() - birth.getUTCFullYear();
    if (today.getUTCMonth() < birth.getUTCMonth() || (today.getUTCMonth() === birth.getUTCMonth() && today.getUTCDate() < birth.getUTCDate())) age -= 1;
    return age < 18;
  }
  return Number.isInteger(Number(birthYear)) && new Date().getUTCFullYear() - Number(birthYear) < 18;
}

/** Refuses to make an account public while its owner is under 18. */
export async function checkPrivacyChoice(user: { id: number; birth_year?: number | null }, isPrivate: boolean) {
  if (isPrivate) return;
  const identity = await dbGet<{ date_of_birth: unknown }>('SELECT date_of_birth FROM identity_users WHERE legacy_user_id=?', [user.id]);
  if (isUnder18(identity?.date_of_birth, user.birth_year)) throw new ApiError('Accounts for people under 18 stay private.', 403);
}

/** Saves the choice in both places. Call it inside a transaction. */
export async function savePrivacyChoice(userId: number, isPrivate: boolean) {
  await dbRun('UPDATE users SET is_private=? WHERE id=?', [dbBool(isPrivate), userId]);
  await dbRun('UPDATE social_profiles SET is_private=? WHERE user_id IN (SELECT id FROM identity_users WHERE legacy_user_id=?)', [dbBool(isPrivate), userId]);
}
