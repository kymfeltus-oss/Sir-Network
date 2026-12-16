'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import GiftAnimationLayer from './GiftAnimationLayer';
import { useLiveFeed, type LiveGiftItem } from './useLiveFeed';
import styles from './LiveOverlay.module.css';

type CatalogGift = {
  id: string;
  name: string;
  coinCost: number;
  assetType: string;
  assetValue: string;
  fallbackEmoji: string;
  tier: string;
};

type Bundle = { id: string; name: string; totalCoins: number; priceCents: number; currency: string; bonusCoins: number };

function requestId() {
  if (typeof globalThis.crypto?.randomUUID === 'function') return globalThis.crypto.randomUUID();
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

async function responseMessage(response: Response, fallback: string) {
  const body = await response.json().catch(() => ({})) as { detail?: string; error?: string };
  return body.detail || body.error || `${fallback} (${response.status}).`;
}

function CatalogAsset({ gift }: { gift: CatalogGift }) {
  if (gift.assetType === 'unicode') return <span className={styles.giftAsset} aria-hidden="true">{gift.assetValue || gift.fallbackEmoji}</span>;
  const source = gift.assetValue.startsWith('/') || gift.assetValue.startsWith('https://') ? gift.assetValue : '';
  return source ? <img className={styles.giftAsset} src={source} alt="" /> : <span className={styles.giftAsset} aria-hidden="true">{gift.fallbackEmoji}</span>;
}

function money(cents: number, currency: string) {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: currency.toUpperCase() }).format(cents / 100);
}

