import { NextResponse } from 'next/server';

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

export function text(value: unknown, field: string, max: number, required = true) {
  if (typeof value !== 'string') throw new Error(`${field} must be text`);
  const clean = value.trim();
  if ((required && !clean) || clean.length > max) throw new Error(`${field}: invalid length (max ${max})`);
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

export function safeUrl(value: unknown) {
  const clean = typeof value === 'string' ? value.trim() : '';
  if (clean && (!clean.startsWith('https://') || !new URL(clean).hostname)) throw new Error('Use an HTTPS URL.');
  return clean;
}

export function handleError(error: unknown) {
  const message = error instanceof Error ? error.message : 'Request failed.';
  if (message === 'JSON required' || message === 'JSON object required' || message === 'Invalid JSON') return jsonError(message, 415);
  if (message === 'Authentication required') return jsonError('Sign in to continue.', 401);
  if (message === 'Production database is not configured.' || message.startsWith('Production database is not configured.')) return jsonError(message, 503);
  if (message === 'Email or username already registered.') return jsonError(message, 409);
  if (message === 'Invalid credentials.') return jsonError(message, 401);
  return jsonError(message, 400);
}

export function authRequired<T>(value: T | null): T {
  if (!value) throw new Error('Authentication required');
  return value;
}

export function isProductionDatabaseConfigured() {
  return Boolean(process.env.DATABASE_URL || process.env.DATABASE_URL_DATABASE_URL || process.env.DATABASE_URL_POSTGRES_URL || process.env.POSTGRES_URL);
}
