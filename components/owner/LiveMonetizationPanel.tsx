'use client';

import { useCallback, useEffect, useState } from 'react';
import styles from './LiveMonetizationPanel.module.css';

type Earnings = {
  earnedCoins: number;
  lifetimeEarnedCoins: number;
  liveCoins: number;
  liveGiftCount: number;
  topGifts: { name: string; quantity: number; coins: number }[];
};

export default function LiveMonetizationPanel() {
  const [earnings, setEarnings] = useState<Earnings | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const response = await fetch('/api/live/gifts/summary', { cache: 'no-store', credentials: 'include' });
      if (!response.ok) throw new Error('Live earnings are unavailable.');
      setEarnings(await response.json() as Earnings);
      setError('');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Live earnings are unavailable.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => void load(), 10_000);
    return () => window.clearInterval(timer);
  }, [load]);

  return <section className={styles.panel} aria-labelledby="live-earnings-title">
    <div className={styles.heading}><div><span className={styles.eyebrow}>LIVE ECONOMY</span><h2 id="live-earnings-title">Earnings.</h2></div><button className={styles.refresh} type="button" onClick={() => void load()} disabled={loading}>{loading ? 'Loading…' : 'Refresh'}</button></div>
    {error ? <p className={styles.error} role="alert">{error}</p> : null}
    <div className={styles.metrics}>
      <div><span>Available</span><strong>{earnings ? earnings.earnedCoins.toLocaleString() : '—'}</strong><small>creator coins</small></div>
      <div><span>On air</span><strong>{earnings ? earnings.liveCoins.toLocaleString() : '—'}</strong><small>coins this broadcast</small></div>
      <div><span>Gifts</span><strong>{earnings ? earnings.liveGiftCount.toLocaleString() : '—'}</strong><small>sent on air</small></div>
    </div>
    <div className={styles.lifetime}><span>Lifetime earned</span><b>{earnings ? earnings.lifetimeEarnedCoins.toLocaleString() : '—'} coins</b></div>
    <div className={styles.top}><span className={styles.label}>TOP GIFTS</span>{earnings?.topGifts.length ? earnings.topGifts.map(gift => <div className={styles.row} key={gift.name}><span><b>{gift.name}</b><small>{gift.quantity.toLocaleString()} sent</small></span><strong>{gift.coins.toLocaleString()}</strong></div>) : <p className={styles.muted}>No gift earnings recorded yet.</p>}</div>
  </section>;
}
