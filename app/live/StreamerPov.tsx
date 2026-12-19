'use client';

import { Gift, Heart, MessageCircle, Send, Settings, Share2, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import DirectCameraViewer from './players/DirectCameraViewer';
import HlsViewer from './players/HlsViewer';
import { useLiveFeed, type LiveGiftItem } from './overlay/useLiveFeed';
import styles from './StreamerPov.module.css';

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

type StreamerPovProps = {
  live: boolean;
  playbackUrl: string | null;
  cameraChannel: string | null;
  viewerCount: number | null;
  canTest: boolean;
  onExit: () => void;
};

function requestId() {
  if (typeof globalThis.crypto?.randomUUID === 'function') return globalThis.crypto.randomUUID();
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

async function responseMessage(response: Response, fallback: string) {
  const body = await response.json().catch(() => ({})) as { detail?: string; error?: string };
  return body.detail || body.error || `${fallback} (${response.status}).`;
}

function safeAsset(value: string) {
  return value.startsWith('/') || value.startsWith('https://') ? value : '';
}

function GiftAsset({ gift, className }: { gift: Pick<CatalogGift, 'assetType' | 'assetValue' | 'fallbackEmoji'>; className?: string }) {
  if (gift.assetType === 'unicode') return <span className={className} aria-hidden="true">{gift.assetValue || gift.fallbackEmoji}</span>;
  const source = safeAsset(gift.assetValue);
  return source ? <img className={className} src={source} alt="" /> : <span className={className} aria-hidden="true">{gift.fallbackEmoji}</span>;
}

function money(cents: number, currency: string) {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: currency.toUpperCase() }).format(cents / 100);
}

function testGift(): LiveGiftItem {
  const created = Date.now();
  return {
    id: -created,
    broadcastId: 0,
    senderId: 0,
    sender: 'Test Supporter',
    recipientId: null,
    giftId: 'test-top-hat',
    giftName: 'Top Hat',
    coinCost: 0,
    assetType: 'unicode',
    assetValue: '🎩',
    fallbackEmoji: '🎩',
    tier: 'high',
    animation: 'burst',
    quantity: 1,
    coinsTotal: 0,
    creatorCoins: 0,
    comboId: `test-${created}`,
    comboCount: 1,
    clientRequestId: `test-${created}`,
    created,
    createdAt: new Date(created).toISOString(),
  };
}

