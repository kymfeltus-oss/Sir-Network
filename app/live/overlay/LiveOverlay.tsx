'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import GiftAnimationLayer from './GiftAnimationLayer';
import type { LiveFeedState, LiveGiftItem } from './useLiveFeed';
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
type WalletSnapshot = { balance: number; frozen: boolean; canPurchase: boolean; purchasesEnabled: boolean; purchaseMessage?: string };
type ReactionName = 'like' | 'heart' | 'fire' | 'clap' | 'wow';

const REACTIONS: { name: ReactionName; glyph: string; label: string }[] = [
  { name: 'like', glyph: '👍', label: 'Like' },
  { name: 'heart', glyph: '❤', label: 'Heart' },
  { name: 'fire', glyph: '🔥', label: 'Fire' },
  { name: 'clap', glyph: '👏', label: 'Clap' },
  { name: 'wow', glyph: '🤯', label: 'Wow' },
];

const COMBO_STEPS = [1, 2, 3, 5] as const;

function nextCombo(current: { giftId: string; comboId: string; count: number; expires: number } | null, giftId: string, now: number) {
  const active = current?.giftId === giftId && current.expires > now;
  if (!active) return { comboId: requestId(), count: 1 };
  const index = COMBO_STEPS.indexOf(current.count as (typeof COMBO_STEPS)[number]);
  if (index < 0 || index === COMBO_STEPS.length - 1) return { comboId: requestId(), count: 1 };
  return { comboId: current.comboId, count: COMBO_STEPS[index + 1] };
}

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

/* The feed comes from LiveRoom, which polls it once for both the overlay and its own live-status check, so the video
   and the chat/gift layer always read the same snapshot. */
