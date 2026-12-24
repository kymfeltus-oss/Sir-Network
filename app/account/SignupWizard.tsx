'use client';

import { FormEvent, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useSirSession } from '../_sir/session';
import LegalLinks from '../_sir/LegalLinks';
import { SiteFooter, SiteHeader, SiteNav } from '../_sir/SiteShell';
import styles from './AccountAccess.module.css';

type ContactType = 'email' | 'phone';
type SignupStep = 'contact' | 'verify' | 'password' | 'birthdate' | 'identity' | 'save';

const MAX_BIRTH_DATE = new Date().toISOString().slice(0, 10);
const COMMON_PASSWORDS = new Set(['12345678', '123456789', 'password', 'password1', 'password123', 'qwerty123', 'letmein123', 'welcome1', 'welcome123', 'iloveyou', 'admin123', 'abc12345', '11111111', '00000000', 'sirnetwork', 'sir.network']);
const steps: Array<{ id: Exclude<SignupStep, 'save'>; label: string }> = [
  { id: 'contact', label: 'Contact' },
  { id: 'verify', label: 'Code' },
  { id: 'password', label: 'Password' },
  { id: 'birthdate', label: 'Age' },
  { id: 'identity', label: 'Profile' }
];

function isContactValid(type: ContactType, value: string) {
  return type === 'email' ? /^\S+@\S+\.\S+$/.test(value.trim()) : /^\+?[1-9]\d{7,14}$/.test(value.replace(/[().\s-]/g, ''));
}

function passwordChecks(password: string) {
  return [
    ['At least 8 characters', password.length >= 8],
    ['A lowercase letter', /[a-z]/.test(password)],
    ['An uppercase letter', /[A-Z]/.test(password)],
    ['A number', /\d/.test(password)],
    ['A symbol', /[^A-Za-z0-9]/.test(password)],
    ['Not a commonly breached password', Boolean(password) && !COMMON_PASSWORDS.has(password.toLowerCase())]
  ] as const;
}

function ageIsEligible(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) return false;
  const today = new Date();
  let age = today.getUTCFullYear() - date.getUTCFullYear();
  if (today.getUTCMonth() < date.getUTCMonth() || (today.getUTCMonth() === date.getUTCMonth() && today.getUTCDate() < date.getUTCDate())) age -= 1;
  return age >= 13;
}

async function responseError(response: Response, fallback: string) {
  const body = await response.json().catch(() => ({})) as { detail?: string; error?: string; message?: string };
  return body.detail || body.error || body.message || `${fallback} (${response.status}).`;
}

