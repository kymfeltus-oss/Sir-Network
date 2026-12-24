'use client';

import { FormEvent, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useSirSession } from '../_sir/session';
import LegalLinks from '../_sir/LegalLinks';
import { SiteFooter, SiteHeader, SiteNav } from '../_sir/SiteShell';
import RecoveryFlow from './RecoveryFlow';
import SignupWizard from './SignupWizard';
import SocialProfileSetupWizard from './SocialProfileSetupWizard';
import AccountCenter from './AccountCenter';
import styles from './AccountAccess.module.css';

type Mode = 'login' | 'register' | 'onboarding' | 'verify' | 'recover' | 'settings';
type TrustedProfile = { id: number; handle: string; name: string; avatar_url?: string };
type LoginChallenge = { challengeId: string; channel: string; methods: string[]; maskedContact?: string };

const MAX_BIRTH_DATE = new Date().toISOString().slice(0, 10);

export default function AccountAccess() {
  const router = useRouter();
  const params = useSearchParams();
  const session = useSirSession();
  // The address decides which screen shows, so links and redirects between account screens always take effect.
  const mode: Mode = params.get('mode') === 'register' ? 'register' : params.get('mode') === 'onboarding' ? 'onboarding' : params.get('mode') === 'verify' ? 'verify' : params.get('mode') === 'recover' ? 'recover' : params.get('mode') === 'settings' ? 'settings' : 'login';
  const returnTo = params.get('returnTo')?.startsWith('/') ? params.get('returnTo') as string : '/social';
  const [shownMode, setShownMode] = useState<Mode>(mode);
  const [name, setName] = useState('');
  const [handle, setHandle] = useState('');
  const [email, setEmail] = useState('');
  const [loginIdentifier, setLoginIdentifier] = useState(params.get('contact') || '');
  const [trustedProfiles, setTrustedProfiles] = useState<TrustedProfile[]>([]);
  const [loginChallenge, setLoginChallenge] = useState<LoginChallenge | null>(null);
  const [challengeCode, setChallengeCode] = useState('');
  const [challengeMethod, setChallengeMethod] = useState('email');
  const [trustDevice, setTrustDevice] = useState(false);
  const [loginMessage, setLoginMessage] = useState('');
  const [password, setPassword] = useState('');
  const [birthDate, setBirthDate] = useState('');
  const [bio, setBio] = useState('');
  const [website, setWebsite] = useState('');
  const [interests, setInterests] = useState('');
  const [accountRole, setAccountRole] = useState<'member' | 'creator'>('member');
  const [verificationEmail, setVerificationEmail] = useState(params.get('email') || '');
  const [verificationMessage, setVerificationMessage] = useState('');
  const [verificationAttempted, setVerificationAttempted] = useState(false);
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [personalizedRecommendations, setPersonalizedRecommendations] = useState(true);
  const [personalizedAds, setPersonalizedAds] = useState(false);
  const [marketingEmails, setMarketingEmails] = useState(false);
  const [partnerSharing, setPartnerSharing] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  if (mode !== shownMode) {
    setShownMode(mode);
    setError('');
    if (mode === 'login' && params.get('contact')) setLoginIdentifier(params.get('contact') as string);
  }
  const isLogin = mode === 'login';
  const isOnboarding = mode === 'onboarding';
  const isVerify = mode === 'verify';

  const verificationToken = params.get('token') || '';

  useEffect(() => {
    if (isOnboarding && session.user) {
      setName(session.user.name || '');
    }
  }, [isOnboarding, session.user]);

  useEffect(() => {
    if (!isLogin) {
      setTrustedProfiles([]);
      return;
    }
    let cancelled = false;
    void fetch('/api/auth/trusted-device', { credentials: 'include', cache: 'no-store' })
      .then(response => response.json().catch(() => ({})))
      .then(body => { if (!cancelled) setTrustedProfiles(Array.isArray(body.profiles) ? body.profiles : body.available && body.user ? [body.user] : []); })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, [isLogin]);

  useEffect(() => {
    if (!isVerify || !verificationToken || verificationAttempted) return;
    setVerificationAttempted(true);
    setVerificationMessage('Verifying your email…');
    void fetch('/api/auth/verify-email', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: verificationToken })
    }).then(async response => {
      const body = await response.json().catch(() => ({})) as { error?: string; detail?: string };
      if (!response.ok) throw new Error(body.error || body.detail || 'That verification link is invalid or expired.');
      setVerificationMessage('Email verified. Continue setting up your profile.');
      router.replace(`/account?mode=onboarding&returnTo=${encodeURIComponent(returnTo)}`);
    }).catch(cause => {
      setVerificationMessage('');
      setError(cause instanceof Error ? cause.message : 'Email verification failed.');
    });
  }, [isVerify, verificationAttempted, verificationToken, returnTo, router]);

  if (mode === 'register') return <SignupWizard returnTo={returnTo} initialContactType={params.get('contactType') === 'phone' ? 'phone' : 'email'} initialContact={params.get('contact') || ''} />;
  if (mode === 'recover') return <RecoveryFlow returnTo={returnTo} initialContactType="identifier" initialContact={params.get('contact') || ''} />;
  if (mode === 'onboarding') return <SocialProfileSetupWizard returnTo={returnTo} />;
  if (mode === 'settings') return <AccountCenter returnTo={returnTo} />;

  const openMode = (next: 'login' | 'register') => router.push(`/account?mode=${next}&returnTo=${encodeURIComponent(returnTo)}`);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      if (isVerify) {
        const response = await fetch('/api/auth/verify-email/resend', {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: verificationEmail })
        });
        const body = await response.json().catch(() => ({})) as { error?: string; detail?: string };
        if (!response.ok) throw new Error(body.error || body.detail || `Verification request failed (${response.status}).`);
        setVerificationMessage('If that account exists, a new verification email has been sent.');
        return;
      }
      if (isLogin && loginChallenge) {
        const response = await fetch('/api/auth/login/2fa', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ challengeId: loginChallenge.challengeId, code: challengeCode, method: challengeMethod, trustDevice }) });
        const body = await response.json().catch(() => ({})) as { error?: string; detail?: string };
        if (!response.ok) throw new Error(body.error || body.detail || `Security check failed (${response.status}).`);
        router.replace(returnTo);
        router.refresh();
        return;
      }
      const response = await fetch(isLogin ? '/api/login' : isOnboarding ? '/api/users/me/onboarding' : '/api/register', {
        method: isOnboarding ? 'PATCH' : 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(isOnboarding
          ? { display_name: name, bio, website_url: website, interests: interests.split(',').map(item => item.trim()).filter(Boolean), role: accountRole, complete: true }
          : isLogin
          ? { identifier: loginIdentifier, password }
          : {
              name,
              handle,
              email,
              password,
              birthDate,
              termsAccepted,
              privacyAcknowledged: termsAccepted,
              personalizedRecommendations,
              personalizedAds,
              marketingEmails,
              partnerSharing
            })
      });
      const body = await response.json().catch(() => ({})) as { error?: string; detail?: string; verificationRequired?: boolean; email?: string; twoFactorRequired?: boolean; challengeId?: string; channel?: string; methods?: string[]; maskedContact?: string };
      if (!response.ok && body.verificationRequired) {
        setVerificationEmail(body.email || loginIdentifier);
        setVerificationMessage('Please verify your email before signing in.');
        router.replace(`/account?mode=verify&returnTo=${encodeURIComponent(returnTo)}`);
        return;
      }
      if (!response.ok) throw new Error(body.error || body.detail || `Account request failed (${response.status}).`);
      if (isLogin && body.twoFactorRequired && body.challengeId) {
        const challenge = { challengeId: body.challengeId, channel: body.channel || body.methods?.[0] || 'email', methods: body.methods || [], maskedContact: body.maskedContact };
        setLoginChallenge(challenge);
        setChallengeMethod(challenge.channel);
        setChallengeCode('');
        setLoginMessage(challenge.channel === 'totp' ? 'Enter the code from your Authenticator app.' : challenge.channel === 'backup_code' ? 'Enter one of your 8 digit recovery codes.' : `We sent a security code to ${challenge.maskedContact || 'your verified contact'}.`);
        return;
      }
      router.replace(returnTo);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Account request failed.');
    } finally {
      setBusy(false);
    }
  };

  const useSavedLogin = async (userId?: number) => {
    setBusy(true);
    setError('');
    try {
      const response = await fetch('/api/auth/trusted-device', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'sign-in', userId }) });
      const body = await response.json().catch(() => ({})) as { error?: string };
      if (!response.ok) throw new Error(body.error || `Saved login failed (${response.status}).`);
      router.replace(returnTo);
      router.refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Saved login failed.');
      setTrustedProfiles(current => current.filter(profile => profile.id !== userId));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={styles.page}>
      <SiteHeader session={session} returnTo={returnTo} />
      <main className={styles.wrap} id="main" tabIndex={-1}>
        <div className={styles.shell}>
          <div className={styles.topline}><span><b aria-hidden="true" /> SIR. NETWORK / ACCOUNT</span><Link href="/social?view=feed">← The Social Strip</Link></div>
          <section className={styles.grid} aria-labelledby="account-title">
            <div className={styles.art}>
              <span className={styles.micro}>CULTURE IN MOTION / YOUR INVITATION</span>
              <h1 id="account-title">{isLogin ? <>Welcome<br />back</> : isOnboarding ? <>Shape<br />your space</> : isVerify ? <>Check<br />your inbox</> : <>Make<br />your mark</>}<span className="sir-dot">.</span></h1>
              <p>{isLogin ? 'Your world is waiting.' : isOnboarding ? 'Tell SIR. NETWORK what you want to discover.' : isVerify ? 'One real email. One verified account.' : 'One account. Independent voices. Endless possibilities.'}</p>
              <div className={styles.mark} aria-hidden="true">SIR<span className="sir-dot">.</span><small>NETWORK</small></div>
            </div>
            <div className={styles.formPanel}>
              <span className={styles.micro}>{isLogin ? 'MEMBER SIGN IN' : isOnboarding ? 'PERSONALIZE YOUR EXPERIENCE' : isVerify ? 'EMAIL VERIFICATION' : 'CREATE YOUR ACCOUNT'}</span>
              <h2>{isLogin ? 'Sign in' : isOnboarding ? 'Set up your profile' : isVerify ? 'Verify your email' : 'Join the network'}<span className="sir-dot">.</span></h2>
              {isLogin && trustedProfiles.length ? <div className={styles.trustedCard}>
                <strong>Saved profiles on this device</strong>
                <div className={styles.savedProfiles}>{trustedProfiles.map(profile => <button className={styles.savedProfile} key={profile.id} type="button" disabled={busy} onClick={() => void useSavedLogin(profile.id)}><span className={styles.savedAvatar}>{profile.avatar_url ? <img src={profile.avatar_url} alt="" /> : profile.name.slice(0, 1).toUpperCase()}</span><span><b>{profile.name}</b><small>@{profile.handle}</small></span></button>)}</div>
                <span>Or log into another account below.</span>
              </div> : null}
              {isLogin && loginMessage ? <p className={styles.success} role="status">{loginMessage}</p> : null}
              <form className={styles.form} onSubmit={submit}>
                {isVerify ? <>
                  <p className={styles.verificationCopy}>{verificationMessage || 'We sent a verification link to your email. Open it to activate your account.'}</p>
                  {!verificationToken && <label>Email<input type="email" value={verificationEmail} onChange={event => setVerificationEmail(event.target.value)} autoComplete="email" required /></label>}
                </> : isOnboarding ? <>
                  <label>Display name<input value={name} onChange={event => setName(event.target.value)} autoComplete="name" required /></label>
                  <label>Short bio<textarea value={bio} onChange={event => setBio(event.target.value)} maxLength={150} placeholder="What should people know about you?" /></label>
                  <label>Website (optional)<input type="url" value={website} onChange={event => setWebsite(event.target.value)} autoComplete="url" placeholder="https://" /></label>
                  <label>Interests <small>Separate with commas</small><input value={interests} onChange={event => setInterests(event.target.value)} placeholder="Music, film, fashion, community" /></label>
                  <fieldset className={styles.accessChoices}>
                    <legend>How will you use SIR. NETWORK?</legend>
                    <button className={`${styles.accessChoice} ${accountRole === 'member' ? styles.accessChoiceActive : ''}`} type="button" onClick={() => setAccountRole('member')} aria-pressed={accountRole === 'member'}>
                      <strong>Member</strong>
                      <span>Explore and participate</span>
                    </button>
                    <button className={`${styles.accessChoice} ${accountRole === 'creator' ? styles.accessChoiceActive : ''}`} type="button" onClick={() => setAccountRole('creator')} aria-pressed={accountRole === 'creator'}>
                      <strong>Creator</strong>
                      <span>Create and publish</span>
                    </button>
                  </fieldset>
                </> : null}
                {!isOnboarding && !isVerify && <>
                  {isLogin ? loginChallenge ? <>
                    <label>Security code<input value={challengeCode} onChange={event => setChallengeCode(event.target.value.replace(/\s/g, '').slice(0, 8))} inputMode="numeric" autoComplete="one-time-code" maxLength={challengeMethod === 'backup_code' ? 8 : 6} required /></label>
                    {loginChallenge.methods.length > 1 ? <label>Use another method<select value={challengeMethod} onChange={event => { setChallengeMethod(event.target.value); setChallengeCode(''); }}>{loginChallenge.methods.map(method => <option key={method} value={method}>{method === 'email' ? 'Email code' : method === 'sms' ? 'SMS code' : method === 'totp' ? 'Authenticator app' : '8 digit recovery code'}</option>)}</select></label> : null}
                    <label className={styles.check}><input type="checkbox" checked={trustDevice} onChange={event => setTrustDevice(event.target.checked)} /><span>Trust this device for 30 days.</span></label>
                  </> : <>
                    <label>Email, phone, or username<input value={loginIdentifier} onChange={event => setLoginIdentifier(event.target.value)} autoComplete="username" placeholder="you@example.com, +1 555…, or username" required /></label>
                    <label>Password<input type="password" value={password} onChange={event => setPassword(event.target.value)} autoComplete="current-password" required /></label>
                  </> : <label>Email<input type="email" value={email} onChange={event => setEmail(event.target.value)} autoComplete="email" required /></label>}
                  {!isLogin ? <label>Password (8+ characters)<input type="password" value={password} onChange={event => setPassword(event.target.value)} autoComplete="new-password" required /></label> : null}
                </>}
                {error && <p className={styles.error} role="alert">{error}</p>}
                {(!isVerify || !verificationToken) && <button className={styles.primary} type="submit" disabled={busy}>{busy ? 'Working…' : isLogin && loginChallenge ? 'Verify and sign in' : isLogin ? 'Sign in' : isOnboarding ? 'Save profile' : isVerify ? 'Resend verification email' : 'Create account'}</button>}
              </form>
              {isLogin && loginChallenge ? <button className={styles.secondary} type="button" onClick={() => { setLoginChallenge(null); setChallengeCode(''); setLoginMessage(''); setError(''); }}>Use a different account</button> : null}
              {isLogin && !loginChallenge ? <Link className={styles.recoveryLink} href={`/account?mode=recover&returnTo=${encodeURIComponent(returnTo)}`}>Forgot your password?</Link> : null}
              {isVerify ? <button className={styles.secondary} type="button" onClick={() => { setError(''); setVerificationMessage(''); openMode('login'); }}>Back to sign in</button> : !isOnboarding ? <button className={styles.secondary} type="button" onClick={() => { setError(''); openMode(isLogin ? 'register' : 'login'); }}>
                {isLogin ? 'New here? Create an account ↗' : 'Already registered? Sign in ↗'}
              </button> : <button className={styles.secondary} type="button" onClick={() => router.replace(returnTo)}>Skip for now</button>}
              <LegalLinks newTab />
            </div>
          </section>
        </div>
        <SiteFooter />
      </main>
      <SiteNav active="you" session={session} returnTo={returnTo} />
    </div>
  );
}
