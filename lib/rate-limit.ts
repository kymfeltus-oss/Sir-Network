import crypto from 'node:crypto';
import { ApiError } from '@/lib/http';

type Bucket = { count: number; startedAt: number; blockedUntil: number };

const buckets = new Map<string, Bucket>();
const DEFAULT_WINDOW_MS = 10 * 60 * 1000;

function ipAddress(request: Request) {
  return String(request.headers.get('x-forwarded-for') || request.headers.get('x-real-ip') || '').split(',')[0].trim().slice(0, 120) || 'unknown-ip';
}

function normalizeIdentifier(identifier: string) {
  return identifier.trim().toLowerCase().replace(/\s+/g, ' ').slice(0, 254) || 'unknown-account';
}

function check(key: string, limit: number, windowMs: number, event: { scope: string; ip: string; identifier: string }) {
  const at = Date.now();
  const current = buckets.get(key);
  if (!current || at - current.startedAt >= windowMs) {
    buckets.set(key, { count: 1, startedAt: at, blockedUntil: 0 });
    return;
  }
  if (current.blockedUntil > at) {
    console.warn('[security-rate-limit]', JSON.stringify({ ...event, identifierHash: crypto.createHash('sha256').update(event.identifier).digest('hex').slice(0, 16), reason: 'blocked', at }));
    throw new ApiError('Too many attempts. Please wait a moment and try again.', 429);
  }
  current.count += 1;
  if (current.count > limit) {
    const overages = Math.max(0, Math.floor(current.count / Math.max(limit, 1)) - 1);
    current.blockedUntil = at + Math.min(15 * 60 * 1000, windowMs * Math.max(1, 2 ** Math.min(overages, 4)));
    console.warn('[security-rate-limit]', JSON.stringify({ ...event, identifierHash: crypto.createHash('sha256').update(event.identifier).digest('hex').slice(0, 16), reason: 'threshold', at }));
    throw new ApiError('Too many attempts. Please wait a moment and try again.', 429);
  }
}

/** Applies the same limit to the request IP and the normalized account identifier. */
export function enforceAuthRateLimit(request: Request, scope: string, identifier: string, limit: number, windowMs = DEFAULT_WINDOW_MS) {
  const ip = ipAddress(request);
  const normalized = normalizeIdentifier(identifier);
  check(`${scope}:ip:${ip}`, limit, windowMs, { scope, ip, identifier: normalized });
  check(`${scope}:account:${normalized}`, limit, windowMs, { scope, ip, identifier: normalized });
}

export function clearAuthRateLimit(request: Request, scope: string, identifier: string) {
  buckets.delete(`${scope}:ip:${ipAddress(request)}`);
  buckets.delete(`${scope}:account:${normalizeIdentifier(identifier)}`);
}
