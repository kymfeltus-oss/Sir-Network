'use client';

import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import type { LiveGiftItem } from './useLiveFeed';
import styles from './LiveOverlay.module.css';

type Visual = { id: string; event: LiveGiftItem; kind: 'trail' | 'mid' | 'combo'; drift: number; delay: number };

function Asset({ event, className }: { event: LiveGiftItem; className?: string }) {
  if (event.assetType === 'unicode') return <span className={className} aria-hidden="true">{event.assetValue || event.fallbackEmoji}</span>;
  const source = event.assetValue.startsWith('/') || event.assetValue.startsWith('https://') ? event.assetValue : '';
  return source ? <img className={className} src={source} alt="" /> : <span className={className} aria-hidden="true">{event.fallbackEmoji}</span>;
}

export default function GiftAnimationLayer({ events }: { events: LiveGiftItem[] }) {
  const [visuals, setVisuals] = useState<Visual[]>([]);
  const [banner, setBanner] = useState<LiveGiftItem | null>(null);
  const [high, setHigh] = useState<LiveGiftItem | null>(null);
  const [reducedMotion, setReducedMotion] = useState(false);
  const seen = useRef(new Set<string>());
  const highQueue = useRef<LiveGiftItem[]>([]);
  const highPlaying = useRef(false);

  useEffect(() => {
    const query = window.matchMedia('(prefers-reduced-motion: reduce)');
    const update = () => setReducedMotion(query.matches);
    update();
    query.addEventListener?.('change', update);
    return () => query.removeEventListener?.('change', update);
  }, []);

  const finishHigh = useCallback(() => {
    const next = highQueue.current.shift() || null;
    if (next) {
      setHigh(next);
      window.setTimeout(finishHigh, 5200);
    } else {
      highPlaying.current = false;
      setHigh(null);
    }
  }, []);

  const playHigh = useCallback((event: LiveGiftItem) => {
    if (highPlaying.current) {
      highQueue.current.push(event);
      return;
    }
    highPlaying.current = true;
    setHigh(event);
    window.setTimeout(finishHigh, 5200);
  }, [finishHigh]);

  const addEvent = useCallback((event: LiveGiftItem) => {
    const key = event.clientRequestId || String(event.id);
    if (seen.current.has(key)) return;
    seen.current.add(key);
    setBanner(event);
    window.setTimeout(() => setBanner(current => current?.clientRequestId === event.clientRequestId ? null : current), 4200);
    if (reducedMotion) return;
    if (event.tier === 'high') {
      playHigh(event);
      return;
    }
    const amount = event.tier === 'low' ? Math.min(6, 3 + Math.floor(Math.random() * 4)) : 1;
    const next: Visual[] = Array.from({ length: amount }, (_, index) => ({
      id: `${key}-${index}`,
      event,
      kind: event.comboCount > 1 && index === amount - 1 ? 'combo' : event.tier === 'mid' ? 'mid' : 'trail',
      drift: Math.round((Math.random() - 0.5) * 150),
      delay: index * 70,
    }));
    setVisuals(current => [...current, ...next].slice(-40));
    next.forEach(item => window.setTimeout(() => setVisuals(current => current.filter(candidate => candidate.id !== item.id)), 4600 + item.delay));
  }, [playHigh, reducedMotion]);

  useEffect(() => {
    events.forEach(addEvent);
  }, [addEvent, events]);

  return <div className={styles.animationLayer} aria-live="polite">
    {banner ? <div className={styles.giftBanner}><Asset event={banner} className={styles.bannerAsset} /><span><strong>@{banner.sender}</strong> sent {banner.giftName}{banner.quantity > 1 ? ` ×${banner.quantity}` : ''}</span></div> : null}
    <div className={styles.trails}>
      {visuals.map(item => <div className={`${styles.visual} ${styles[item.kind]}`} key={item.id} style={{ '--gift-drift': `${item.drift}px`, '--gift-delay': `${item.delay}ms` } as CSSProperties}><Asset event={item.event} className={styles.visualAsset} />{item.kind === 'combo' ? <b>x{item.event.comboCount}</b> : null}</div>)}
    </div>
    {high ? <div className={styles.centerBurst}><div className={styles.burstRing} /><Asset event={high} className={styles.burstAsset} /><strong>@{high.sender} · {high.giftName}</strong><span>{high.coinsTotal.toLocaleString()} coins</span></div> : null}
  </div>;
}

