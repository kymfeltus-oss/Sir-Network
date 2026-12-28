'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Avatar, profileHref, type FeedUser } from './SocialShared';
import { api, post as send } from './socialApi';
import css from './Feed.module.css';

type Suggestion = { id: number; handle: string; name: string; avatar_url: string; is_private: boolean; following: boolean; requested: boolean; designation: string };
const HIDE_FOR = 7 * 86_400_000;
const hiddenKey = (id: number) => `sir-follow-suggestions-hidden:${id}`;

/** People to follow, in the feed: Sir William and Kym first, then other members. Nobody is followed without a press, and
    the list stays away for a week once it is closed. */
export default function FollowSuggestions({ me }: { me: FeedUser }) {
  const [people, setPeople] = useState<Suggestion[]>([]);
  const [busy, setBusy] = useState(0);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    try { if (Number(localStorage.getItem(hiddenKey(me.id)) || 0) > Date.now()) return; } catch { /* Without storage it is shown. */ }
    // The feed works without it, so a failure shows nothing.
    api<Suggestion[]>('/api/users/suggested?new=1&limit=5').then(items => { if (!cancelled) setPeople(items); }).catch(() => undefined);
    return () => { cancelled = true; };
  }, [me.id]);

  const toggle = async (person: Suggestion) => {
    setBusy(person.id); setError('');
    try {
      const result = await send<{ following: boolean; requested: boolean }>(`/api/social/accounts/${person.id}/follow`, { active: !(person.following || person.requested) });
      setPeople(current => current.map(entry => entry.id === person.id ? { ...entry, following: result.following, requested: result.requested } : entry));
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'That did not work. Try again.'); } finally { setBusy(0); }
  };
  const hide = () => { setPeople([]); try { localStorage.setItem(hiddenKey(me.id), String(Date.now() + HIDE_FOR)); } catch { /* It comes back next time. */ } };

  if (!people.length) return null;
  return <section className={css.suggestions} aria-label="People to follow">
    <div className={css.viewHead}><h2>Follow the SIR. NETWORK family</h2><button type="button" className={css.textButton} onClick={hide}>Not now</button></div>
    {error ? <p role="alert">{error}</p> : null}
    <ul className={css.people}>{people.map(person => {
      const state = person.following ? 'Following' : person.requested ? 'Requested' : person.is_private ? 'Request' : 'Follow';
      const followed = person.following || person.requested;
      return <li key={person.id}>
        <Link href={profileHref(person.handle)} className={css.person}><Avatar src={person.avatar_url} name={person.name} size={48} /><span><strong>{person.name || person.handle}</strong><span>{person.designation || `@${person.handle}`}</span></span></Link>
        <button type="button" className={`${css.profileButton} ${followed ? '' : css.profileButtonPrimary}`} disabled={busy === person.id} onClick={() => void toggle(person)} aria-label={`${state} ${person.handle}`}>{state}</button>
      </li>;
    })}</ul>
  </section>;
}
