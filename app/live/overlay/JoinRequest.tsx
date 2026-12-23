'use client';

import { Hand, X } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import styles from './JoinRequest.module.css';

type JoinState = {
  open: boolean;
  signedIn: boolean;
  status: 'none' | 'requested' | 'admitted' | 'connected';
  position: number | null;
  ended: 'left' | 'removed' | 'declined' | null;
  askAgainIn: number;
};

const POLL_MS = 4_000;
const LOGIN_HREF = `/account?mode=login&returnTo=${encodeURIComponent('/live/stream')}`;
const STAGE_HREF = '/live/guest?from=request';

function endedMessage(previous: JoinState['status'], ended: JoinState['ended']) {
  if (ended === 'declined') return "The host can't bring you on right now. You can ask again in 2 minutes.";
  if (ended === 'removed') return 'The host ended your spot on stage.';
  if (previous === 'admitted') return 'Your spot was given up because you did not come on in time. You can ask again.';
  return 'Your request ended because this page was closed or asleep too long. You can ask again.';
}

/* Request to join: a viewer asks to come on stage and keeps watching while they wait. It reads the viewer's request once,
   then polls only while one is open, which also keeps their place in line. */
export default function JoinRequest({ live }: { live: boolean }) {
  const [state, setState] = useState<JoinState | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const statusRef = useRef<JoinState['status']>('none');
  const dialogRef = useRef<HTMLElement>(null);

  const apply = useCallback((next: JoinState) => {
    const previous = statusRef.current;
    statusRef.current = next.status;
    setState(next);
    if (previous === next.status) return;
    if (next.status === 'admitted') { setMessage(''); setSheetOpen(true); }
    else if (next.status === 'none' && previous !== 'none') { setMessage(endedMessage(previous, next.ended)); setSheetOpen(true); }
  }, []);

  const status = state?.status ?? 'none';
  const waiting = status !== 'none';
  useEffect(() => {
    if (!live) { statusRef.current = 'none'; setState(null); setSheetOpen(false); return; }
    let cancelled = false;
    let timer: number | undefined;
    const read = async () => {
      try {
        const response = await fetch('/api/live/join', { cache: 'no-store', credentials: 'include' });
        if (response.ok && !cancelled) apply(await response.json() as JoinState);
      } catch {
        // A missed read changes nothing; the next one catches up.
      }
      if (!cancelled && waiting) timer = window.setTimeout(() => void read(), POLL_MS);
    };
    if (waiting) timer = window.setTimeout(() => void read(), POLL_MS); else void read();
    return () => { cancelled = true; if (timer !== undefined) window.clearTimeout(timer); };
  }, [apply, live, waiting]);

  const send = async (action: 'ask' | 'cancel') => {
    setBusy(true);
    setMessage('');
    try {
      const response = await fetch('/api/live/join', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action }) });
      const body = await response.json().catch(() => ({})) as JoinState & { error?: string };
      if (!response.ok) throw new Error(body.error || 'That did not go through. Try again.');
      if (action === 'cancel') { statusRef.current = 'none'; setSheetOpen(false); }
      apply(body);
    } catch (cause) {
      setMessage(cause instanceof Error ? cause.message : 'That did not go through. Try again.');
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    if (!sheetOpen) return;
    dialogRef.current?.focus();
    const close = (event: KeyboardEvent) => { if (event.key === 'Escape') setSheetOpen(false); };
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [sheetOpen]);

  if (!state || (!state.open && !waiting && !sheetOpen)) return null;
  const label = status === 'requested' ? 'Waiting' : status === 'admitted' ? "You're in" : status === 'connected' ? 'On stage' : 'Join';
  return <>
    <button className={styles.button} data-status={status} type="button" onClick={() => setSheetOpen(true)} aria-haspopup="dialog" aria-label={waiting ? `Your request to join: ${label}` : 'Request to join the live'}>
      <Hand size={18} aria-hidden="true" /><span>{label}</span>
    </button>
    {sheetOpen ? <div className={styles.backdrop} role="presentation" onClick={event => { if (event.target === event.currentTarget) setSheetOpen(false); }}>
      <section className={styles.sheet} role="dialog" aria-modal="true" aria-labelledby="join-title" tabIndex={-1} ref={dialogRef}>
        <button className={styles.close} type="button" onClick={() => setSheetOpen(false)} aria-label="Close"><X size={20} aria-hidden="true" /></button>
        {status === 'admitted' ? <>
          <h2 id="join-title">The host let you in</h2>
          <p>Turn on your camera and microphone and go on stage. Your spot is held for about 90 seconds. Nobody sees or hears you until you press Go on stage.</p>
          <Link className={styles.primary} href={STAGE_HREF}>Set up my camera</Link>
          <button className={styles.secondary} type="button" disabled={busy} onClick={() => void send('cancel')}>No thanks</button>
        </> : status === 'connected' ? <>
          <h2 id="join-title">You are on stage</h2>
          <p>Your guest page is open somewhere else. Keep that page open, and leave the stage from there.</p>
        </> : status === 'requested' ? <>
          <h2 id="join-title">Request sent</h2>
          <p role="status">{state.position === 1 ? 'You are next in line.' : state.position ? `You are number ${state.position} in line.` : 'The host can see your request.'} Keep watching: we will tell you here if the host brings you on.</p>
          <button className={styles.secondary} type="button" disabled={busy} onClick={() => void send('cancel')}>Cancel request</button>
        </> : <>
          <h2 id="join-title">Ask to join the live</h2>
          <p>If the host says yes, you go on stage with your camera and microphone, and everyone watching sees and hears you. You turn them on yourself first.</p>
          {state.signedIn
            ? <button className={styles.primary} type="button" disabled={busy || !state.open} onClick={() => void send('ask')}>{busy ? 'Sending…' : state.open ? 'Request to join' : 'Requests are off right now'}</button>
            : <a className={styles.primary} href={LOGIN_HREF}>Sign in to ask</a>}
        </>}
        {message ? <p className={styles.message} role="alert">{message}</p> : null}
      </section>
    </div> : null}
  </>;
}