export default function SignupWizard({ returnTo, initialContactType = 'email', initialContact = '' }: { returnTo: string; initialContactType?: ContactType; initialContact?: string }) {
  const router = useRouter();
  const session = useSirSession();
  const [step, setStep] = useState<SignupStep>('contact');
  const [contactType, setContactType] = useState<ContactType>(initialContactType);
  const [contact, setContact] = useState(initialContact);
  const [contactAvailable, setContactAvailable] = useState(false);
  const [contactConflict, setContactConflict] = useState<{ loginPath: string; recoverPath: string } | null>(null);
  const [draftId, setDraftId] = useState('');
  const [maskedContact, setMaskedContact] = useState('');
  const [code, setCode] = useState('');
  const [resendAt, setResendAt] = useState(0);
  const [secondsRemaining, setSecondsRemaining] = useState(0);
  const [password, setPassword] = useState('');
  const [birthDate, setBirthDate] = useState('');
  const [name, setName] = useState('');
  const [username, setUsername] = useState('');
  const [usernameAvailable, setUsernameAvailable] = useState(false);
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [personalizedRecommendations, setPersonalizedRecommendations] = useState(true);
  const [personalizedAds, setPersonalizedAds] = useState(false);
  const [marketingEmails, setMarketingEmails] = useState(false);
  const [partnerSharing, setPartnerSharing] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  const contactLooksValid = useMemo(() => isContactValid(contactType, contact), [contactType, contact]);
  const checks = useMemo(() => passwordChecks(password), [password]);
  const passwordValid = checks.every(([, valid]) => valid);
  const birthDateValid = ageIsEligible(birthDate);
  const activeStepIndex = steps.findIndex(item => item.id === step);

  useEffect(() => {
    if (step !== 'contact' || !contactLooksValid) {
      setContactAvailable(false);
      setContactConflict(null);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void fetch(`/api/auth/signup/contact?type=${contactType}&value=${encodeURIComponent(contact)}`, { credentials: 'include', cache: 'no-store' })
        .then(async response => ({ response, body: await response.json().catch(() => ({})) as { available?: boolean; conflict?: boolean; loginPath?: string; recoverPath?: string } }))
        .then(({ body }) => {
          if (cancelled) return;
          setContactAvailable(body.available === true);
          setContactConflict(body.conflict && body.loginPath && body.recoverPath ? { loginPath: body.loginPath, recoverPath: body.recoverPath } : null);
        })
        .catch(() => { if (!cancelled) { setContactAvailable(false); setContactConflict(null); } });
    }, 350);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [contact, contactLooksValid, contactType, step]);

  useEffect(() => {
    if (step !== 'verify' || !resendAt) return;
    const update = () => setSecondsRemaining(Math.max(0, Math.ceil((resendAt - Date.now()) / 1000)));
    update();
    const timer = window.setInterval(update, 250);
    return () => window.clearInterval(timer);
  }, [resendAt, step]);

  useEffect(() => {
    if (step !== 'identity' || name.trim().length < 2) {
      setSuggestions([]);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void fetch(`/api/auth/signup/username?name=${encodeURIComponent(name)}${username ? `&username=${encodeURIComponent(username)}` : ''}`, { credentials: 'include', cache: 'no-store' })
        .then(response => response.json())
        .then(body => {
          if (cancelled) return;
          setSuggestions(Array.isArray(body.suggestions) ? body.suggestions : []);
          if (!username && body.suggestions?.[0]) setUsername(String(body.suggestions[0]));
        })
        .catch(() => { if (!cancelled) setSuggestions([]); });
    }, 300);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [name, step, username]);

  useEffect(() => {
    if (step !== 'identity' || !/^[a-z0-9_]{3,30}$/.test(username)) {
      setUsernameAvailable(false);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void fetch(`/api/auth/signup/username?username=${encodeURIComponent(username)}`, { credentials: 'include', cache: 'no-store' })
        .then(response => response.json())
        .then(body => { if (!cancelled) setUsernameAvailable(body.available === true); })
        .catch(() => { if (!cancelled) setUsernameAvailable(false); });
    }, 300);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [step, username]);

  function beginOver() {
    setStep('contact');
    setDraftId('');
    setCode('');
    setError('');
    setMessage('');
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    setMessage('');
    try {
      if (step === 'contact') {
        if (!contactLooksValid) throw new Error(contactType === 'email' ? 'Enter a valid email address.' : 'Enter a valid mobile number with country code.');
        if (!contactAvailable) throw new Error(contactConflict ? 'That contact is already registered.' : 'Checking contact availability…');
        const response = await fetch('/api/auth/signup/contact', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ contactType, contact }) });
        if (!response.ok) throw new Error(await responseError(response, 'Could not send a confirmation code'));
        const body = await response.json() as { draftId: string; maskedContact: string; resendAvailableAt: number };
        setDraftId(body.draftId);
        setMaskedContact(body.maskedContact);
        setResendAt(body.resendAvailableAt * 1000);
        setStep('verify');
        setMessage(`We sent a 6 digit code to ${body.maskedContact}.`);
      } else if (step === 'verify') {
        const response = await fetch('/api/auth/signup/verify', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ draftId, code }) });
        if (!response.ok) throw new Error(await responseError(response, 'Code verification failed'));
        setStep('password');
        setMessage('Contact confirmed. Create a strong password.');
      } else if (step === 'password') {
        if (!passwordValid) throw new Error('Meet every password requirement before continuing.');
        const response = await fetch('/api/auth/signup/password', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ draftId, password }) });
        if (!response.ok) throw new Error(await responseError(response, 'Password could not be saved'));
        setStep('birthdate');
        setMessage('Now confirm your age.');
      } else if (step === 'birthdate') {
        if (!birthDateValid) throw new Error('You must be at least 13 and enter a complete birth date.');
        setStep('identity');
        setMessage('Choose how your name and username appear on SIR. NETWORK.');
      } else if (step === 'identity') {
        if (!name.trim()) throw new Error('Enter your full name.');
        if (!usernameAvailable) throw new Error('Choose an available username.');
        if (!termsAccepted) throw new Error('Accept the Terms of Service and Privacy Policy to continue.');
        const response = await fetch('/api/auth/signup/complete', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ draftId, name, username, birthDate, termsAccepted, privacyAcknowledged: termsAccepted, personalizedRecommendations, personalizedAds, marketingEmails, partnerSharing }) });
        if (!response.ok) throw new Error(await responseError(response, 'Account creation failed'));
        setStep('save');
        setMessage('Your account is ready.');
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Account setup failed.');
    } finally {
      setBusy(false);
    }
  }

  async function resend() {
    if (!draftId || secondsRemaining > 0 || busy) return;
    setBusy(true);
    setError('');
    try {
      const response = await fetch('/api/auth/signup/resend', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ draftId }) });
      if (!response.ok) throw new Error(await responseError(response, 'Could not resend the code'));
      const body = await response.json() as { resendAvailableAt: number; maskedContact: string };
      setResendAt(body.resendAvailableAt * 1000);
      setMaskedContact(body.maskedContact);
      setMessage(`A new code was sent to ${body.maskedContact}.`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not resend the code.');
    } finally {
      setBusy(false);
    }
  }

  async function finish(save: boolean) {
    setBusy(true);
    setError('');
    try {
      const response = await fetch('/api/auth/trusted-device', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(save ? { save: true } : { save: false }) });
      if (!response.ok) throw new Error(await responseError(response, 'Saved login information could not be updated'));
      router.replace(`/account?mode=onboarding&returnTo=${encodeURIComponent(returnTo)}`);
      router.refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Saved login information could not be updated.');
    } finally {
      setBusy(false);
    }
  }

  const heading = step === 'contact' ? 'Start with your contact' : step === 'verify' ? 'Confirm it is you' : step === 'password' ? 'Create your password' : step === 'birthdate' ? 'Confirm your age' : step === 'identity' ? 'Shape your profile' : 'Save your login';
  const copy = step === 'contact' ? 'Use an email address or mobile number. We will use it to protect your account.' : step === 'verify' ? `Enter the code sent to ${maskedContact}.` : step === 'password' ? 'Use a password that is unique to SIR. NETWORK.' : step === 'birthdate' ? 'SIR. NETWORK accounts are available to people age 13 and older.' : step === 'identity' ? 'Your display name and username help people find you.' : 'Choose whether this device can recognize you next time.';

  return (
    <div className={styles.page}>
      <SiteHeader session={session} returnTo={returnTo} />
      <main className={styles.wrap} id="main" tabIndex={-1}>
        <div className={styles.shell}>
          <div className={styles.topline}><span><b aria-hidden="true" /> SIR. NETWORK / ACCOUNT</span><Link href="/account?mode=login">Already a member? Sign in</Link></div>
          <section className={styles.grid} aria-labelledby="signup-title">
            <div className={styles.art}>
              <span className={styles.micro}>ONE ACCOUNT / YOUR CHOICES</span>
              <h1 id="signup-title">Make<br />your mark<span className="sir-dot">.</span></h1>
              <p>Join the network one clear step at a time.</p>
              <div className={styles.mark} aria-hidden="true">SIR<span className="sir-dot">.</span><small>NETWORK</small></div>
            </div>
            <div className={styles.formPanel}>
              <span className={styles.micro}>CREATE YOUR ACCOUNT</span>
              <h2>{heading}<span className="sir-dot">.</span></h2>
              <p className={styles.verificationCopy}>{copy}</p>
              {step !== 'save' ? <ol className={styles.stepper} aria-label="Account setup progress">
                {steps.map((item, index) => <li key={item.id} className={index <= activeStepIndex ? styles.stepActive : styles.step}>{index + 1}<span>{item.label}</span></li>)}
              </ol> : null}
              {message ? <p className={styles.success} role="status">{message}</p> : null}
              <form className={styles.form} onSubmit={submit}>
                {step === 'contact' ? <>
                  <div className={styles.toggleRow} role="group" aria-label="Contact method">
                    <button type="button" className={`${styles.toggle} ${contactType === 'email' ? styles.toggleActive : ''}`} aria-pressed={contactType === 'email'} onClick={() => { setContactType('email'); setContact(''); setContactAvailable(false); }}>Email</button>
                    <button type="button" className={`${styles.toggle} ${contactType === 'phone' ? styles.toggleActive : ''}`} aria-pressed={contactType === 'phone'} onClick={() => { setContactType('phone'); setContact(''); setContactAvailable(false); }}>Mobile number</button>
                  </div>
                  <label>{contactType === 'email' ? 'Email address' : 'Mobile number'}<input type={contactType === 'email' ? 'email' : 'tel'} value={contact} onChange={event => setContact(event.target.value)} autoComplete={contactType === 'email' ? 'email' : 'tel'} inputMode={contactType === 'phone' ? 'tel' : 'email'} placeholder={contactType === 'phone' ? '+1 555 555 5555' : 'you@example.com'} required /></label>
                  {contactLooksValid && !contactConflict ? <p className={contactAvailable ? styles.success : styles.hint} role="status">{contactAvailable ? 'Available to use.' : 'Checking availability…'}</p> : null}
                  {contactConflict ? <div className={styles.conflict} role="alert"><strong>That contact is already registered.</strong><span>Use the existing account or recover access.</span><div className={styles.linkRow}><Link href={contactConflict.loginPath}>Log in instead</Link><Link href={contactConflict.recoverPath}>Recover account</Link></div></div> : null}
                </> : null}
                {step === 'verify' ? <>
                  <label>6 digit confirmation code<input value={code} onChange={event => setCode(event.target.value.replace(/\D/g, '').slice(0, 6))} inputMode="numeric" autoComplete="one-time-code" maxLength={6} pattern="[0-9]{6}" placeholder="000000" required /></label>
                  <button type="button" className={styles.secondary} onClick={() => void resend()} disabled={busy || secondsRemaining > 0}>{secondsRemaining > 0 ? `Resend code in ${secondsRemaining}s` : 'Resend code'}</button>
                  <button type="button" className={styles.secondary} onClick={beginOver}>Use a different contact</button>
                </> : null}
                {step === 'password' ? <>
                  <label>Password<input type="password" value={password} onChange={event => setPassword(event.target.value)} autoComplete="new-password" minLength={8} maxLength={128} required /></label>
                  <ul className={styles.passwordChecks} aria-label="Password requirements">{checks.map(([label, valid]) => <li key={label} className={valid ? styles.passwordGood : styles.passwordCheck}><span aria-hidden="true">{valid ? '✓' : '○'}</span>{label}</li>)}</ul>
                </> : null}
                {step === 'birthdate' ? <>
                  <label>Date of birth<input type="date" value={birthDate} onChange={event => setBirthDate(event.target.value)} max={MAX_BIRTH_DATE} autoComplete="bday" required /></label>
                  {birthDate && !birthDateValid ? <p className={styles.error} role="alert">You must be at least 13 years old.</p> : <p className={styles.hint}>Your date of birth is used for age appropriate privacy settings.</p>}
                </> : null}
                {step === 'identity' ? <>
                  <label>Full display name<input value={name} onChange={event => setName(event.target.value)} autoComplete="name" maxLength={80} required /></label>
                  <label>Username<input value={username} onChange={event => setUsername(event.target.value.toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, 30))} autoComplete="username" pattern="[a-z0-9_]{3,30}" maxLength={30} required /></label>
                  {username.length >= 3 ? <p className={usernameAvailable ? styles.success : styles.hint} role="status">{usernameAvailable ? 'Username is available.' : 'Checking username…'}</p> : null}
                  {suggestions.length ? <div className={styles.suggestions}><span>Suggestions</span>{suggestions.map(item => <button key={item} type="button" onClick={() => setUsername(item)}>{item}</button>)}</div> : null}
                  <label className={styles.check}><input type="checkbox" checked={termsAccepted} onChange={event => setTermsAccepted(event.target.checked)} required /><span>I agree to the <Link href="/terms" target="_blank" rel="noopener">Terms of Service</Link> and <Link href="/privacy" target="_blank" rel="noopener">Privacy Policy</Link>.</span></label>
                  <details className={styles.details}><summary>Personalization choices</summary><div className={styles.choiceList}>
                    <label className={styles.check}><input type="checkbox" checked={personalizedRecommendations} onChange={event => setPersonalizedRecommendations(event.target.checked)} /><span>Personalize my recommendations.</span></label>
                    <label className={styles.check}><input type="checkbox" checked={personalizedAds} onChange={event => setPersonalizedAds(event.target.checked)} /><span>Use my activity to personalize ads.</span></label>
                    <label className={styles.check}><input type="checkbox" checked={marketingEmails} onChange={event => setMarketingEmails(event.target.checked)} /><span>Send me marketing and event updates.</span></label>
                    <label className={styles.check}><input type="checkbox" checked={partnerSharing} onChange={event => setPartnerSharing(event.target.checked)} /><span>Allow advertising partner sharing.</span></label>
                  </div></details>
                </> : null}
                {error ? <p className={styles.error} role="alert">{error}</p> : null}
                {step !== 'save' ? <button className={styles.primary} type="submit" disabled={busy}>{busy ? 'Working…' : step === 'contact' ? 'Send confirmation code' : step === 'verify' ? 'Confirm code' : step === 'password' ? 'Save password' : step === 'birthdate' ? 'Continue' : 'Create account'}</button> : null}
              </form>
              {step === 'save' ? <div className={styles.saveCard}>
                <strong>Save login info on this device?</strong>
                <p>Next time, you can tap your profile card instead of entering your password on this browser.</p>
                <button className={styles.primary} type="button" disabled={busy} onClick={() => void finish(true)}>Save login info</button>
                <button className={styles.secondary} type="button" disabled={busy} onClick={() => void finish(false)}>Not now</button>
              </div> : null}
              {step !== 'save' ? <button className={styles.secondary} type="button" onClick={() => router.replace(`/account?mode=login&returnTo=${encodeURIComponent(returnTo)}`)}>Back to sign in</button> : null}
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
