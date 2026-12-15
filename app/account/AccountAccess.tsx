'use client';

import { FormEvent, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useSirSession } from '../_sir/session';
import { SiteFooter, SiteHeader, SiteNav } from '../_sir/SiteShell';
import styles from './AccountAccess.module.css';

type Mode = 'login' | 'register';

export default function AccountAccess() {
  const router = useRouter();
  const params = useSearchParams();
  const session = useSirSession();
  const requestedMode = params.get('mode') === 'register' ? 'register' : 'login';
  const returnTo = params.get('returnTo')?.startsWith('/') ? params.get('returnTo') as string : '/social';
  const [mode, setMode] = useState<Mode>(requestedMode);
  const [name, setName] = useState('');
  const [handle, setHandle] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const isLogin = mode === 'login';

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const response = await fetch(mode === 'login' ? '/api/login' : '/api/register', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(mode === 'login' ? { email, password } : { name, handle, email, password })
      });
      const body = await response.json().catch(() => ({})) as { error?: string; detail?: string };
      if (!response.ok) throw new Error(body.error || body.detail || `Account request failed (${response.status}).`);
      router.replace(returnTo);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Account request failed.');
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
              <h1 id="account-title">{isLogin ? <>Welcome<br />back</> : <>Make<br />your mark</>}<span className="sir-dot">.</span></h1>
              <p>{isLogin ? 'Your world is waiting.' : 'One account. Independent voices. Endless possibilities.'}</p>
              <div className={styles.mark} aria-hidden="true">SIR<span className="sir-dot">.</span><small>NETWORK</small></div>
            </div>
            <div className={styles.formPanel}>
              <span className={styles.micro}>{isLogin ? 'MEMBER SIGN IN' : 'CREATE YOUR ACCOUNT'}</span>
              <h2>{isLogin ? 'Sign in' : 'Join the network'}<span className="sir-dot">.</span></h2>
              <form className={styles.form} onSubmit={submit}>
                {mode === 'register' && <>
                  <label>Display name<input value={name} onChange={event => setName(event.target.value)} autoComplete="name" required /></label>
                  <label>Username (letters, numbers, underscore)<input value={handle} onChange={event => setHandle(event.target.value)} autoComplete="username" pattern="[a-zA-Z0-9_]{3,30}" required /></label>
                </>}
                <label>Email<input type="email" value={email} onChange={event => setEmail(event.target.value)} autoComplete="email" required /></label>
                <label>{isLogin ? 'Password' : 'Password (12+ characters)'}<input type="password" value={password} onChange={event => setPassword(event.target.value)} autoComplete={isLogin ? 'current-password' : 'new-password'} minLength={mode === 'register' ? 12 : undefined} required /></label>
                {error && <p className={styles.error} role="alert">{error}</p>}
                <button className={styles.primary} type="submit" disabled={busy}>{busy ? 'Working…' : isLogin ? 'Sign in' : 'Create account'}</button>
              </form>
              <button className={styles.secondary} type="button" onClick={() => { setMode(isLogin ? 'register' : 'login'); setError(''); }}>
                {isLogin ? 'New here? Create an account ↗' : 'Already registered? Sign in ↗'}
              </button>
            </div>
          </section>
        </div>
        <SiteFooter />
      </main>
      <SiteNav active="you" session={session} returnTo={returnTo} />
    </div>
  );
}