export default function LiveOverlay() {
  const { feed, refresh } = useLiveFeed(true);
  const [catalog, setCatalog] = useState<CatalogGift[]>([]);
  const [bundles, setBundles] = useState<Bundle[]>([]);
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [trayOpen, setTrayOpen] = useState(false);
  const [coinsOpen, setCoinsOpen] = useState(false);
  const [composer, setComposer] = useState('');
  const [busy, setBusy] = useState('');
  const [status, setStatus] = useState('');
  const combo = useRef<{ giftId: string; comboId: string; count: number; expires: number } | null>(null);

  useEffect(() => {
    if (!feed.live) return;
    let cancelled = false;
    setCatalogLoading(true);
    fetch('/api/gifts/catalog', { cache: 'no-store' })
      .then(async response => {
        if (!response.ok) throw new Error(await responseMessage(response, 'Gift catalog unavailable'));
        return response.json() as Promise<{ gifts?: CatalogGift[] }>;
      })
      .then(body => { if (!cancelled) setCatalog(Array.isArray(body.gifts) ? body.gifts : []); })
      .catch(() => { if (!cancelled) setCatalog([]); })
      .finally(() => { if (!cancelled) setCatalogLoading(false); });
    return () => { cancelled = true; };
  }, [feed.live]);

  const sendChat = useCallback(async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const body = composer.trim();
    if (!body || busy) return;
    setBusy('chat');
    setStatus('');
    try {
      const response = await fetch('/api/live/chat', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ body }) });
      if (!response.ok) throw new Error(await responseMessage(response, 'Chat message was not sent'));
      setComposer('');
      await refresh();
    } catch (cause) {
      setStatus(cause instanceof Error ? cause.message : 'Chat message was not sent.');
    } finally {
      setBusy('');
    }
  }, [busy, composer, refresh]);

  const sendReaction = useCallback(async (reaction: string) => {
    if (busy) return;
    setBusy(`reaction:${reaction}`);
    setStatus('');
    try {
      const response = await fetch('/api/live/reactions', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reaction, clientRequestId: requestId() }) });
      if (!response.ok) throw new Error(await responseMessage(response, 'Reaction was not sent'));
      await refresh();
    } catch (cause) {
      setStatus(cause instanceof Error ? cause.message : 'Reaction was not sent.');
    } finally {
      setBusy('');
    }
  }, [busy, refresh]);

  const sendGift = useCallback(async (gift: CatalogGift) => {
    if (busy) return;
    const now = Date.now();
    const current = combo.current;
    const nextCount = current && current.giftId === gift.id && current.expires > now ? current.count >= 3 ? 1 : current.count + 1 : 1;
    const comboId = current && current.giftId === gift.id && current.expires > now ? current.comboId : requestId();
    combo.current = { giftId: gift.id, comboId, count: nextCount, expires: now + 7000 };
    setBusy(`gift:${gift.id}`);
    setStatus('');
    try {
      const response = await fetch('/api/live/gifts', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ giftId: gift.id, quantity: 1, comboId, comboCount: nextCount, clientRequestId: requestId() }) });
      if (!response.ok) throw new Error(await responseMessage(response, 'Gift was not sent'));
      setStatus(`${gift.name} sent${nextCount > 1 ? ` · x${nextCount} combo` : ''}.`);
      await refresh();
    } catch (cause) {
      setStatus(cause instanceof Error ? cause.message : 'Gift was not sent.');
    } finally {
      setBusy('');
    }
  }, [busy, refresh]);

  const openCoins = useCallback(async () => {
    setCoinsOpen(true);
    if (bundles.length) return;
    try {
      const response = await fetch('/api/coins/bundles', { cache: 'no-store' });
      if (!response.ok) throw new Error(await responseMessage(response, 'Coin bundles unavailable'));
      const body = await response.json() as { bundles?: Bundle[] };
      setBundles(Array.isArray(body.bundles) ? body.bundles : []);
    } catch (cause) {
      setStatus(cause instanceof Error ? cause.message : 'Coin bundles unavailable.');
    }
  }, [bundles.length]);

  const reactionCounts = useMemo(() => feed.reactions.reduce<Record<string, number>>((counts, reaction) => {
    counts[reaction.reaction] = (counts[reaction.reaction] || 0) + 1;
    return counts;
  }, {}), [feed.reactions]);

  if (!feed.live) return null;

  return <div className={styles.root} aria-label="Live engagement overlay">
    <GiftAnimationLayer gifts={feed.gifts} reactions={feed.reactions} />

    {feed.supporters[0] ? <div className={styles.supporter}>Top supporter · @{feed.supporters[0].sender} · {feed.supporters[0].coins.toLocaleString()} coins</div> : null}

    <div className={styles.rail}>
      <div className={styles.messages} aria-live="polite">
        {feed.chat.slice(-8).map(message => <div className={styles.message} key={message.id}><strong>@{message.author}</strong> {message.body}</div>)}
      </div>
      <div className={styles.controls}>
        <form className={styles.composerRow} onSubmit={sendChat}>
          <input className={styles.composer} value={composer} onChange={event => setComposer(event.target.value)} maxLength={500} placeholder="Say something…" aria-label="Live chat message" />
          <button className={styles.sendButton} type="submit" disabled={!composer.trim() || Boolean(busy)}>Send</button>
        </form>
        <div className={styles.actionRow}>
          {(['heart', 'fire', 'clap', 'wow'] as const).map(reaction => <button className={styles.reactionButton} type="button" key={reaction} onClick={() => void sendReaction(reaction)} disabled={Boolean(busy)} aria-label={`Send ${reaction} reaction`}>{reaction === 'heart' ? '❤' : reaction === 'fire' ? '🔥' : reaction === 'clap' ? '👏' : '🤯'}<span>{reactionCounts[reaction] || ''}</span></button>)}
          <button className={styles.giftButton} type="button" onClick={() => setTrayOpen(current => !current)} disabled={Boolean(busy)}>🎁 Gift</button>
          <button className={styles.coinsButton} type="button" onClick={() => void openCoins()}>＋ Coins</button>
        </div>
      </div>
    </div>

    {status ? <div className={styles.status} role="status">{status}</div> : null}

    {trayOpen ? <section className={styles.giftTray} aria-label="Gift tray">
      <div className={styles.trayHeader}><strong>Send a gift</strong><button className={styles.closeButton} type="button" onClick={() => setTrayOpen(false)}>Close</button></div>
      {catalogLoading ? <span className={styles.trayHint}>Loading gifts…</span> : catalog.length ? <div className={styles.giftGrid}>{catalog.map(gift => <button className={styles.giftCard} type="button" key={gift.id} onClick={() => void sendGift(gift)} disabled={Boolean(busy)}><CatalogAsset gift={gift} /><span className={styles.giftName}>{gift.name}</span><span className={styles.giftCost}>{gift.coinCost.toLocaleString()} coins</span></button>)}</div> : <span className={styles.trayHint}>Gifts are unavailable right now.</span>}
    </section> : null}

    {coinsOpen ? <div className={styles.modalBackdrop} role="presentation" onClick={event => { if (event.target === event.currentTarget) setCoinsOpen(false); }}>
      <section className={styles.modal} role="dialog" aria-modal="true" aria-labelledby="get-coins-title">
        <div className={styles.modalHeader}><strong id="get-coins-title">Get Coins</strong><button className={styles.closeButton} type="button" onClick={() => setCoinsOpen(false)}>Close</button></div>
        <p>Use your verified SIR wallet for live gifts. Stripe checkout opens securely from the wallet page; no payment is simulated here.</p>
        {bundles.length ? <div className={styles.bundleList}>{bundles.map(bundle => <div className={styles.bundle} key={bundle.id}><span><b>{bundle.totalCoins.toLocaleString()} coins</b><small>{bundle.name}{bundle.bonusCoins ? ` · ${bundle.bonusCoins.toLocaleString()} bonus` : ''}</small></span><a className={styles.coinsButton} href="/wallet">{money(bundle.priceCents, bundle.currency)}</a></div>)}</div> : <p>Coin checkout is not configured yet. You can still use an existing legitimate wallet balance.</p>}
        <a className={styles.coinsButton} href="/wallet">Open wallet</a>
      </section>
    </div> : null}
  </div>;
}

export type { LiveGiftItem };
