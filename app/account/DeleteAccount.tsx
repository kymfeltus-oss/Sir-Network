'use client';

import { FormEvent, useEffect, useState } from 'react';
import Link from 'next/link';
import { useSirSession } from '../_sir/session';
import styles from './DeleteAccount.module.css';

type Summary = { handle: string; blocked: string | null; coins: number; earnedCoins: number; membership: boolean };

/** Deletes the signed-in account after the password and the word DELETE. Used in account settings and on /account/delete. */
export default function DeleteAccount() {
  const session = useSirSession();
  const [open, setOpen] = useState(false);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open || summary) return;
    let cancelled = false;
    fetch('/api/account-center/delete', { credentials: 'include', cache: 'no-store' })
      .then(async response => {
        const body = await response.json().catch(() => ({})) as Summary & { detail?: string };
        if (!response.ok) throw new Error(body.detail || 'Your account could not be loaded. Try again.');
        if (!cancelled) setSummary(body);
      })
      .catch(cause => { if (!cancelled) { setError(cause instanceof Error ? cause.message : 'Your account could not be loaded. Try again.'); setOpen(false); } });
    return () => { cancelled = true; };
  }, [open, summary]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const response = await fetch('/api/account-center/delete', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password, confirm: confirm.trim().toUpperCase() }) });
      const body = await response.json().catch(() => ({})) as { detail?: string };
      if (!response.ok) throw new Error(body.detail || 'Your account could not be deleted. Try again.');
      // A full page load, so nothing of the deleted account stays in memory, and Back cannot return to it.
      window.location.replace('/');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Your account could not be deleted. Try again.');
      setBusy(false);
    }
  };

  if (session.status === 'loading') return <p className={styles.copy} role="status">Checking your account…</p>;
  if (session.status !== 'signed-in') return <div className={styles.box}>
    <p className={styles.copy}>Sign in to the account you want to delete. You will confirm before anything is erased.</p>
    <Link className="sir-pill" href="/account?mode=login&returnTo=%2Faccount%2Fdelete">Sign in to delete</Link>
  </div>;

  return <div className={styles.box}>
    {error ? <p className={styles.error} role="alert">{error}</p> : null}
    {!open ? <>
      <p className={styles.copy}>Signed in as <b>@{session.user?.handle}</b>. Deleting this account erases your profile, posts, messages and sessions for good. Other linked profiles are not affected.</p>
      <button className={styles.danger} type="button" onClick={() => { setError(''); setOpen(true); }}>Delete account</button>
    </> : !summary ? <p className={styles.copy} role="status">Checking your account…</p>
      : summary.blocked ? <p className={styles.error} role="alert">{summary.blocked}</p>
      : <form className={styles.form} onSubmit={submit}>
        <p className={styles.copy}><b>This can&apos;t be undone.</b> You are deleting <b>@{summary.handle}</b>.</p>
        {summary.membership || summary.coins || summary.earnedCoins ? <ul className={styles.losses}>
          {summary.membership ? <li>Your SIR. Society membership ends now, without waiting for the end of the paid period.</li> : null}
          {summary.coins ? <li>You lose {summary.coins.toLocaleString()} unused coins.</li> : null}
          {summary.earnedCoins ? <li>You lose {summary.earnedCoins.toLocaleString()} coins earned from gifts.</li> : null}
        </ul> : null}
        <label>Password<input type="password" autoComplete="current-password" value={password} onChange={event => setPassword(event.target.value)} maxLength={128} required /></label>
        <label>Type DELETE to confirm<input value={confirm} onChange={event => setConfirm(event.target.value)} autoComplete="off" autoCapitalize="characters" spellCheck={false} maxLength={12} required /></label>
        <div className={styles.row}>
          <button className={styles.danger} type="submit" disabled={busy || !password || confirm.trim().toUpperCase() !== 'DELETE'}>{busy ? 'Deleting…' : 'Delete my account forever'}</button>
          <button className={styles.cancel} type="button" disabled={busy} onClick={() => { setOpen(false); setSummary(null); setPassword(''); setConfirm(''); setError(''); }}>Keep my account</button>
        </div>
      </form>}
  </div>;
}
