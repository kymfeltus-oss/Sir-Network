import 'server-only';

import crypto from 'node:crypto';
import { del, head } from '@vercel/blob';
import { CONTACT_CATEGORIES, CONTACT_STATUSES, DETAILS_MAX, HEADLINE_MAX, LEAD_CATEGORIES, type ContactCategory, type ContactKind, type ContactStatus, type DeskPage } from './contact-types';
import { databaseMode, dbAll, dbBool, dbGet, dbInsert, dbRun, ensureDatabaseSchema, type DbRow } from './db';
import { ApiError } from './http';
import { recordingStorageReady, storedFileLink } from './live/recordings';
import { refuseLocation } from './media-privacy-server';
import { DAILY_MAX_BYTES, SOCIAL_UPLOAD_TYPES, uploadProblem, type SocialUploadType } from './social-upload';

/* Messages sent from /support: contact requests, and Street Committee Leads. An anonymous lead is stored with no account,
   name, email, handle or address, and with only the day it arrived, so its time cannot be matched to a visit. */

type StoredFile = { id: string; pathname: string; mime: string; bytes: number };

const DAY = 86400;
const seconds = () => Math.floor(Date.now() / 1000);
const today = () => seconds() - seconds() % DAY;

let ready: Promise<void> | null = null;

/** Creates the tables on first use, like social_files. */
function ensureTables() {
  ready ??= (async () => {
    await ensureDatabaseSchema();
    const postgres = databaseMode() === 'postgres';
    const whole = postgres ? 'BIGINT' : 'INTEGER';
    await dbRun(`CREATE TABLE IF NOT EXISTS contact_messages(id ${postgres ? 'BIGSERIAL' : 'INTEGER'} PRIMARY KEY,kind TEXT NOT NULL,category TEXT NOT NULL,headline TEXT NOT NULL,details TEXT NOT NULL,link TEXT NOT NULL DEFAULT '',anonymous ${postgres ? 'BOOLEAN' : 'INTEGER'} NOT NULL,user_id ${whole},name TEXT,email TEXT,handle TEXT,file_id TEXT,status TEXT NOT NULL DEFAULT 'new',created ${whole} NOT NULL)`);
    await dbRun('CREATE INDEX IF NOT EXISTS contact_messages_status ON contact_messages(status,id)');
    // No uploader column on purpose. `created` is the day only.
    await dbRun(`CREATE TABLE IF NOT EXISTS contact_files(id TEXT PRIMARY KEY,pathname TEXT NOT NULL,mime TEXT NOT NULL,bytes ${whole} NOT NULL,created ${whole} NOT NULL)`);
  })().catch(error => { ready = null; throw error; });
  return ready;
}

/** Books a name in the private file store for one attachment. The daily limit covers all senders together. */
export async function reserveAttachment(type: string, bytes: number) {
  if (!recordingStorageReady()) throw new ApiError("Attachments aren't available right now. Send your message without one, or add a link.", 503);
  const problem = uploadProblem(type, bytes);
  if (problem) throw new ApiError(problem, 400);
  await ensureTables();
  await removeAbandonedAttachments();
  const sent = await dbGet<{ total: number }>('SELECT COALESCE(SUM(bytes),0) AS total FROM contact_files WHERE created>=?', [today()]);
  if (Number(sent?.total || 0) + bytes > DAILY_MAX_BYTES) throw new ApiError("We can't take more attachments today. Send your message without one, or add a link.", 429);
  const id = crypto.randomBytes(18).toString('base64url');
  const pathname = `tips/${id}.${SOCIAL_UPLOAD_TYPES[type as SocialUploadType]}`;
  await dbRun('INSERT INTO contact_files(id,pathname,mime,bytes,created) VALUES(?,?,?,?,?)', [id, pathname, type, bytes, today()]);
  return { id, pathname };
}

/** A booked file that no message uses yet. Its long random name is what lets its sender, and nobody else, use it. */
async function unusedAttachment(column: 'id' | 'pathname', value: string) {
  await ensureTables();
  return dbGet<StoredFile>(`SELECT f.* FROM contact_files f WHERE f.${column}=? AND NOT EXISTS (SELECT 1 FROM contact_messages m WHERE m.file_id=f.id)`, [value]);
}
export const bookedAttachment = (pathname: string) => unusedAttachment('pathname', pathname);

/** Deletes a few files that were uploaded before yesterday and belong to no message. */
export async function removeAbandonedAttachments() {
  await ensureTables();
  const rows = await dbAll<StoredFile>('SELECT f.* FROM contact_files f WHERE f.created<? AND NOT EXISTS (SELECT 1 FROM contact_messages m WHERE m.file_id=f.id) ORDER BY f.created LIMIT 10', [today() - DAY]);
  for (const row of rows) {
    try {
      await del(row.pathname);
      await dbRun('DELETE FROM contact_files WHERE id=?', [row.id]);
    } catch (error) { console.error('[contact] an unused attachment could not be deleted:', error instanceof Error ? error.message : error); }
  }
}

function field(value: unknown, label: string, max: number, required = true) {
  const clean = typeof value === 'string' ? value.trim() : '';
  if (required && !clean) throw new ApiError(`${label} is required.`, 400);
  if (clean.length > max) throw new ApiError(`${label} can be up to ${max.toLocaleString('en-US')} characters.`, 400);
  return clean;
}