export default function StreamerPov({ live, playbackUrl, cameraChannel, viewerCount, canTest, onExit }: StreamerPovProps) {
  const { feed, refresh } = useLiveFeed(live);
  const [giftQueue, setGiftQueue] = useState<LiveGiftItem[]>([]);
  const [activeGift, setActiveGift] = useState<LiveGiftItem | null>(null);
  const [activeEffect, setActiveEffect] = useState<LiveGiftItem | null>(null);
  const [catalog, setCatalog] = useState<CatalogGift[]>([]);
  const [bundles, setBundles] = useState<Bundle[]>([]);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [coinsOpen, setCoinsOpen] = useState(false);
  const [composer, setComposer] = useState('');
  const [busy, setBusy] = useState('');
  const [status, setStatus] = useState('');
  const [optionsOpen, setOptionsOpen] = useState(false);
  const composerRef = useRef<HTMLInputElement>(null);
  const seenGifts = useRef(new Set<string>());
  const hydratedGifts = useRef(false);

  const enqueueGift = useCallback((gift: LiveGiftItem) => {
    setGiftQueue((current) => [...current, gift].slice(-12));
  }, []);

  useEffect(() => {
    if (!hydratedGifts.current) {
      feed.gifts.forEach((gift) => seenGifts.current.add(`${gift.broadcastId}:${gift.id}`));
      hydratedGifts.current = true;
      return;
    }
    const fresh = feed.gifts.filter((gift) => {
      const key = `${gift.broadcastId}:${gift.id}`;
      if (seenGifts.current.has(key)) return false;
      seenGifts.current.add(key);
      return true;
    });
    fresh.forEach(enqueueGift);
  }, [enqueueGift, feed.gifts]);

  useEffect(() => {
    if (activeGift || giftQueue.length === 0) return;
    const [next, ...rest] = giftQueue;
    setGiftQueue(rest);
    setActiveGift(next);
    if (next.tier.toLowerCase() === 'high' || next.animation.toLowerCase() === 'burst') setActiveEffect(next);
  }, [activeGift, giftQueue]);

  useEffect(() => {
    if (!activeGift) return;
    const timer = window.setTimeout(() => setActiveGift(null), 4200);
    return () => window.clearTimeout(timer);
  }, [activeGift]);

  useEffect(() => {
    if (!activeEffect) return;
    const timer = window.setTimeout(() => setActiveEffect(null), 4500);
    return () => window.clearTimeout(timer);
  }, [activeEffect]);

  useEffect(() => {
    if (!drawerOpen || catalog.length) return;
    let cancelled = false;
    void fetch('/api/gifts/catalog', { cache: 'no-store' })
      .then(async (response) => {
        if (!response.ok) throw new Error(await responseMessage(response, 'Gift catalog unavailable'));
        return response.json() as Promise<{ gifts?: CatalogGift[] }>;
      })
      .then((body) => { if (!cancelled) setCatalog(Array.isArray(body.gifts) ? body.gifts : []); })
      .catch((cause) => { if (!cancelled) setStatus(cause instanceof Error ? cause.message : 'Gift catalog unavailable.'); });
    return () => { cancelled = true; };
  }, [catalog.length, drawerOpen]);

  const sendChat = useCallback(async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const body = composer.trim();
    if (!body || busy) return;
    setBusy('chat'); setStatus('');
    try {
      const response = await fetch('/api/live/chat', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ body }) });
      if (!response.ok) throw new Error(await responseMessage(response, 'Chat message was not sent'));
      setComposer(''); await refresh();
    } catch (cause) {
      setStatus(cause instanceof Error ? cause.message : 'Chat message was not sent.');
    } finally { setBusy(''); }
  }, [busy, composer, refresh]);

  const sendReaction = useCallback(async () => {
    if (busy) return;
    setBusy('reaction'); setStatus('');
    try {
      const response = await fetch('/api/live/reactions', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reaction: 'heart', clientRequestId: requestId() }) });
      if (!response.ok) throw new Error(await responseMessage(response, 'Reaction was not sent'));
      await refresh();
    } catch (cause) {
      setStatus(cause instanceof Error ? cause.message : 'Reaction was not sent.');
    } finally { setBusy(''); }
  }, [busy, refresh]);

  const sendGift = useCallback(async (gift: CatalogGift) => {
    if (busy) return;
    setBusy(`gift:${gift.id}`); setStatus('');
    try {
      const response = await fetch('/api/live/gifts', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ giftId: gift.id, quantity: 1, comboId: requestId(), comboCount: 1, clientRequestId: requestId() }) });
      if (!response.ok) throw new Error(await responseMessage(response, 'Gift was not sent'));
      setStatus(`${gift.name} sent.`); await refresh();
    } catch (cause) {
      setStatus(cause instanceof Error ? cause.message : 'Gift was not sent.');
    } finally { setBusy(''); }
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

  const shareStream = useCallback(async () => {
    const url = window.location.href;
    try {
      if (navigator.share) await navigator.share({ title: 'Live stream', url });
      else { await navigator.clipboard.writeText(url); setStatus('Live link copied.'); }
    } catch (cause) {
      if (cause instanceof DOMException && cause.name === 'AbortError') return;
      setStatus('Live link could not be shared.');
    }
  }, []);

  const count = live ? Math.max(0, viewerCount ?? feed.viewerCount ?? 0) : 0;
  const streamConnection = !live ? 'OFFLINE' : cameraChannel ? 'CAMERA FEED CONNECTED' : playbackUrl ? 'READY · LIVE PLAYBACK' : 'WAITING FOR PLAYBACK';
  const streamSource = cameraChannel ? 'Browser camera' : playbackUrl ? 'HLS playback' : 'Offline';
  const video = live && cameraChannel
    ? <DirectCameraViewer channel={cameraChannel} framed={false} immersive />
    : live && playbackUrl
      ? <HlsViewer url={playbackUrl} framed={false} immersive />
      : null;

  return <main className={styles.pov} aria-label="Streamer point of view">
    <div className={styles.videoLayer}>{video || <div className={styles.offline}><strong>LIVE STREAM OFFLINE</strong><span>The stream will appear here when the signal starts.</span></div>}</div>
    <div className={styles.videoShade} aria-hidden="true" />

    <header className={styles.topBar}>
      <div className={styles.statusGroup}>
        <span className={`${styles.liveBadge} ${live ? '' : styles.offlineBadge}`}><i />{live ? 'LIVE' : 'OFFLINE'}</span>
        <span className={styles.viewerPill}><span className={styles.viewerDot} />{count.toLocaleString()} {count === 1 ? 'viewer' : 'viewers'}</span>
        {activeGift ? <div className={styles.giftPill} role="status" aria-live="polite">{safeAsset(activeGift.senderAvatar || '') ? <img className={`${styles.avatar} ${styles.avatarImage}`} src={safeAsset(activeGift.senderAvatar || '')} alt="" /> : <span className={styles.avatar} aria-hidden="true">{activeGift.sender.slice(0, 1).toUpperCase()}</span>}<span><b>@{activeGift.sender}</b> sent a <em>{activeGift.giftName}</em></span><GiftAsset gift={activeGift} className={styles.giftIcon} /></div> : null}
      </div>
      <div className={styles.topActions}><div className={styles.optionsWrap}><button className={styles.optionsButton} type="button" onClick={() => setOptionsOpen((current) => !current)} aria-expanded={optionsOpen} aria-controls="streamer-stream-options"><Settings size={17} aria-hidden="true" /><span>Stream status</span></button>{optionsOpen ? <div className={styles.optionsMenu} id="streamer-stream-options" role="status"><strong>Stream options</strong><dl><div><dt>Connection</dt><dd>{streamConnection}</dd></div><div><dt>Source</dt><dd>{streamSource}</dd></div><div><dt>Viewer count</dt><dd>{count.toLocaleString()}</dd></div></dl></div> : null}</div><button className={styles.exitButton} type="button" onClick={onExit} aria-label="Exit Streamer POV and browse catalog"><X size={20} aria-hidden="true" /><span>Browse catalog</span></button></div>
    </header>

    {activeEffect ? <div className={styles.centerEffect} role="status" aria-live="polite"><div className={styles.effectHalo} /><GiftAsset gift={activeEffect} className={styles.effectGift} /><strong>{activeEffect.giftName}</strong><span>@{activeEffect.sender} sent a premium gift</span></div> : null}

    <section className={styles.chatOverlay} aria-label="Live chat">
      <div className={styles.chatList} aria-live="polite">
        {feed.chat.slice(-8).map((message) => <div className={styles.chatMessage} key={message.id}><strong>@{message.author}</strong><span>{message.body}</span></div>)}
      </div>
      <form className={styles.composer} onSubmit={sendChat}>
        <input ref={composerRef} value={composer} onChange={(event) => setComposer(event.target.value)} maxLength={500} placeholder="Say something…" aria-label="Live chat message" />
        <button type="submit" disabled={!composer.trim() || Boolean(busy)} aria-label="Send chat message"><Send size={17} aria-hidden="true" /></button>
      </form>
    </section>

    <nav className={styles.actionRail} aria-label="Live actions">
      <button type="button" onClick={() => void sendReaction()} disabled={Boolean(busy)} aria-label="Like the live stream"><Heart size={24} aria-hidden="true" /><span>Like</span></button>
      <button type="button" onClick={() => composerRef.current?.focus()} aria-label="Focus live chat"><MessageCircle size={24} aria-hidden="true" /><span>Chat</span></button>
      <button type="button" onClick={() => setDrawerOpen(true)} aria-label="Open gifts and coins"><Gift size={24} aria-hidden="true" /><span>Gift</span></button>
      <button type="button" onClick={() => void shareStream()} aria-label="Share live stream"><Share2 size={24} aria-hidden="true" /><span>Share</span></button>
      {canTest ? <button className={styles.testButton} type="button" onClick={() => enqueueGift(testGift())} aria-label="Test gift overlay">Test</button> : null}
    </nav>

    {status ? <div className={styles.status} role="status">{status}</div> : null}

    {drawerOpen ? <div className={styles.drawerBackdrop} role="presentation" onClick={(event) => { if (event.target === event.currentTarget) setDrawerOpen(false); }}>
      <section className={styles.drawer} role="dialog" aria-modal="true" aria-labelledby="streamer-gifts-title">
        <div className={styles.drawerHeader}><div><span className={styles.drawerKicker}>LIVE SUPPORT</span><h2 id="streamer-gifts-title">Send a gift</h2></div><button type="button" className={styles.closeButton} onClick={() => setDrawerOpen(false)} aria-label="Close gifts drawer"><X size={20} aria-hidden="true" /></button></div>
        {catalog.length ? <div className={styles.giftGrid}>{catalog.map((gift) => <button className={styles.giftCard} type="button" key={gift.id} onClick={() => void sendGift(gift)} disabled={Boolean(busy)}><GiftAsset gift={gift} className={styles.drawerGiftIcon} /><span>{gift.name}</span><small>{gift.coinCost.toLocaleString()} coins</small></button>)}</div> : <p className={styles.drawerHint}>Loading the live gift catalog…</p>}
        <button className={styles.coinsButton} type="button" onClick={() => void openCoins()}>＋ Get coins</button>
      </section>
    </div> : null}

    {coinsOpen ? <div className={styles.drawerBackdrop} role="presentation" onClick={(event) => { if (event.target === event.currentTarget) setCoinsOpen(false); }}>
      <section className={styles.drawer} role="dialog" aria-modal="true" aria-labelledby="streamer-coins-title">
        <div className={styles.drawerHeader}><div><span className={styles.drawerKicker}>YOUR WALLET</span><h2 id="streamer-coins-title">Get coins</h2></div><button type="button" className={styles.closeButton} onClick={() => setCoinsOpen(false)} aria-label="Close coins drawer"><X size={20} aria-hidden="true" /></button></div>
        {bundles.length ? <div className={styles.bundleList}>{bundles.map((bundle) => <div className={styles.bundle} key={bundle.id}><span><b>{bundle.totalCoins.toLocaleString()} coins</b><small>{bundle.name}{bundle.bonusCoins ? ` · ${bundle.bonusCoins.toLocaleString()} bonus` : ''}</small></span><a href="/wallet">{money(bundle.priceCents, bundle.currency)}</a></div>)}</div> : <p className={styles.drawerHint}>Coin checkout is not configured yet. Open your verified wallet to continue.</p>}
        <a className={styles.coinsButton} href="/wallet">Open wallet</a>
      </section>
    </div> : null}
  </main>;
}
