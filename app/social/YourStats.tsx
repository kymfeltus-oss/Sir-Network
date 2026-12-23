'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { api } from './socialApi';
import type { FeedProfile } from './SocialShared';
import css from './Feed.module.css';

type Totals = { likes: number; comments: number; story_views: number };

/**
 * The member's own totals, shown only on their own profile. The API answers for the signed-in member alone.
 * Posts and followers come from the profile itself, so they always match the numbers in its header.
 */
export default function YourStats({ account }: { account: FeedProfile }) {
  const [totals, setTotals] = useState<Totals | null>(null);
  const [failed, setFailed] = useState(false);
  const load = useCallback(() => {
    setFailed(false);
    api<Totals>('/api/social/analytics').then(setTotals).catch(() => setFailed(true));
  }, []);
  useEffect(load, [load]);

  const rows: Array<[string, number | undefined]> = [
    ['Posts', Number(account.posts || 0)], ['Followers', Number(account.followers || 0)],
    ['Likes received', totals?.likes], ['Comments received', totals?.comments], ['Story views', totals?.story_views]
  ];
  return <section className={css.yourStats} aria-labelledby="your-stats-title">
    <div className={css.yourStatsHead}>
      <div><h2 id="your-stats-title">Your stats</h2><p>Only you can see this section.</p></div>
      <Link className={css.profileButton} href="/wallet">Open wallet</Link>
    </div>
    <dl>{rows.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value === undefined ? (failed ? '—' : '…') : value.toLocaleString()}</dd></div>)}</dl>
    {failed ? <p className={css.yourStatsError} role="alert">Some stats could not load. <button type="button" className={css.textButton} onClick={load}>Try again</button></p> : null}
  </section>;
}