export default function LiveOverlay({ feedState }: { feedState: LiveFeedState }) {
  const { feed, loaded, refresh } = feedState;
  const [catalog, setCatalog] = useState<CatalogGift[]>([]);
  const [bundles, setBundles] = useState<Bundle[]>([]);
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [trayOpen, setTrayOpen] = useState(false);
  const [coinsOpen, setCoinsOpen] = useState(false);
  const [composer, setComposer] = useState('');
  const [busy, setBusy] = useState('');
  const [status, setStatus] = useState('');
  const [wallet, setWallet] = useState<WalletSnapshot | null>(null);
  const [walletLoading, setWalletLoading] = useState(false);
  const [walletMessage, setWalletMessage] = useState('');
  const [bundlesLoaded, setBundlesLoaded] = useState(false);
  const [purchasesEnabled, setPurchasesEnabled] = useState<boolean | null>(null);
  const combo = useRef<{ giftId: string; comboId: string; count: number; expires: number } | null>(null);

  const loadWallet = useCallback(async () => {
    setWalletLoading(true);
    try {
      const response = await fetch('/api/wallet', { cache: 'no-store', credentials: 'include' });
      if (response.status === 401) {
        setWallet(null);
        setWalletMessage('Sign in to use coins and send gifts.');
        return;
      }
      if (!response.ok) throw new Error(await responseMessage(response, 'Wallet unavailable'));
      const body = await response.json() as Partial<WalletSnapshot>;
      setWallet({
        balance: Number.isFinite(Number(body.balance)) ? Math.max(0, Number(body.balance)) : 0,
        frozen: body.frozen === true,
        canPurchase: body.canPurchase !== false,
        purchasesEnabled: body.purchasesEnabled === true,
        purchaseMessage: typeof body.purchaseMessage === 'string' ? body.purchaseMessage : undefined,
      });
      setWalletMessage('');
    } catch (cause) {
      setWallet(null);
      setWalletMessage(cause instanceof Error ? cause.message : 'Wallet unavailable.');
    } finally {
      setWalletLoading(false);
    }
  }, []);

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

  useEffect(() => {
    if (!feed.live) {
      setWallet(null);
      setWalletMessage('');
      return;
    }
    let cancelled = false;
    let timer: number | undefined;
    const poll = async () => {
      await loadWallet();
      if (!cancelled) timer = window.setTimeout(() => void poll(), 8000);
    };
    void poll();
    return () => {
      cancelled = true;
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [feed.live, loadWallet]);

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
    if (wallet?.frozen) {
      setStatus('Your wallet is temporarily unavailable for gifts.');
      return;
    }
    if (wallet && wallet.balance < gift.coinCost) {
      setStatus(`You need ${gift.coinCost.toLocaleString()} coins, but your wallet has ${wallet.balance.toLocaleString()}. Open ＋ Coins to top up.`);
      return;
    }
    const now = Date.now();
    const current = combo.current;
    const next = nextCombo(current, gift.id, now);
    const nextCount = next.count;
    const comboId = next.comboId;
    combo.current = { giftId: gift.id, comboId, count: nextCount, expires: now + 7000 };
    setBusy(`gift:${gift.id}`);
    setStatus('');
    try {
      const response = await fetch('/api/live/gifts', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ giftId: gift.id, quantity: 1, comboId, comboCount: nextCount, clientRequestId: requestId() }) });
      if (!response.ok) throw new Error(await responseMessage(response, 'Gift was not sent'));
      setStatus(`${gift.name} sent${nextCount > 1 ? ` · x${nextCount} combo` : ''}.`);
      await Promise.all([refresh(), loadWallet()]);
    } catch (cause) {
      combo.current = null;
      setStatus(cause instanceof Error ? cause.message : 'Gift was not sent.');
    } finally {
      setBusy('');
    }
  }, [busy, loadWallet, refresh, wallet]);

  const openCoins = useCallback(async () => {
    setCoinsOpen(true);
    void loadWallet();
    if (bundlesLoaded) return;
    try {
      const response = await fetch('/api/coins/bundles', { cache: 'no-store' });
      if (!response.ok) throw new Error(await responseMessage(response, 'Coin bundles unavailable'));
      const body = await response.json() as { bundles?: Bundle[]; purchasesEnabled?: boolean };
      setBundles(Array.isArray(body.bundles) ? body.bundles : []);
      setPurchasesEnabled(body.purchasesEnabled === true);
      setBundlesLoaded(true);
    } catch (cause) {
      setStatus(cause instanceof Error ? cause.message : 'Coin bundles unavailable.');
    }
  }, [bundlesLoaded, loadWallet]);

  const reactionCounts = useMemo(() => feed.reactions.reduce<Record<string, number>>((counts, reaction) => {
    counts[reaction.reaction] = (counts[reaction.reaction] || 0) + 1;
    return counts;
  }, {}), [feed.reactions]);
  const walletNotice = wallet?.purchaseMessage || walletMessage;

  if (!feed.live) return null;

  return <div className={styles.root} aria-label="Live engagement overlay">
    <GiftAnimationLayer gifts={feed.gifts} reactions={feed.reactions} ready={loaded} />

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
          {REACTIONS.map(reaction => <button className={styles.reactionButton} type="button" key={reaction.name} onClick={() => void sendReaction(reaction.name)} disabled={Boolean(busy)} aria-label={`Send ${reaction.label} reaction`}>{reaction.glyph}<span>{reactionCounts[reaction.name] || ''}</span></button>)}
          <button className={styles.giftButton} type="button" onClick={() => setTrayOpen(current => !current)} disabled={Boolean(busy)}>🎁 Gift</button>
          <button className={styles.coinsButton} type="button" onClick={() => void openCoins()}>＋ Coins</button>
        </div>
      </div>
    </div>

    {status ? <div className={styles.status} role="status">{status}</div> : null}

    {trayOpen ? <section className={styles.giftTray} aria-label="Gift tray">
      <div className={styles.trayHeader}><strong>Send a gift</strong><button className={styles.closeButton} type="button" onClick={() => setTrayOpen(false)}>Close</button></div>
      <div className={styles.trayMeta}>
        <span>{walletLoading ? 'Checking wallet…' : wallet ? `${wallet.balance.toLocaleString()} coins available` : 'Wallet balance unavailable'}</span>
        <span>Combo taps: x1 → x2 → x3 → x5</span>
      </div>
      {walletNotice ? <p className={styles.walletState} role="status">{walletNotice}</p> : null}
      {catalogLoading ? <span className={styles.trayHint}>Loading gifts…</span> : catalog.length ? <div className={styles.giftGrid}>{catalog.map(gift => <button className={styles.giftCard} type="button" key={gift.id} onClick={() => void sendGift(gift)} disabled={Boolean(busy)}><CatalogAsset gift={gift} /><span className={styles.giftName}>{gift.name}</span><span className={styles.giftCost}>{gift.coinCost.toLocaleString()} coins</span></button>)}</div> : <span className={styles.trayHint}>Gifts are unavailable right now.</span>}
      {feed.supporters.length ? <div className={styles.supporterList}><span className={styles.listLabel}>TOP SUPPORTERS</span>{feed.supporters.slice(0, 3).map((supporter, index) => <div className={styles.supporterRow} key={`${supporter.sender}-${index}`}><span>#{index + 1} @{supporter.sender}</span><b>{supporter.coins.toLocaleString()} coins</b></div>)}</div> : null}
      {feed.gifts.length ? <div className={styles.giftHistory}><span className={styles.listLabel}>RECENT GIFTS</span>{feed.gifts.slice(-5).reverse().map(gift => <div className={styles.historyRow} key={gift.id}><span>@{gift.sender} · {gift.giftName}{gift.quantity > 1 ? ` ×${gift.quantity}` : ''}</span><b>{gift.coinsTotal.toLocaleString()}</b></div>)}</div> : null}
    </section> : null}

    {coinsOpen ? <div className={styles.modalBackdrop} role="presentation" onClick={event => { if (event.target === event.currentTarget) setCoinsOpen(false); }}>
      <section className={styles.modal} role="dialog" aria-modal="true" aria-labelledby="get-coins-title">
        <div className={styles.modalHeader}><strong id="get-coins-title">Get Coins</strong><button className={styles.closeButton} type="button" onClick={() => setCoinsOpen(false)}>Close</button></div>
        <p>Use your verified SIR wallet for live gifts. Stripe checkout opens securely from the wallet page; no payment is simulated here.</p>
        <div className={styles.walletState}>{walletLoading ? 'Checking wallet…' : wallet ? `Current balance: ${wallet.balance.toLocaleString()} coins` : walletNotice || 'Sign in to view your wallet balance.'}</div>
        {purchasesEnabled === false ? <p className={styles.walletState}>Coin purchases are not configured yet. Existing legitimate wallet balances remain usable.</p> : null}
        {bundles.length ? <div className={styles.bundleList}>{bundles.map(bundle => <div className={styles.bundle} key={bundle.id}><span><b>{bundle.totalCoins.toLocaleString()} coins</b><small>{bundle.name}{bundle.bonusCoins ? ` · ${bundle.bonusCoins.toLocaleString()} bonus` : ''}</small></span><a className={styles.coinsButton} href="/wallet">{purchasesEnabled === false ? 'Open wallet' : money(bundle.priceCents, bundle.currency)}</a></div>)}</div> : <p>Coin checkout is not configured yet. You can still use an existing legitimate wallet balance.</p>}
        <a className={styles.coinsButton} href="/wallet">Open wallet</a>
      </section>
    </div> : null}
  </div>;
}

export type { LiveGiftItem };
