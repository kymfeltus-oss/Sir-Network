'use client';

import { FormEvent, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import styles from './AccountAccess.module.css';

type Mode = 'login' | 'register';

export default function AccountAccess() {
  const router = useRouter();
  const params = useSearchParams();
  const requestedMode = params.get('mode') === 'register' ? 'register' : 'login';
  const returnTo = params.get('returnTo')?.startsWith('/') ? params.get('returnTo') as string : '/social';
  const [mode, setMode] = useState<Mode>(requestedMode);
  const [name, setName] = useState('');
  const [handle, setHandle] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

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
    <main className={styles.page}>
      <header className={styles.header}>
        <a className={styles.brand} href="/social">SIR<span>.</span> NETWORK</a>
        <a href="/social">Back to Social</a>
      </header>
      <section className={styles.card} aria-labelledby="account-title">
        <div className={styles.copy}>
          <span className={styles.eyebrow}>SIR. NETWORK / ACCOUNT</span>
          <h1 id="account-title">{mode === 'login' ? 'Welcome back.' : 'Make your mark.'}</h1>
          <p>Use a real SIR. NETWORK account to publish, follow, message, and manage persisted Social activity.</p>
        </div>
        <form className={styles.form} onSubmit={submit}>
          <span className={styles.eyebrow}>{mode === 'login' ? 'MEMBER SIGN IN' : 'CREATE YOUR ACCOUNT'}</span>
          {mode === 'register' && <>
            <label>Name<input value={name} onChange={event => setName(event.target.value)} autoComplete="name" required /></label>
            <label>Handle<input value={handle} onChange={event => setHandle(event.target.value)} autoComplete="username" pattern="[a-zA-Z0-9_]{3,30}" required /></label>
          </>}
          <label>Email<input type="email" value={email} onChange={event => setEmail(event.target.value)} autoComplete="email" required /></label>
          <label>Password<input type="password" value={password} onChange={event => setPassword(event.target.value)} autoComplete={mode === 'login' ? 'current-password' : 'new-password'} minLength={mode === 'register' ? 12 : undefined} required /></label>
          {error && <p className={styles.error} role="alert">{error}</p>}
          <button className={styles.primary} type="submit" disabled={busy}>{busy ? 'Working…' : mode === 'login' ? 'Sign in' : 'Create account'}</button>
          <button className={styles.secondary} type="button" onClick={() => { setMode(mode === 'login' ? 'register' : 'login'); setError(''); }}>
            {mode === 'login' ? 'New here? Create an account' : 'Already registered? Sign in'}
          </button>
        </form>
      </section>
    </main>
  );
}
