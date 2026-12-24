'use client';

import { useEffect, useState } from 'react';
import { api, post } from '../social/socialApi';
import styles from './AccountCenter.module.css';

type Person = { id: number; handle: string; name: string };

/** Everyone the member has blocked, each with an Unblock button. */
export default function BlockedAccounts() {
  const [people, setPeople] = useState<Person[] | null>(null);
  const [busy, setBusy] = useState(0);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    api<{ items: Person[] }>('/api/social/blocked').then(result => { if (!cancelled) setPeople(result.items); }).catch(cause => { if (!cancelled) setError(cause instanceof Error ? cause.message : 'Blocked accounts could not load.'); });
    return () => { cancelled = true; };
  }, []);

  const unblock = async (person: Person) => {
    setBusy(person.id); setError(''); setMessage('');
    try {
      await post(`/api/social/accounts/${person.id}/block`, { active: false });
      setPeople(current => current && current.filter(entry => entry.id !== person.id));
      setMessage(`@${person.handle} is unblocked.`);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Unblock failed.'); }
    finally { setBusy(0); }
  };

  return <>
    {people?.length ? <div className={styles.sessionList}>{people.map(person => <div className={styles.session} key={person.id}><span><strong>{person.name || person.handle}</strong><small>@{person.handle}</small></span><button className={styles.button} type="button" disabled={busy === person.id} onClick={() => void unblock(person)} aria-label={`Unblock @${person.handle}`}>{busy === person.id ? 'Unblocking…' : 'Unblock'}</button></div>)}</div> : null}
    <p className={styles.muted} role="status">{message || (people && !people.length ? "You haven't blocked anyone. To block someone, open the three-dot menu on their post or profile." : people || error ? '' : 'Loading…')}</p>
    {error ? <p className={styles.error} role="alert">{error}</p> : null}
  </>;
}
