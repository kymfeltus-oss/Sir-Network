import crypto from 'node:crypto';
import { dbBool, dbGet, dbRun, dbTransaction, ensureDatabaseSchema } from '@/lib/db';
import { hashModernPassword, isReservedHandle, now, createSession, sessionCookie, userOutput, type UserRow } from '@/lib/auth';
import { ApiError } from '@/lib/http';
import { savePrivacyChoices } from '@/lib/privacy';
import { sendVerificationCodeEmail } from '@/lib/email-verification';
import { ensureIdentityUserForLegacy } from '@/lib/session-security';

export type SignupContactType = 'email' | 'phone';

const CODE_TTL_SECONDS = 10 * 60;
const RESEND_COOLDOWN_SECONDS = 60;
const MAX_CODE_ATTEMPTS = 5;
const COMMON_PASSWORDS = new Set([
  '12345678', '123456789', 'password', 'password1', 'password123', 'qwerty123', 'letmein123',
  'welcome1', 'welcome123', 'iloveyou', 'admin123', 'abc12345', '11111111', '00000000',
  'sirnetwork', 'sir.network'
]);

type SignupDraft = {
  id: string;
  contact_type: SignupContactType;
  contact_target: string;
  email: string | null;
  phone_number: string | null;
  challenge_id: string | null;
  status: 'contact' | 'verified' | 'completed' | 'expired';
  password_hash: string | null;
  full_name: string | null;
  username: string | null;
  date_of_birth: string | null;
  terms_accepted: boolean | number;
  privacy_acknowledged: boolean | number;
  personalized_recommendations: boolean | number;
  personalized_ads: boolean | number;
  marketing_emails: boolean | number;
  partner_sharing: boolean | number;
  verified_at: number | null;
  code_sent_at: number;
  expires_at: number;
};

export function normalizeSignupContact(type: SignupContactType, value: string) {
  const clean = value.trim();
  if (type === 'email') {
    const email = clean.toLowerCase();
    if (!/^\S+@\S+\.\S+$/.test(email) || email.length > 254) throw new ApiError('Enter a valid email address.', 400);
    return email;
  }
  const phone = clean.replace(/[().\s-]/g, '');
  if (!/^\+?[1-9]\d{7,14}$/.test(phone)) throw new ApiError('Enter a valid mobile number with country code.', 400);
  return phone.startsWith('+') ? phone : `+${phone}`;
}

export function maskSignupContact(type: SignupContactType, value: string) {
  if (type === 'email') {
    const [local, domain] = value.split('@');
    return `${local.slice(0, 1)}${'•'.repeat(Math.max(1, Math.min(local.length - 1, 4)))}@${domain}`;
  }
  return `${value.slice(0, 3)} ${'•'.repeat(Math.max(3, value.length - 7))} ${value.slice(-4)}`;
}

export function validateSignupPassword(password: string) {
  if (password.length < 8) return 'Use at least 8 characters.';
  if (password.length > 128) return 'Use 128 characters or fewer.';
  if (/\s/.test(password)) return 'Do not use spaces in your password.';
  if (!/[a-z]/.test(password) || !/[A-Z]/.test(password) || !/\d/.test(password) || !/[^A-Za-z0-9]/.test(password)) return 'Use uppercase, lowercase, a number, and a symbol.';
  if (COMMON_PASSWORDS.has(password.toLowerCase())) return 'Choose a password that is not commonly breached.';
  return '';
}

export function ageFromBirthDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new ApiError('Enter your complete date of birth.', 400);
  const date = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) throw new ApiError('Enter a valid date of birth.', 400);
  const today = new Date();
  let age = today.getUTCFullYear() - date.getUTCFullYear();
  const birthdayPassed = today.getUTCMonth() > date.getUTCMonth() || (today.getUTCMonth() === date.getUTCMonth() && today.getUTCDate() >= date.getUTCDate());
  if (!birthdayPassed) age -= 1;
  if (age < 13) throw new ApiError('You must be at least 13 to create a SIR. NETWORK account.', 400);
  return { date, age };
}

