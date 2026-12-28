import { NextResponse } from 'next/server';
import { currentUser } from '@/lib/auth';
import { ApiError, authRequired, handleError, readJson, text } from '@/lib/http';
import { expiredPlatformAccessCookie, isPlatformAdmin, platformAccessCookie, platformStatus } from '@/lib/platform-admin';
import { checkPlatformCode, newAuthenticator, recoveryCodesLeft, replaceRecoveryCodes, requirePassword, saveAuthenticator, sendContactCode } from '@/lib/platform-two-step';
import { enforceAuthRateLimit } from '@/lib/rate-limit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const NO_STORE = { 'Cache-Control': 'no-store' };

async function administrator(request: Request) {
  const user = authRequired(await currentUser(request));
  if (!isPlatformAdmin(user)) throw new ApiError('Only the Platform Administrator can do this.', 403);
  return user;
}

export async function GET(request: Request) {
  try {
    const user = await administrator(request);
    return NextResponse.json({ status: await platformStatus(request, user), recoveryCodesLeft: await recoveryCodesLeft(user) }, { headers: NO_STORE });
  } catch (error) { return handleError(error); }
}

/** start emails a code and save registers an authenticator with it, codes makes new recovery codes, unlock takes a code, lock ends access here. */
export async function POST(request: Request) {
  try {
    const user = await administrator(request);
    const data = await readJson(request);
    const action = text(data.action, 'action', 20);
    if (action === 'lock') return NextResponse.json({ status: 'verify' }, { headers: { ...NO_STORE, 'Set-Cookie': expiredPlatformAccessCookie() } });
    enforceAuthRateLimit(request, `platform-${action === 'unlock' ? 'unlock' : 'setup'}`, String(user.id), action === 'unlock' ? 5 : 10);

    if (action === 'unlock') {
      const secret = await checkPlatformCode(user, text(data.code, 'code', 12).replace(/\s/g, ''));
      return NextResponse.json({ status: 'verified', recoveryCodesLeft: await recoveryCodesLeft(user) }, { headers: { ...NO_STORE, 'Set-Cookie': platformAccessCookie(user, secret) } });
    }

    if (!['start', 'save', 'codes'].includes(action)) throw new ApiError('Unknown action.', 400);
    // Replacing a working authenticator takes that authenticator, or a recovery code. The password alone is not enough.
    const status = await platformStatus(request, user);
    if (status === 'verify' || (status === 'setup' && action === 'codes')) throw new ApiError('Enter a two-step code first.', 403);
    requirePassword(user, text(data.password, 'password', 128));
    if (action === 'start') return NextResponse.json({ ...newAuthenticator(user), sentTo: await sendContactCode(user) }, { headers: NO_STORE });
    if (action === 'codes') return NextResponse.json({ status: 'verified', recoveryCodes: await replaceRecoveryCodes(user) }, { headers: NO_STORE });
    const secret = text(data.secret, 'secret', 32);
    const recoveryCodes = await saveAuthenticator(user, secret, text(data.code, 'code', 12).replace(/\s/g, ''), text(data.contact_code, 'contact_code', 12).replace(/\s/g, ''));
    return NextResponse.json({ status: 'verified', recoveryCodes }, { headers: { ...NO_STORE, 'Set-Cookie': platformAccessCookie(user, secret) } });
  } catch (error) { return handleError(error); }
}
