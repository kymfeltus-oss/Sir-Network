import crypto from 'node:crypto';

export const LOGIN_CHALLENGE_TTL_SECONDS = 10 * 60;
export const LOGIN_CHALLENGE_MAX_ATTEMPTS = 5;

export function challengeCodeHash(challengeId: string, code: string) {
  return crypto.createHash('sha256').update(`${challengeId}:${code}`).digest('hex');
}

export function recoveryCodeHash(code: string) {
  return crypto.createHash('sha256').update(code.trim().replace(/\s+/g, '').toUpperCase()).digest('hex');
}

export function randomNumericCode() {
  return crypto.randomInt(0, 1_000_000).toString().padStart(6, '0');
}

function decodeBase32(value: string) {
  const clean = value.toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = '';
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  for (const character of clean) bits += alphabet.indexOf(character).toString(2).padStart(5, '0');
  const bytes: number[] = [];
  for (let index = 0; index + 8 <= bits.length; index += 8) bytes.push(Number.parseInt(bits.slice(index, index + 8), 2));
  return Buffer.from(bytes);
}

function totpAt(secret: string, timestampSeconds: number) {
  const key = decodeBase32(secret);
  if (!key.length) return '';
  const counter = Math.floor(timestampSeconds / 30);
  const input = Buffer.alloc(8);
  input.writeBigUInt64BE(BigInt(counter));
  const digest = crypto.createHmac('sha1', key).update(input).digest();
  const offset = digest[digest.length - 1] & 0x0f;
  const binary = ((digest[offset] & 0x7f) << 24) | (digest[offset + 1] << 16) | (digest[offset + 2] << 8) | digest[offset + 3];
  return String(binary % 1_000_000).padStart(6, '0');
}

export function verifyTotp(secret: string, code: string, timestampSeconds = Math.floor(Date.now() / 1000)) {
  if (!/^\d{6}$/.test(code) || !secret) return false;
  return [-1, 0, 1].some(offset => totpAt(secret, timestampSeconds + offset * 30) === code);
}
