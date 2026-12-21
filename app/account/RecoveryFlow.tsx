'use client';

import { FormEvent, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useSirSession } from '../_sir/session';
import { SiteFooter, SiteHeader, SiteNav } from '../_sir/SiteShell';
import styles from './AccountAccess.module.css';

type ContactType = 'identifier' | 'email' | 'phone';
type Step = 'contact' | 'verify' | 'password';

function checks(password: string) {
  return password.length >= 8 && /[a-z]/.test(password) && /[A-Z]/.test(password) && /\d/.test(password) && /[^A-Za-z0-9]/.test(password);
}

async function errorMessage(response: Response, fallback: string) {
  const body = await response.json().catch(() => ({})) as { detail?: string; error?: string };
  return body.detail || body.error || `${fallback} (${response.status}).`;
}

export default function RecoveryFlow({ returnTo, initialContactType = 'email', initialContact = '' }: { returnTo: string; initialContactType?: ContactType; initialContact?: string }) {
  const router = useRouter();
  const session = useSirSession();
  const [step, setStep] = useState<Step>('contact');
  const [contactType, setContactType] = useState<ContactType>(initialContactType || 'identifier');
  const [contact, setContact] = useState(initialContact);
  const [contactOptions, setContactOptions] = useState<Array<{ type: 'email' | 'phone'; masked: string }>>([]);
  const [draftId, setDraftId] = useState('');
  const [masked, setMasked] = useState('');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function sendRecoveryCode(delivery = '') {
    const payload = contactType === 'identifier' ? { identifier: contact, delivery } : { contactType, contact };
    const response = await fetch('/api/auth/recover/contact', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
    if (!response.ok) throw new Error(await errorMessage(response, 'Recovery request failed'));
    const body = await response.json() as { draftId?: string; maskedContact?: string; contactOptions?: Array<{ type: 'email' | 'phone'; masked: string }> };
    if (body.contactOptions?.length) {
      setContactOptions(body.contactOptions);
      setMessage('Choose where to receive your recovery code.');
    } else if (!body.draftId) {
      setMessage('If an account matches that contact, recovery instructions will be sent.');
    } else {
      setDraftId(body.draftId);
      setMasked(body.maskedContact || contact);
      setStep('verify');
      setMessage(`Enter the code sent to ${body.maskedContact || contact}.`);
    }
  }

  async function chooseDelivery(type: 'email' | 'phone') {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      setContactType('identifier');
      const response = await fetch('/api/auth/recover/contact', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: contact, delivery: type }) });
      if (!response.ok) throw new Error(await errorMessage(response, 'Recovery request failed'));
      const body = await response.json() as { draftId?: string; maskedContact?: string };
      if (body.draftId) {
        setDraftId(body.draftId);
        setMasked(body.maskedContact || 'your verified contact');
        setStep('verify');
        setMessage(`Enter the code sent to ${body.maskedContact || 'your verified contact'}.`);
      } else setMessage('If an account matches that contact, recovery instructions will be sent.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Recovery request failed.');
    } finally {
      setBusy(false);
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    setMessage('');
    try {
      if (step === 'contact') {
        await sendRecoveryCode();
      } else if (step === 'verify') {
        const response = await fetch('/api/auth/recover/verify', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ draftId, code }) });
        if (!response.ok) throw new Error(await errorMessage(response, 'Recovery code failed'));
        setStep('password');
        setMessage('Code confirmed. Create a new password.');
      } else {
        if (!checks(password)) throw new Error('Use at least 8 characters with uppercase, lowercase, a number, and a symbol.');
        const response = await fetch('/api/auth/recover/complete', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ draftId, password }) });
        if (!response.ok) throw new Error(await errorMessage(response, 'Password reset failed'));
        router.replace(returnTo);
        router.refresh();
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Recovery request failed.');
    } finally {
      setBusy(false);
    }
  }

  return <div className={styles.page}>
    <SiteHeader session={session} returnTo={returnTo} />
    <main className={styles.wrap} id="main" tabIndex={-1}><div className={styles.shell}>
      <div className={styles.topline}><span><b aria-hidden="true" /> SIR. NETWORK / ACCOUNT</span><Link href={`/account?mode=login&returnTo=${encodeURIComponent(returnTo)}`}>Back to sign in</Link></div>
      <section className={styles.grid} aria-labelledby="recover-title"><div className={styles.art}><span className={styles.micro}>ACCOUNT ACCESS / RECOVERY</span><h1 id="recover-title">Come<br />back<span className="sir-dot">.</span></h1><p>Verify your contact and choose a new password.</p><div className={styles.mark} aria-hidden="true">SIR<span className="sir-dot">.</span><small>NETWORK</small></div></div>
        <div className={styles.formPanel}><span className={styles.micro}>RECOVER ACCOUNT</span><h2>{step === 'contact' ? 'Find your account' : step === 'verify' ? 'Enter your code' : 'New password'}<span className="sir-dot">.</span></h2><p className={styles.verificationCopy}>{step === 'contact' ? 'Use the email or mobile number connected to your account.' : step === 'verify' ? `We sent a 6 digit code to ${masked}.` : 'This will sign out other active sessions for your protection.'}</p>
          <form className={styles.form} onSubmit={submit}>
            {step === 'contact' ? <><label>Email, mobile number, or username<input type="text" value={contact} onChange={event => { setContact(event.target.value); setContactOptions([]); }} autoComplete="username" placeholder="you@example.com, +1 555…, or username" required /></label>{contactOptions.length ? <div className={styles.conflict}><strong>Choose a recovery method</strong>{contactOptions.map(option => <button className={styles.secondary} type="button" key={option.type} onClick={() => void chooseDelivery(option.type)} disabled={busy}>{option.type === 'email' ? 'Send code to ' : 'Text code to '}{option.masked}</button>)}</div> : null}</> : null}
            {step === 'verify' ? <label>6 digit recovery code<input value={code} onChange={event => setCode(event.target.value.replace(/\D/g, '').slice(0, 6))} inputMode="numeric" autoComplete="one-time-code" maxLength={6} required /></label> : null}
            {step === 'password' ? <label>New password<input type="password" value={password} onChange={event => setPassword(event.target.value)} autoComplete="new-password" minLength={8} required /></label> : null}
            {message ? <p className={styles.success} role="status">{message}</p> : null}
            {error ? <p className={styles.error} role="alert">{error}</p> : null}
            {draftId || step === 'contact' ? <button className={styles.primary} type="submit" disabled={busy}>{busy ? 'Working…' : step === 'contact' ? 'Send recovery code' : step === 'verify' ? 'Confirm code' : 'Reset password'}</button> : null}
          </form>
        </div>
      </section>
    </div><SiteFooter /></main><SiteNav active="you" session={session} returnTo={returnTo} />
  </div>;
}
