'use client';

import Link from 'next/link';
import { useState, type FormEvent } from 'react';
import styles from '@/app/admin/Admin.module.css';
import type { PlatformStatus } from '@/components/owner/PlatformLock';

type Setup = { secret: string; uri: string; sentTo: string };
type Answer = Partial<Setup> & { status?: PlatformStatus; recoveryCodes?: string[]; recoveryCodesLeft?: number };

async function send(body: object) {
  const response = await fetch('/api/platform/security', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(String(data.detail || `Request failed (${response.status}).`));
  return data as Answer;
}

export default function PlatformSecurity({ status: initial, codesLeft, next }: { status: PlatformStatus; codesLeft: number; next: string }) {
  const [status, setStatus] = useState(initial);
  const [left, setLeft] = useState(codesLeft);
  const [replacing, setReplacing] = useState(false);
  const [setup, setSetup] = useState<Setup | null>(null);
  const [codes, setCodes] = useState<string[] | null>(null);
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [contactCode, setContactCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const act = (body: object, done: (answer: Answer) => void) => async (event?: FormEvent) => {
    event?.preventDefault();
    setBusy(true); setError('');
    try { done(await send(body)); setCode(''); } catch (cause) { setError(cause instanceof Error ? cause.message : 'That did not work.'); } finally { setBusy(false); }
  };
  const showCodes = (answer: Answer) => { setCodes(answer.recoveryCodes ?? null); setLeft(answer.recoveryCodes?.length ?? 0); setStatus('verified'); setSetup(null); setReplacing(false); setPassword(''); };

  const passwordField = <label className={styles.catalogField}>Your password<input className={styles.catalogInput} type="password" autoComplete="current-password" value={password} onChange={event => setPassword(event.target.value)} maxLength={128} required /></label>;
  const codeField = (label: string, max: number) => <label className={styles.catalogField}>{label}<input className={styles.catalogInput} inputMode="numeric" autoComplete="one-time-code" value={code} onChange={event => setCode(event.target.value)} maxLength={max} required /></label>;
  const submit = (label: string) => <div className={styles.catalogActions}><button className="sir-btn sir-btn-lime" type="submit" disabled={busy}>{busy ? 'Working…' : label}</button></div>;

  let content;
  if (codes) content = <section className={styles.catalogPreview} aria-labelledby="codes-title">
    <h2 id="codes-title">Save your recovery codes</h2>
    <p>Each one works once if you lose your phone. Print them or keep them in a password manager. They are not shown again.</p>
    <ul className={styles.list}>{codes.map(item => <li key={item}><strong>{item}</strong></li>)}</ul>
    <div className={styles.catalogActions}><button className="sir-btn sir-btn-lime" type="button" onClick={() => setCodes(null)}>I have saved them</button></div>
  </section>;
  else if (setup) content = <form className={styles.catalogForm} onSubmit={act({ action: 'save', password, secret: setup.secret, code, contact_code: contactCode }, showCodes)}>
    <div className={`${styles.catalogFormHeading} ${styles.catalogWide}`}><strong>Add it to your authenticator app</strong>
      <p>In the app choose to enter a key by hand, time based. On your phone you can <a href={setup.uri}>open it in the app</a> instead.</p>
      <p>Key: <strong>{setup.secret.match(/.{4}/g)?.join(' ')}</strong></p></div>
    {codeField('6-digit code from the app', 7)}
    <label className={styles.catalogField}>{`6-digit code emailed to ${setup.sentTo}`}<input className={styles.catalogInput} inputMode="numeric" autoComplete="off" value={contactCode} onChange={event => setContactCode(event.target.value)} maxLength={7} required /></label>
    {submit('Turn on')}
    <div className={styles.catalogActions}><button className="sir-btn sir-btn-out" type="button" onClick={() => { setSetup(null); setCode(''); setContactCode(''); setError(''); }}>Start again</button></div>
  </form>;
  else if (status === 'verify') content = <form className={styles.catalogForm} onSubmit={act({ action: 'unlock', code }, answer => { setLeft(answer.recoveryCodesLeft ?? 0); setStatus('verified'); })}>
    <div className={`${styles.catalogFormHeading} ${styles.catalogWide}`}><strong>Enter a two-step code</strong><p>From your authenticator app, or an 8-digit recovery code. It opens the platform tools in this browser for four hours.</p></div>
    {codeField('Code', 9)}{submit('Unlock')}
  </form>;
  else if (status === 'setup' || replacing) content = <form className={styles.catalogForm} onSubmit={act({ action: 'start', password }, answer => { setContactCode(''); setSetup(answer as Setup); })}>
    <div className={`${styles.catalogFormHeading} ${styles.catalogWide}`}><strong>{replacing ? 'Replace your authenticator' : 'Set up two-step sign-in'}</strong><p>You need an authenticator app on your phone, such as Google Authenticator, Microsoft Authenticator or 1Password. We also email you a code to make sure it is you.</p></div>
    {passwordField}{submit('Continue')}
  </form>;
  else content = <>
    <p className={styles.catalogSuccess} role="status">The platform tools are open in this browser. {left} recovery codes left.</p>
    <div className={styles.catalogActions}>
      <Link className="sir-btn sir-btn-lime" href={next}>Continue</Link>
      <button className="sir-btn sir-btn-out" type="button" disabled={busy} onClick={() => void act({ action: 'lock' }, () => setStatus('verify'))()}>Lock now</button>
      <button className="sir-btn sir-btn-out" type="button" onClick={() => setReplacing(true)}>Replace authenticator</button>
    </div>
    <form className={styles.catalogForm} onSubmit={act({ action: 'codes', password }, showCodes)}>
      <div className={`${styles.catalogFormHeading} ${styles.catalogWide}`}><strong>New recovery codes</strong><p>The old ones stop working.</p></div>
      {passwordField}{submit('Make new codes')}
    </form>
  </>;

  return <div className={styles.catalog}>
    <header className={styles.hero}><div><span className={styles.eyebrow}>SIR. NETWORK / PLATFORM</span><h1>Platform security<span className="sir-dot">.</span></h1><p>Revenue, member data, exports, the audit log and suspensions open only for you, with a two-step code.</p></div></header>
    {error ? <p className={styles.error} role="alert">{error}</p> : null}
    {content}
  </div>;
}
