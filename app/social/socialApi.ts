export class SocialRequestError extends Error {
  constructor(message: string, readonly status: number, readonly endpoint: string) {
    super(message);
    this.name = 'SocialRequestError';
  }
}

export async function api<T = any>(url: string, init: RequestInit = {}) {
  let response: Response;
  try {
    response = await fetch(url, { credentials: 'include', ...init, headers: { ...(init.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }), ...(init.headers || {}) } });
  } catch (cause) {
    console.error(`[social] network failure: ${url}`, cause);
    throw new SocialRequestError(`Network error: ${cause instanceof Error ? cause.message : 'Network request failed.'}`, 0, url);
  }
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message = String(payload.error || payload.detail || `Request failed (${response.status}).`);
    console.error(`[social] HTTP ${response.status}: ${url}`, { status: response.status, message });
    throw new SocialRequestError(message, response.status, url);
  }
  return payload as T;
}

export const post = <T = any>(url: string, body: unknown = {}, method = 'POST') => api<T>(url, { method, body: JSON.stringify(body) });