function codeHash(challengeId: string, code: string) {
  return crypto.createHash('sha256').update(`${challengeId}:${code}`).digest('hex');
}

function randomCode() {
  return crypto.randomInt(0, 1_000_000).toString().padStart(6, '0');
}

function phoneSmsConfig() {
  const accountSid = String(process.env.TWILIO_ACCOUNT_SID || '').trim();
  const authToken = String(process.env.TWILIO_AUTH_TOKEN || '').trim();
  const messagingServiceSid = String(process.env.TWILIO_MESSAGING_SERVICE_SID || '').trim();
  const fromNumber = String(process.env.TWILIO_FROM_NUMBER || '').trim();
  if (!accountSid || !authToken || (!messagingServiceSid && !fromNumber)) throw new ApiError('SMS verification is not configured for this deployment.', 503);
  return { accountSid, authToken, messagingServiceSid, fromNumber };
}

export function smsVerificationConfigured() {
  const accountSid = String(process.env.TWILIO_ACCOUNT_SID || '').trim();
  const authToken = String(process.env.TWILIO_AUTH_TOKEN || '').trim();
  const messagingServiceSid = String(process.env.TWILIO_MESSAGING_SERVICE_SID || '').trim();
  const fromNumber = String(process.env.TWILIO_FROM_NUMBER || '').trim();
  return Boolean(accountSid && authToken && (messagingServiceSid || fromNumber));
}

async function sendVerificationCodeSms(phone: string, code: string) {
  const config = phoneSmsConfig();
  const body = new URLSearchParams({ To: phone, Body: `Your SIR. NETWORK confirmation code is ${code}. It expires in 10 minutes.` });
  if (config.messagingServiceSid) body.set('MessagingServiceSid', config.messagingServiceSid);
  else body.set('From', config.fromNumber);
  const response = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(config.accountSid)}/Messages.json`, {
    method: 'POST',
    headers: { Authorization: `Basic ${Buffer.from(`${config.accountSid}:${config.authToken}`).toString('base64')}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    body
  });
  if (!response.ok) {
    await response.text().catch(() => undefined);
    throw new ApiError('Confirmation text could not be sent. Please try again shortly.', 503);
  }
}

export async function contactConflict(type: SignupContactType, contact: string) {
  await ensureDatabaseSchema();
  const legacy = type === 'email'
    ? await dbGet<UserRow>('SELECT id,handle FROM users WHERE LOWER(email)=?', [contact])
    : await dbGet<UserRow>('SELECT id,handle FROM users WHERE phone_number=?', [contact]);
  const identity = type === 'email'
    ? await dbGet('SELECT id FROM identity_users WHERE LOWER(email)=?', [contact])
    : await dbGet('SELECT id FROM identity_users WHERE phone_number=?', [contact]);
  return Boolean(legacy || identity);
}

export async function usernameAvailable(username: string) {
  const clean = username.trim().toLowerCase();
  if (!/^[a-z0-9_]{3,30}$/.test(clean) || isReservedHandle(clean)) return false;
  await ensureDatabaseSchema();
  const existing = await dbGet('SELECT id FROM users WHERE LOWER(handle)=? UNION ALL SELECT id FROM identity_users WHERE LOWER(username)=? LIMIT 1', [clean, clean]);
  return !existing;
}

export async function usernameSuggestions(name: string) {
  const base = name.toLowerCase().replace(/[^a-z0-9]+/g, '').slice(0, 22) || 'member';
  const candidates = [...new Set([base, `${base}_official`, `${base}13`, `${base}24`, `${base}365`])].filter(item => item.length >= 3 && item.length <= 30);
  const available: string[] = [];
  for (const candidate of candidates) if (await usernameAvailable(candidate)) available.push(candidate);
  return available.slice(0, 3);
}

