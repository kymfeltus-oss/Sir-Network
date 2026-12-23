'use client';

import Link from 'next/link';
import { useState } from 'react';
import styles from '../OfflineWelcome.module.css';

export default function UnsubscribeClient({ token }: { token: string }) {
  const [state, setState] = useState<'ask' | 'busy' | 'done'>('ask');
  const [error, setError] = useState('');
  const leave = async () => {
    setState('busy'); setError('');
    try {
      const response = await fetch(`/api/live/alerts/unsubscribe?token=${encodeURIComponent(token)}`, { method: 'POST' });
      if (!response.ok) throw new Error((await response.json().catch(() => ({})) as { detail?: string }).detail || 'That did not work. Please try again.');
      setState('done');
    } catch (caught) {
      setError(caught instanceof TypeError ? 'No connection. Please try again.' : caught instanceof Error ? caught.message : 'That did not work. Please try again.');
      setState('ask');
    }
  };
  return <div className={styles.page}><main className={styles.main} id="main">
    <div className={styles.copy}>
      <h1>{state === 'done' ? 'You’re off the list' : 'Stop live alerts?'}</h1>
      <p className={styles.lead}>{state === 'done' ? 'We won’t email you when we go live. You can sign up again any time.' : 'We’ll stop emailing you when SIR. NETWORK goes live.'}</p>
      {error ? <p className={styles.error} role="alert">{error}</p> : null}
      <div className={styles.links}>
        {state === 'done' ? null : <button className="sir-pill" type="button" onClick={() => void leave()} disabled={state === 'busy'}>{state === 'busy' ? 'Stopping…' : 'Unsubscribe'}</button>}
        <Link className="sir-pill sir-pill-gold" href="/">Go to SIR. NETWORK</Link>
      </div>
    </div>
  </main></div>;
}
