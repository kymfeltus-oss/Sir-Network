import { NextResponse } from 'next/server';
import { hashPassword, isReservedHandle, now, userOutput } from '@/lib/auth';
import { dbTransaction, ensureDatabaseSchema, dbGet, dbRun } from '@/lib/db';
import { ApiError, handleError, readJson, text } from '@/lib/http';
import { issueEmailVerification, requireEmailVerificationDelivery } from '@/lib/email-verification';
import { savePrivacyChoices } from '@/lib/privacy';

export const runtime = 'nodejs';

export async function POST(request: Request) {
  try {
    const data = await readJson(request);
    const email = text(data.email, 'email', 254).toLowerCase();
    const handle = text(data.handle, 'handle', 30).toLowerCase();
    const name = text(data.name, 'name', 80);
    const password = text(data.password, 'password', 128);
    if (data.termsAccepted !== true) throw new Error('You must accept the Terms of Service to create an account.');
    if (data.privacyAcknowledged !== true) throw new Error('Please acknowledge the Privacy Policy before continuing.');
    const birthDate = text(data.birthDate, 'birthDate', 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(birthDate)) throw new Error('A valid birthday is required.');
    const parsedBirthDate = new Date(`${birthDate}T00:00:00.000Z`);
    if (Number.isNaN(parsedBirthDate.getTime()) || parsedBirthDate.toISOString().slice(0, 10) !== birthDate) throw new Error('A valid birthday is required.');
    const today = new Date();
    let age = today.getUTCFullYear() - parsedBirthDate.getUTCFullYear();
    const birthdayPassed = today.getUTCMonth() > parsedBirthDate.getUTCMonth() || (today.getUTCMonth() === parsedBirthDate.getUTCMonth() && today.getUTCDate() >= parsedBirthDate.getUTCDate());
    if (!birthdayPassed) age -= 1;
    if (age < 13) throw new Error('You must be at least 13 to create a SIR. NETWORK account.');
    if (!/^\S+@\S+\.\S+$/.test(email) || !/^[a-z0-9_]{3,30}$/.test(handle) || password.length < 8) {
      throw new Error('Valid email, handle (3–30 letters/numbers/underscore) and 8-character password required.');
    }
    if (isReservedHandle(handle)) throw new Error('That handle is reserved. Choose another handle.');
    requireEmailVerificationDelivery();
    await ensureDatabaseSchema();
    if (await dbGet('SELECT 1 AS ok FROM users WHERE email=? OR handle=?', [email, handle])) throw new Error('Email or username already registered.');
    const result = await dbTransaction(async () => {
      await dbRun('INSERT INTO users(email,handle,name,password,created,birth_year) VALUES(?,?,?,?,?,?)', [email, handle, name, hashPassword(password), now(), parsedBirthDate.getUTCFullYear()]);
      const user = await dbGet<any>('SELECT * FROM users WHERE email=?', [email]);
      if (!user) throw new Error('Registration could not be completed.');
      await savePrivacyChoices(Number(user.id), {
        termsAccepted: data.termsAccepted === true,
        privacyAcknowledged: data.privacyAcknowledged === true,
        personalizedRecommendations: data.personalizedRecommendations === true,
        personalizedAds: data.personalizedAds === true,
        marketingEmails: data.marketingEmails === true,
        partnerSharing: data.partnerSharing === true
      });
      return { user };
    });
    try {
      await issueEmailVerification(Number(result.user.id), String(result.user.email), String(result.user.name), request);
    } catch (error) {
      if (error instanceof ApiError) return NextResponse.json({ verificationRequired: true, email: String(result.user.email), detail: 'Your account was created, but the verification email could not be delivered. Use resend after email delivery is restored.' }, { status: error.status, headers: { 'Cache-Control': 'no-store' } });
      throw error;
    }
    return NextResponse.json({ verificationRequired: true, email: String(result.user.email), user: userOutput(result.user) }, { status: 201, headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return handleError(error);
  }
}