export async function getSignupDraft(id: string) {
  if (!/^[a-f0-9-]{20,80}$/i.test(id)) throw new ApiError('Signup session unavailable. Start again.', 400);
  await ensureDatabaseSchema();
  const draft = await dbGet<SignupDraft>('SELECT * FROM signup_drafts WHERE id=?', [id]);
  if (!draft) throw new ApiError('Signup session unavailable. Start again.', 404);
  if (draft.status !== 'completed' && Number(draft.expires_at) <= now()) {
    await dbRun('UPDATE signup_drafts SET status=? WHERE id=?', ['expired', id]);
    throw new ApiError('Signup session expired. Start again.', 410);
  }
  return draft;
}

async function sendCode(type: SignupContactType, contact: string, code: string) {
  if (type === 'email') await sendVerificationCodeEmail(contact, 'there', code);
  else await sendVerificationCodeSms(contact, code);
}

export async function deliverVerificationCode(type: SignupContactType, contact: string, code: string) {
  await sendCode(type, contact, code);
}

/**
 * Each start gets its own draft, whose random id only that browser knows. Never hand out an existing draft by contact:
 * whoever holds the id can set the password once the contact is confirmed. Only a resend passes the id it already has.
 */
export async function startSignup(type: SignupContactType, contact: string, resendDraftId?: string) {
  const normalized = normalizeSignupContact(type, contact);
  if (await contactConflict(type, normalized)) throw new ApiError('An account already uses that contact. Log in instead or recover the account.', 409);
  const id = resendDraftId || crypto.randomUUID();
  const challengeId = crypto.randomUUID();
  const code = randomCode();
  const at = now();
  const expires = at + CODE_TTL_SECONDS;
  await dbTransaction(async () => {
    await dbRun('INSERT INTO verification_challenges(challenge_id,contact_target,channel,code_hash,purpose,attempts,expires_at) VALUES(?,?,?,?,?,?,?)', [challengeId, normalized, type === 'email' ? 'email' : 'sms', codeHash(challengeId, code), 'signup', 0, expires]);
    if (resendDraftId) {
      await dbRun('UPDATE signup_drafts SET challenge_id=?,status=?,code_sent_at=?,updated_at=?,expires_at=? WHERE id=?', [challengeId, 'contact', at, at, expires, id]);
    } else {
      await dbRun('INSERT INTO signup_drafts(id,contact_type,contact_target,email,phone_number,challenge_id,status,code_sent_at,created_at,updated_at,expires_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)', [id, type, normalized, type === 'email' ? normalized : null, type === 'phone' ? normalized : null, challengeId, 'contact', at, at, at, expires]);
    }
  });
  try {
    await sendCode(type, normalized, code);
  } catch (error) {
    await dbRun('UPDATE signup_drafts SET challenge_id=NULL,code_sent_at=0,updated_at=? WHERE id=?', [now(), id]).catch(() => undefined);
    throw error;
  }
  return { draftId: id, contactType: type, maskedContact: maskSignupContact(type, normalized), expiresAt: expires, resendAvailableAt: at + RESEND_COOLDOWN_SECONDS };
}

export async function resendSignupCode(id: string) {
  const draft = await getSignupDraft(id);
  if (draft.status === 'verified') throw new ApiError('That contact is already verified.', 409);
  const secondsUntilResend = Number(draft.code_sent_at) + RESEND_COOLDOWN_SECONDS - now();
  if (secondsUntilResend > 0) throw new ApiError(`Wait ${secondsUntilResend} seconds before requesting another code.`, 429);
  return startSignup(draft.contact_type, draft.contact_target, draft.id);
}

