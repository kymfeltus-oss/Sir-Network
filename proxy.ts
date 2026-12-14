import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';

const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export function proxy(request: NextRequest) {
  const response = NextResponse.next();
  const path = request.nextUrl.pathname;

  response.headers.set('X-Content-Type-Options', 'nosniff');
  response.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  response.headers.set('X-Frame-Options', 'DENY');
  response.headers.set('Content-Security-Policy', "default-src 'self'; script-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; media-src 'self' https: blob:; connect-src 'self' https://stream.mux.com https://*.mux.com; frame-ancestors 'none'; object-src 'none'; base-uri 'self'; form-action 'self'");

  if (path.startsWith('/api/')) {
    response.headers.set('Cache-Control', 'no-store');
    if (MUTATING_METHODS.has(request.method)) {
      const origin = request.headers.get('origin');
      // nextUrl normalizes 127.0.0.1 to localhost, so also accept the origin the browser actually used (Host header).
      const host = request.headers.get('host');
      const allowed = process.env.SIR_ORIGIN ? [process.env.SIR_ORIGIN] : [request.nextUrl.origin, host ? `${request.nextUrl.protocol}//${host}` : ''];
      if (origin && !allowed.includes(origin)) return NextResponse.json({ detail: 'Origin not allowed' }, { status: 403 });
    }
  } else response.headers.set('Cache-Control', 'no-cache');

  if (process.env.SIR_SECURE_COOKIE === '1' || process.env.VERCEL === '1') response.headers.set('Strict-Transport-Security', 'max-age=31536000');
  return response;
}

export const config = { matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'] };
