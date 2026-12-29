import { NextResponse } from 'next/server';
import { isObjectionable, OBJECTIONABLE_MESSAGE } from './content-filter';
import { DatabaseUnavailableError } from './db';

export class ApiError extends Error {
  readonly status: number;

  constructor(message: string, status = 400) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

export function jsonError(detail: string, status = 400) {
  return NextResponse.json({ detail }, { status });
}

export async function readJson(request: Request) {
  const contentType = request.headers.get('content-type') || '';
  if (!contentType.toLowerCase().includes('application/json')) throw new Error('JSON required');
  try {
    const body = await request.json();
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('JSON object required');
    return body as Record<string, unknown>;
  } catch (error) {
    if (error instanceof Error && error.message === 'JSON required') throw error;
    throw new Error('Invalid JSON');
  }
}

/** Refuses the text before anything is saved. The person is told why; the words are not kept or logged. */
export function refuseObjectionable(...values: unknown[]) {
  if (values.some((value) => typeof value === 'string' && value !== '' && isObjectionable(value))) throw new ApiError(OBJECTIONABLE_MESSAGE, 422);
}

/** Words other people see. Not passwords, codes or searches, nor the reason for a report, which may quote what was said. */
const SEEN_BY_OTHERS = new Set(['title', 'body', 'name', 'bio', 'display_name', 'handle', 'username', 'pronouns', 'category', 'interests', 'location', 'description']);

export function text(value: unknown, field: string, max: number, required = true) {
  if (typeof value !== 'string') throw new Error(`${field} must be text`);
  const clean = value.trim();
  if ((required && !clean) || clean.length > max) throw new Error(`${field}: invalid length (max ${max})`);
  if (SEEN_BY_OTHERS.has(field)) refuseObjectionable(clean);
  return clean;
}

export function bool(value: unknown, field: string) {
  if (typeof value !== 'boolean') throw new Error(`${field} must be boolean.`);
  return value;
}

export function integer(value: unknown, field: string, minimum = 0, maximum = 100_000_000) {
  if (!Number.isInteger(value) || Number(value) < minimum || Number(value) > maximum) throw new Error(`Invalid ${field}`);
  return Number(value);
}

export type PageParams = { before: number; limit: number };

/** Strict cursor/limit parsing for public list endpoints. */
export function pageParams(request: Request, defaultLimit = 20, maximum = 50): PageParams {
  const params = new URL(request.url).searchParams;
  const rawBefore = params.get('before') ?? params.get('offset');
  const rawLimit = params.get('limit');
  const before = rawBefore === null ? 0 : parsePageInteger(rawBefore, 'cursor', 0);
  const limit = rawLimit === null ? defaultLimit : parsePageInteger(rawLimit, 'limit', 1);
  if (limit < 1 || limit > maximum) throw new ApiError(`limit must be between 1 and ${maximum}.`, 400);
  return { before, limit };
}

function parsePageInteger(value: string, field: string, minimum: number) {
  if (!/^\d+$/.test(value)) throw new ApiError(`Invalid ${field}.`, 400);
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < minimum) throw new ApiError(`Invalid ${field}.`, 400);
  return parsed;
}

export function safeUrl(value: unknown) {
  const clean = typeof value === 'string' ? value.trim() : '';
  if (clean && (!clean.startsWith('https://') || !new URL(clean).hostname)) throw new Error('Use an HTTPS URL.');
  return clean;
}

export function handleError(error: unknown) {
  if (error instanceof ApiError) return jsonError(error.message, error.status);
  if (error instanceof DatabaseUnavailableError) return jsonError('Service temporarily unavailable.', 503);
  if (isDatabaseFailure(error)) return jsonError('Service temporarily unavailable.', 503);
  if (isDatabaseConflict(error)) return jsonError('Conflict.', 409);
  const message = error instanceof Error ? error.message : 'Request failed.';
  if (message === 'JSON required' || message === 'JSON object required' || message === 'Invalid JSON') return jsonError(message, 415);
  if (message === 'Authentication required') return jsonError('Sign in to continue.', 401);
  if (message === 'Production database is not configured.' || message.startsWith('Production database is not configured.')) return jsonError(message, 503);
  if (message === 'Email or username already registered.') return jsonError(message, 409);
  if (message === 'Invalid credentials.') return jsonError(message, 401);
  if (/unavailable|not found|does not exist|conversation unavailable/i.test(message)) return jsonError(message, 404);
  if (/only the owner|permission|forbidden|moderator-enforced|blocked/i.test(message)) return jsonError(message, 403);
  if (/already|conflict|duplicate|unique/i.test(message)) return jsonError(message, 409);
  // Never send driver details, SQL, stack fragments, or secret-bearing errors to clients.
  if (/\b(select|insert|update|delete|from|where|postgres|sqlite|password|secret|token|connection|constraint|relation|column)\b|\n|\r/i.test(message)) return jsonError('Request failed.', 400);
  return jsonError(message || 'Request failed.', 400);
}

function isDatabaseFailure(error: unknown) {
  const candidate = error as { code?: unknown; errno?: unknown; name?: unknown };
  const code = String(candidate?.code || candidate?.errno || '');
  const name = String(candidate?.name || '');
  return /^(08|53|57P|57F|40001|40P01)/.test(code)
    || ['ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'ENOTFOUND', 'EHOSTUNREACH'].includes(code)
    || /database|postgres|sqlite/i.test(name) && /unavailable|connection|timeout/i.test(String(error));
}

function isDatabaseConflict(error: unknown) {
  const message = String(error instanceof Error ? error.message : error);
  return /unique constraint|duplicate key|violates unique/i.test(message);
}

export function authRequired<T>(value: T | null): T {
  if (!value) throw new Error('Authentication required');
  return value;
}

export function isProductionDatabaseConfigured() {
  return Boolean(process.env.DATABASE_URL || process.env.DATABASE_URL_DATABASE_URL || process.env.DATABASE_URL_POSTGRES_URL || process.env.POSTGRES_URL);
}