/** Each request gets its own draft, as in startSignup: whoever holds the id can reset the password once the code is confirmed. */
export async function startRecovery(type: SignupContactType, contact: string) {
  const normalized = normalizeSignupContact(type, contact);
  await ensureDatabaseSchema();
  const user = type === 'email'
    ? await dbGet<UserRow>('SELECT * FROM users WHERE LOWER(email)=?', [normalized])
    : await dbGet<UserRow>('SELECT * FROM users WHERE phone_number=?', [normalized]);
  if (!user) return { sent: true };
  const id = crypto.randomUUID();
  const challengeId = crypto.randomUUID();
  const code = randomCode();
  const at = now();
  const expires = at + CODE_TTL_SECONDS;
  // verification_challenges.user_id references identity_users(id), not users(id).
  const identity = await ensureIdentityUserForLegacy(Number(user.id));
  await dbTransaction(async () => {
    await dbRun('INSERT INTO verification_challenges(challenge_id,user_id,contact_target,channel,code_hash,purpose,attempts,expires_at) VALUES(?,?,?,?,?,?,?,?)', [challengeId, identity.id, normalized, type === 'email' ? 'email' : 'sms', codeHash(challengeId, code), 'password_reset', 0, expires]);
    await dbRun('INSERT INTO signup_drafts(id,contact_type,contact_target,email,phone_number,challenge_id,status,code_sent_at,created_at,updated_at,expires_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)', [id, type, normalized, type === 'email' ? normalized : null, type === 'phone' ? normalized : null, challengeId, 'contact', at, at, at, expires]);
  });
  try {
    await sendCode(type, normalized, code);
  } catch (error) {
    await dbRun('UPDATE signup_drafts SET challenge_id=NULL,code_sent_at=0,updated_at=? WHERE id=?', [now(), id]).catch(() => undefined);
    throw error;
  }
  return { sent: true, draftId: id, maskedContact: maskSignupContact(type, normalized), expiresAt: expires, resendAvailableAt: at + RESEND_COOLDOWN_SECONDS };
}

export async function verifyRecoveryCode(id: string, code: string) {
  const draft = await getSignupDraft(id);
  if (draft.status === 'verified') return { ok: true };
  if (!/^\d{6}$/.test(code)) throw new ApiError('Enter the 6 digit recovery code.', 400);
  const challenge = draft.challenge_id ? await dbGet<{ challenge_id: string; code_hash: string; attempts: number; expires_at: number; consumed_at: number | null; purpose: string }>('SELECT * FROM verification_challenges WHERE challenge_id=? AND purpose=?', [draft.challenge_id, 'password_reset']) : null;
  if (!challenge || challenge.consumed_at != null || Number(challenge.expires_at) <= now()) throw new ApiError('That recovery code expired. Request a new code.', 410);
  if (Number(challenge.attempts) >= MAX_CODE_ATTEMPTS) throw new ApiError('Too many incorrect attempts. Request a new code.', 429);
  if (codeHash(challenge.challenge_id, code) !== challenge.code_hash) {
    await dbRun('UPDATE verification_challenges SET attempts=attempts+1 WHERE challenge_id=?', [challenge.challenge_id]);
    const nextAttempt = Number(challenge.attempts) + 1;
    throw new ApiError(nextAttempt >= MAX_CODE_ATTEMPTS ? 'Too many incorrect attempts. Request a new code.' : `Incorrect code. ${MAX_CODE_ATTEMPTS - nextAttempt} attempts remaining.`, nextAttempt >= MAX_CODE_ATTEMPTS ? 429 : 400);
  }
  const at = now();
  await dbTransaction(async () => {
    await dbRun('UPDATE verification_challenges SET consumed_at=? WHERE challenge_id=? AND consumed_at IS NULL', [at, challenge.challenge_id]);
    await dbRun('UPDATE signup_drafts SET status=?,verified_at=?,updated_at=? WHERE id=?', ['verified', at, at, id]);
  });
  return { ok: true };
}

