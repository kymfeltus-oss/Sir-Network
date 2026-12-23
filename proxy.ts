import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { livekitUrl } from '@/lib/live/livekit-url';

const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

// React's development build uses eval() for debugging (e.g. reconstructing server error stacks), so
// 'unsafe-eval' is added to script-src only outside production. NODE_ENV is fixed at build time:
// `next build` / `next start` compile this file with NODE_ENV=production, so the production policy never
// contains 'unsafe-eval'.
const IS_PRODUCTION = process.env.NODE_ENV === 'production';

// Wearable gifts track the streamer's face in the browser with MediaPipe (app/live/overlay/faceTracker.ts): its WASM
// loader script comes from cdn.jsdelivr.net (already a script source), the WASM binary is fetched from there and the
// face model from storage.googleapis.com (connect-src), and 'wasm-unsafe-eval' allows compiling WebAssembly only;
// JavaScript eval stays blocked in production.
// Saved lives upload from the owner's browser straight to the Vercel Blob API (connect-src).
// The camera page joins a LiveKit room to reach YouTube and the other platforms; LiveKit Cloud picks a server near it.
function livekitSources() {
  const url = livekitUrl();
  if (!url) return '';
  const { protocol, host } = new URL(url);
  const name = host.endsWith('.livekit.cloud') ? '*.livekit.cloud' : host;
  return ` ${protocol}//${name} ${protocol.replace('ws', 'http')}//${name}`;
}

function contentSecurityPolicy(production: boolean) {
  const scriptSrc = ["'self'", "'unsafe-inline'", "'wasm-unsafe-eval'", 'https://cdn.jsdelivr.net', ...(production ? [] : ["'unsafe-eval'"])];
  return [
    "default-src 'self'",
    `script-src ${scriptSrc.join(' ')}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: https:",
    "media-src 'self' https: blob:",
    "connect-src 'self' https://stream.mux.com https://*.mux.com https://cdn.jsdelivr.net https://storage.googleapis.com https://vercel.com/api/blob https://vercel.com/api/blob/" + livekitSources(),
    "frame-src 'self' https://youtube.com https://www.youtube.com https://youtube-nocookie.com",
    "frame-ancestors 'none'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'"
  ].join('; ');
}

const CONTENT_SECURITY_POLICY = contentSecurityPolicy(IS_PRODUCTION);

export function proxy(request: NextRequest) {
  const response = NextResponse.next();
  const path = request.nextUrl.pathname;

  response.headers.set('X-Content-Type-Options', 'nosniff');
  response.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  response.headers.set('X-Frame-Options', 'DENY');
  // Own browsing-context group: no page opens a popup it scripts (new tabs are rel="noopener", Stripe is a redirect).
  response.headers.set('Cross-Origin-Opener-Policy', 'same-origin');
  response.headers.set('Content-Security-Policy', CONTENT_SECURITY_POLICY);

  if (path.startsWith('/api/')) {
    // Studio pictures are the same for everyone, and that route sets how long their links may be shared.
    if (!path.startsWith('/api/live/graphics/')) response.headers.set('Cache-Control', 'no-store');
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