function webAddress(value: unknown) {
  const clean = field(value, 'The link', 1000, false);
  if (!clean) return '';
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(clean) ? clean : `https://${clean}`);
    if (['http:', 'https:'].includes(url.protocol) && url.hostname.includes('.')) return url.href;
  } catch { /* not an address: refused below */ }
  throw new ApiError('Enter a full web address, such as https://example.com.', 400);
}

export const isAnonymousLead = (data: Record<string, unknown>) => data.kind === 'lead' && data.anonymous === true;

/** Stores one message. `userId` is ignored for an anonymous lead, and so is any name, email or handle sent with it. */
export async function submitContact(data: Record<string, unknown>, userId: number | null) {
  const kind = data.kind as ContactKind;
  if (kind !== 'contact' && kind !== 'lead') throw new ApiError('Choose what this is about.', 400);
  const anonymous = isAnonymousLead(data);
  const category = (kind === 'contact' ? 'support' : data.category) as ContactCategory;
  if (kind === 'lead' && !Object.hasOwn(LEAD_CATEGORIES, String(category))) throw new ApiError('Choose a category.', 400);
  const headline = field(data.headline, kind === 'lead' ? 'A headline' : 'A subject', HEADLINE_MAX);
  const details = field(data.details, kind === 'lead' ? 'The story' : 'Your message', DETAILS_MAX);
  const link = webAddress(data.link);
  const name = anonymous ? null : field(data.name, 'Your name', 120);
  const email = anonymous ? null : field(data.email, 'Your email', 254);
  const handle = anonymous ? null : field(data.handle, 'Your username', 64, false).replace(/^@/, '');
  if (email !== null && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new ApiError('Enter a valid email address.', 400);
  await ensureTables();
  let file: StoredFile | null = null;
  if (data.file) {
    file = await unusedAttachment('id', String(data.file)) ?? null;
    if (!file) throw new ApiError('That attachment is no longer available. Choose the file again.', 409);
    const stored = await head(file.pathname).catch(() => null);
    if (!stored || stored.size < 1) throw new ApiError('The file did not finish uploading. Try again.', 409);
    await refuseLocation(file, stored.size);
  }
  await dbInsert('INSERT INTO contact_messages(kind,category,headline,details,link,anonymous,user_id,name,email,handle,file_id,created) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',
    [kind, category, headline, details, link, dbBool(anonymous), anonymous ? null : userId, name, email, handle, file?.id ?? null, anonymous ? today() : seconds()]);
}

const DESK_PAGE = 20;

/** One page of the Street Committee Desk, newest first, with how many messages each status holds. */
export async function readDesk(status: ContactStatus | null, kind: ContactKind | null, before = 0): Promise<DeskPage> {
  await ensureTables();
  const where = ['1=1'];
  const params: unknown[] = [];
  if (status) { where.push('m.status=?'); params.push(status); }
  if (kind) { where.push('m.kind=?'); params.push(kind); }
  if (before) { where.push('m.id<?'); params.push(before); }
  const [rows, totals] = await Promise.all([
    dbAll<DbRow>(`SELECT m.*,u.handle AS member,f.mime AS file_mime,f.bytes AS file_bytes FROM contact_messages m LEFT JOIN users u ON u.id=m.user_id LEFT JOIN contact_files f ON f.id=m.file_id WHERE ${where.join(' AND ')} ORDER BY m.id DESC LIMIT ?`, [...params, DESK_PAGE + 1]),
    dbAll<{ status: ContactStatus; count: number }>(`SELECT status,COUNT(*) AS count FROM contact_messages${kind ? ' WHERE kind=?' : ''} GROUP BY status`, kind ? [kind] : [])
  ]);
  const counts = Object.fromEntries(Object.keys(CONTACT_STATUSES).map(key => [key, Number(totals.find(row => row.status === key)?.count || 0)])) as Record<ContactStatus, number>;
  return {
    items: rows.slice(0, DESK_PAGE).map(row => ({
      id: Number(row.id), kind: row.kind as ContactKind, category: (Object.hasOwn(CONTACT_CATEGORIES, String(row.category)) ? row.category : 'support') as ContactCategory,
      headline: String(row.headline), details: String(row.details), link: String(row.link || ''), anonymous: Boolean(row.anonymous),
      name: String(row.name || ''), email: String(row.email || ''), handle: String(row.handle || ''), member: row.member ? String(row.member) : null,
      file: row.file_mime ? { mime: String(row.file_mime), bytes: Number(row.file_bytes) } : null, status: row.status as ContactStatus, created: Number(row.created)
    })),
    next: rows.length > DESK_PAGE ? Number(rows[DESK_PAGE - 1].id) : null,
    counts
  };
}

export async function setDeskStatus(id: number, status: ContactStatus) {
  await ensureTables();
  if (!await dbGet('SELECT 1 AS ok FROM contact_messages WHERE id=?', [id])) throw new ApiError('That message is no longer available.', 404);
  await dbRun('UPDATE contact_messages SET status=? WHERE id=?', [status, id]);
}

/** A short-lived link to a message's attachment in the private file store. */
export async function deskFileLink(id: number) {
  await ensureTables();
  const file = await dbGet<{ pathname: string }>('SELECT f.pathname FROM contact_messages m JOIN contact_files f ON f.id=m.file_id WHERE m.id=?', [id]);
  if (!file) throw new ApiError('That attachment is no longer available.', 404);
  return storedFileLink(file.pathname);
}