export async function resetRecoveredPassword(id: string, password: string) {
  const draft = await getSignupDraft(id);
  if (draft.status !== 'verified') throw new ApiError('Confirm the recovery code first.', 409);
  const policyError = validateSignupPassword(password);
  if (policyError) throw new ApiError(policyError, 400);
  const user = draft.contact_type === 'email'
    ? await dbGet<UserRow>('SELECT * FROM users WHERE LOWER(email)=?', [draft.contact_target])
    : await dbGet<UserRow>('SELECT * FROM users WHERE phone_number=?', [draft.contact_target]);
  if (!user) throw new ApiError('That account is unavailable.', 404);
  const passwordHash = hashModernPassword(password);
  const at = now();
  await dbTransaction(async () => {
    await dbRun('UPDATE users SET password=? WHERE id=?', [passwordHash, user.id]);
    await dbRun('UPDATE identity_users SET password_hash=?,updated_at=? WHERE legacy_user_id=?', [passwordHash, at * 1000, user.id]);
    await dbRun('DELETE FROM sessions WHERE user_id=?', [user.id]);
    await dbRun('UPDATE identity_sessions SET is_revoked=TRUE WHERE user_id=(SELECT id FROM identity_users WHERE legacy_user_id=?)', [user.id]);
    await dbRun('UPDATE signup_drafts SET status=?,updated_at=? WHERE id=?', ['completed', at, id]);
    // Any other unfinished request for this contact ends here, so it cannot be picked up later.
    await dbRun('UPDATE signup_drafts SET status=?,updated_at=?,expires_at=? WHERE contact_type=? AND contact_target=? AND id<>? AND status IN (\'contact\',\'verified\')', ['expired', at, at, draft.contact_type, draft.contact_target, id]);
  });
  const rawSession = await createSession(Number(user.id));
  const fresh = await dbGet<UserRow>('SELECT * FROM users WHERE id=?', [user.id]);
  return { user: userOutput(fresh || user), session: sessionCookie(rawSession) };
}

export async function verifySignupCode(id: string, code: string) {
  const draft = await getSignupDraft(id);
  if (draft.status === 'verified') return { ok: true };
  if (!/^\d{6}$/.test(code)) throw new ApiError('Enter the 6 digit confirmation code.', 400);
  const challenge = draft.challenge_id ? await dbGet<{ challenge_id: string; code_hash: string; attempts: number; expires_at: number; consumed_at: number | null }>('SELECT * FROM verification_challenges WHERE challenge_id=?', [draft.challenge_id]) : null;
  if (!challenge || challenge.consumed_at != null || Number(challenge.expires_at) <= now()) throw new ApiError('That confirmation code expired. Request a new code.', 410);
  if (Number(challenge.attempts) >= MAX_CODE_ATTEMPTS) throw new ApiError('Too many incorrect attempts. Request a new code.', 429);
  if (codeHash(challenge.challenge_id, code) !== challenge.code_hash) {
    await dbRun('UPDATE verification_challenges SET attempts=attempts+1 WHERE challenge_id=?', [challenge.challenge_id]);
    const nextAttempt = Number(challenge.attempts) + 1;
    throw new ApiError(nextAttempt >= MAX_CODE_ATTEMPTS ? 'Too many incorrect attempts. Request a new code.' : `Incorrect code. ${MAX_CODE_ATTEMPTS - nextAttempt} attempts remaining.`, nextAttempt >= MAX_CODE_ATTEMPTS ? 429 : 400);
  }
  const at = now();
  await dbTransaction(async () => {
    await dbRun('UPDATE verification_challenges SET consumed_at=? WHERE challenge_id=? AND consumed_at IS NULL', [at, challenge.challenge_id]);
    await dbRun('UPDATE signup_drafts SET status=?,verified_at=?,updated_at=? WHERE id=?', ['verified', at, at, id]);
  });
  return { ok: true };
}

export async function saveSignupPassword(id: string, password: string) {
  const draft = await getSignupDraft(id);
  if (draft.status !== 'verified') throw new ApiError('Confirm your contact before creating a password.', 409);
  const policyError = validateSignupPassword(password);
  if (policyError) throw new ApiError(policyError, 400);
  await dbRun('UPDATE signup_drafts SET password_hash=?,updated_at=? WHERE id=?', [hashModernPassword(password), now(), id]);
  return { ok: true };
}

