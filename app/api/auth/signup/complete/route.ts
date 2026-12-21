import { NextResponse } from 'next/server';
import { handleError, readJson, text } from '@/lib/http';
import { completeSignup } from '@/lib/signup';
import { refreshCookieForUser } from '@/lib/session-security';

export const runtime = 'nodejs';

export async function POST(request: Request) {
  try {
    const data = await readJson(request);
    const result = await completeSignup(text(data.draftId, 'draftId', 80), {
      name: text(data.name, 'name', 80),
      username: text(data.username, 'username', 30),
      birthDate: text(data.birthDate, 'birthDate', 10),
      termsAccepted: data.termsAccepted === true,
      privacyAcknowledged: data.privacyAcknowledged === true,
      personalizedRecommendations: data.personalizedRecommendations !== false,
      personalizedAds: data.personalizedAds === true,
      marketingEmails: data.marketingEmails === true,
      partnerSharing: data.partnerSharing === true
    });
    const response = NextResponse.json({ user: result.user, needsSaveLoginInfo: true }, { status: 201, headers: { 'Set-Cookie': result.session, 'Cache-Control': 'no-store' } });
    response.headers.append('Set-Cookie', await refreshCookieForUser(Number(result.user?.id), request));
    return response;
  } catch (error) {
    return handleError(error);
  }
}
