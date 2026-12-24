import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

const LOCAL_HOSTS = ['127.0.0.1', 'localhost', '[::1]'];

/** The hash the server kept for a sign-up's code, read from the disposable test database. */
async function storedCode(draftId, { dbPath, databaseUrl }) {
  const select = 'SELECT v.challenge_id,v.code_hash FROM signup_drafts d JOIN verification_challenges v ON v.challenge_id=d.challenge_id WHERE d.id=';
  if (databaseUrl) {
    const { default: postgres } = await import('postgres');
    const sql = postgres(databaseUrl, { max: 1, onnotice() {} });
    try { return (await sql.unsafe(`${select}$1`, [draftId]))[0]; } finally { await sql.end(); }
  }
  const database = new DatabaseSync(dbPath);
  try {
    database.exec('PRAGMA busy_timeout=8000');
    return database.prepare(`${select}?`).get(draftId);
  } finally { database.close(); }
}

/** No email goes out in tests, so the six digits are found by trying each against the stored hash. */
async function confirmationCode(draftId, database) {
  const row = await storedCode(draftId, database);
  assert.ok(row, 'sign-up code missing from the test database');
  for (let value = 0; value < 1_000_000; value += 1) {
    const code = String(value).padStart(6, '0');
    if (crypto.createHash('sha256').update(`${row.challenge_id}:${code}`).digest('hex') === row.code_hash) return code;
  }
  throw new Error('No six digit code matches the stored hash.');
}

/** Creates an account through the same steps a member takes. Local servers and disposable databases only. */
export async function createTestAccount({ baseUrl, dbPath, databaseUrl, email, handle, name, password, birthDate = '1990-01-01' }) {
  assert.ok(LOCAL_HOSTS.includes(new URL(baseUrl).hostname), 'test accounts are only created on a local server');
  if (databaseUrl) assert.ok(LOCAL_HOSTS.includes(new URL(databaseUrl).hostname), 'test accounts are only created in a local database');
  // One address may start five sign-ups in ten minutes, so each test person comes from their own.
  const address = `10.${[...crypto.randomBytes(3)].join('.')}`;
  const post = async (step, body, status) => {
    const response = await fetch(`${baseUrl}/api/auth/signup/${step}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': address }, body: JSON.stringify(body) });
    const json = await response.json().catch(() => null);
    assert.equal(response.status, status, `sign-up ${step} for ${handle}: expected ${status}, got ${response.status} ${JSON.stringify(json)}`);
    return json;
  };
  const { draftId } = await post('contact', { contactType: 'email', contact: email }, 201);
  await post('verify', { draftId, code: await confirmationCode(draftId, { dbPath, databaseUrl }) }, 200);
  await post('password', { draftId, password }, 200);
  const { user } = await post('complete', { draftId, name, username: handle, birthDate, termsAccepted: true, privacyAcknowledged: true }, 201);
  assert.ok(user?.id, `sign-up for ${handle}: user missing`);
  return user;
}