export async function completeSignup(id: string, input: { name: string; username: string; birthDate: string; termsAccepted: boolean; privacyAcknowledged: boolean; personalizedRecommendations?: boolean; personalizedAds?: boolean; marketingEmails?: boolean; partnerSharing?: boolean }) {
  const draft = await getSignupDraft(id);
  if (draft.status !== 'verified' || !draft.password_hash) throw new ApiError('Finish contact verification and password setup first.', 409);
  const name = input.name.trim();
  const username = input.username.trim().toLowerCase();
  if (!name || name.length > 80) throw new ApiError('Enter your full name.', 400);
  if (!/^[a-z0-9_]{3,30}$/.test(username) || isReservedHandle(username)) throw new ApiError('Choose a valid available username.', 400);
  if (!input.termsAccepted || !input.privacyAcknowledged) throw new ApiError('Accept the Terms of Service and Privacy Policy to continue.', 400);
  const { date, age } = ageFromBirthDate(input.birthDate);
  if (!(await usernameAvailable(username))) throw new ApiError('That username is no longer available.', 409);
  const at = now();
  const email = draft.contact_type === 'email' ? draft.contact_target : `phone-${crypto.createHash('sha256').update(draft.contact_target).digest('hex').slice(0, 24)}@phone.sir.network`;
  const phone = draft.contact_type === 'phone' ? draft.contact_target : null;
  const user = await dbTransaction(async () => {
    const contactTaken = await contactConflict(draft.contact_type, draft.contact_target);
    if (contactTaken) throw new ApiError('An account already uses that contact. Log in instead or recover the account.', 409);
    const privateByAge = age < 18;
    await dbRun('INSERT INTO users(email,handle,name,password,created,birth_year,phone_number,phone_verified_at,email_verified_at,onboarding_completed,role,is_private) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)', [email, username, name, draft.password_hash, at, date.getUTCFullYear(), phone, phone ? draft.verified_at : null, phone ? null : draft.verified_at, dbBool(false), 'member', dbBool(privateByAge)]);
    const created = await dbGet<UserRow>('SELECT * FROM users WHERE handle=?', [username]);
    if (!created) throw new Error('Account could not be created.');
    await savePrivacyChoices(Number(created.id), {
      termsAccepted: input.termsAccepted,
      privacyAcknowledged: input.privacyAcknowledged,
      personalizedRecommendations: input.personalizedRecommendations !== false,
      personalizedAds: input.personalizedAds === true,
      marketingEmails: input.marketingEmails === true,
      partnerSharing: input.partnerSharing === true
    });
    await dbRun('INSERT INTO identity_users(legacy_user_id,email,phone_number,username,password_hash,full_name,date_of_birth,account_status,onboarding_step,onboarding_completed,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)', [created.id, draft.contact_type === 'email' ? draft.contact_target : null, phone, username, draft.password_hash, name, input.birthDate, 'active', 'profile_picture', dbBool(false), at * 1000, at * 1000]);
    await dbRun('INSERT INTO social_profiles(user_id,bio,website_url,is_private,updated_at) SELECT id,?,?,?,? FROM identity_users WHERE legacy_user_id=? ON CONFLICT(user_id) DO UPDATE SET is_private=excluded.is_private,updated_at=excluded.updated_at', ['', '', dbBool(privateByAge), at * 1000, created.id]);
    await dbRun('UPDATE signup_drafts SET status=?,full_name=?,username=?,date_of_birth=?,terms_accepted=?,privacy_acknowledged=?,personalized_recommendations=?,personalized_ads=?,marketing_emails=?,partner_sharing=?,updated_at=? WHERE id=?', ['completed', name, username, input.birthDate, dbBool(true), dbBool(true), dbBool(input.personalizedRecommendations !== false), dbBool(input.personalizedAds === true), dbBool(input.marketingEmails === true), dbBool(input.partnerSharing === true), at, id]);
    // Anyone else's unfinished sign-up for this contact ends here, so it cannot be picked up later.
    await dbRun('UPDATE signup_drafts SET status=?,updated_at=?,expires_at=? WHERE contact_type=? AND contact_target=? AND id<>? AND status IN (\'contact\',\'verified\')', ['expired', at, at, draft.contact_type, draft.contact_target, id]);
    return created;
  });
  const rawSession = await createSession(Number(user.id));
  return { user: userOutput(user), session: sessionCookie(rawSession) };
}

export function maxCodeAttempts() {
  return MAX_CODE_ATTEMPTS;
}
