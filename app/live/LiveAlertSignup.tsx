'use client';

import { Bell, Check } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import type { SirSession } from '../_sir/session';
import styles from './OfflineWelcome.module.css';

/* Signed in: one button for the account. Signed out: an email address, a mobile number, or both. Both save through /api/live/alerts. */
export default function LiveAlertSignup({ session }: { session: SirSession }) {
  const signedIn = session.status === 'signed-in';
  const [checking, setChecking] = useState(true);
  const [saved, setSaved] = useState(false);
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (session.status === 'loading') return;
    if (!signedIn) { setChecking(false); return; }
    let cancelled = false;
    fetch('/api/live/alerts', { credentials: 'include', cache: 'no-store' })
      .then(async (response) => response.ok ? await response.json() as { subscribed?: boolean } : null)
      .then((body) => { if (!cancelled && body?.subscribed) setSaved(true); })
      .catch(() => undefined) // The button still works, and saving twice is harmless.
      .finally(() => { if (!cancelled) setChecking(false); });
    return () => { cancelled = true; };
  }, [session.status, signedIn]);

  const save = async (event?: FormEvent) => {
    event?.preventDefault();
    if (busy) return;
    setBusy(true); setError('');
    try {
      const response = await fetch('/api/live/alerts', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(signedIn ? {} : { email, phone }),
      });
      if (!response.ok) {
        const body = await response.json().catch(() => ({})) as { detail?: string };
        throw new Error(body.detail || 'Your signup could not be saved. Please try again.');
      }
      setSaved(true);
    } catch (caught) {
      setError(caught instanceof TypeError ? 'No connection. Please try again.' : caught instanceof Error ? caught.message : 'Your signup could not be saved. Please try again.');
    } finally { setBusy(false); }
  };

  return <div className={styles.signup} aria-busy={checking || busy}>
    <div role="status">
      {saved ? <p className={styles.saved}><Check size={18} aria-hidden="true" /><span><strong>Saved.</strong> {signedIn ? 'Your account is on the live alert list.' : 'You’re on the live alert list.'}</span></p> : null}
    </div>
    {saved || checking ? null : signedIn
      ? <>
        <button className="sir-pill" type="button" onClick={() => void save()} disabled={busy} aria-describedby="live-alert-terms"><Bell size={17} aria-hidden="true" />{busy ? 'Saving…' : 'Notify Me When Live'}</button>
        <p className={styles.terms} id="live-alert-terms">Alerts go to the email and mobile number on your account. Message and data rates may apply. Reply STOP to opt out of texts.</p>
      </>
      : <form className={styles.form} onSubmit={(event) => void save(event)}>
        <p className={styles.label}>Notify me when live by email, text, or both</p>
        <div className={styles.field}>
          <input type="email" name="email" autoComplete="email" inputMode="email" required={!phone.trim()} maxLength={254} placeholder="Email address" aria-label="Email address" value={email} onChange={(event) => setEmail(event.target.value)} aria-describedby={error ? 'live-alert-error' : undefined} />
          <input type="tel" name="tel" autoComplete="tel" inputMode="tel" maxLength={24} placeholder="Mobile number" aria-label="Mobile number" value={phone} onChange={(event) => setPhone(event.target.value)} aria-describedby={error ? 'live-alert-error live-alert-terms' : 'live-alert-terms'} />
          <button className="sir-pill" type="submit" disabled={busy}>{busy ? 'Saving…' : 'Notify Me'}</button>
        </div>
        <p className={styles.terms} id="live-alert-terms">By adding your mobile number you agree to get live alerts by text. US and Canada only. Message and data rates may apply. Reply STOP to opt out.</p>
      </form>}
    {error ? <p className={styles.error} id="live-alert-error" role="alert">{error}</p> : null}
  </div>;
}
