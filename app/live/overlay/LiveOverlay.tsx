'use client';

import { Eye, Gift, Heart, MonitorPlay, Shield, SmilePlus, X } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent, type ReactNode, type RefObject } from 'react';
import ReportDialog from '../../_sir/ReportDialog';
import LiveModerationPanel from '../../../components/live-social/LiveModerationPanel';
import LiveProfileCard from '../../../components/live-social/LiveProfileCard';
import LiveShareButton from '../../../components/live-social/LiveShareButton';
import { useLiveProfile } from '../../../components/live-social/useLiveProfile';
import { formatCount } from '../../../lib/live/goal';
import type { PlayerHealth } from '../players/playerHealth';
import { LIVE_REACTION_SET, canonicalReaction, type LiveReactionKey } from '../../../lib/live/reactions';
import GiftAnimationLayer, { type GiftAnimationHandle } from './GiftAnimationLayer';
import LiveChatOverlay, { chatAccessoryClassName, chatNoticeClassName } from './LiveChatOverlay';
import LiveCreatorBadge from './LiveCreatorBadge';
import LiveGiftDrawer, { type CatalogGift } from './LiveGiftDrawer';
import LiveGoalCard from './LiveGoalCard';
import JoinRequest from './JoinRequest';
import { TAKEOVER_MIN_COINS } from './giftTiers';
import { useNativeAppShell } from '../../_sir/useNativeAppShell';
import { NATIVE_WALLET_MESSAGE } from '@/lib/native-shell';
import type { CoinCheckoutReturn } from './useCoinCheckoutReturn';
import { useDoubleTap } from './useDoubleTap';
import { useLikes } from './useLikes';
import type { LiveFeedState, LiveGiftItem } from './useLiveFeed';
import styles from './LiveOverlay.module.css';

type Bundle = { id: string; name: string; totalCoins: number; priceCents: number; currency: string; bonusCoins: number };
type WalletSnapshot = { balance: number; frozen: boolean; canPurchase: boolean; purchasesEnabled: boolean; purchaseMessage?: string };
type Sheet = { kind: 'creator' } | { kind: 'viewer'; handle: string } | { kind: 'moderation' };
type TapHeart = { id: string; x: number; y: number; tilt: number };

const COMBO_STEPS = [1, 2, 3, 5] as const;
const STATUS_MS = 5_000;
const CONFIRM_MS = 4_000;
/* How long the same gift and quantity counts as a retry of one that got no answer. */
const GIFT_RETRY_MS = 120_000;
/* Stripe brings a buyer who started checkout here back to the stream (an allowlisted path on the server). */
const CHECKOUT_RETURN_PATH = '/live/stream';
const LOGIN_HREF = `/account?mode=login&returnTo=${encodeURIComponent(CHECKOUT_RETURN_PATH)}`;
const TAP_HEART_MS = 900;

/* The picker's tap feedback: a 260ms spring, 0.82 -> 1.28 -> 1. */
function springPop(element: Element | null) {
  if (!element || typeof element.animate !== 'function' || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  element.animate([{ transform: 'scale(0.82)' }, { transform: 'scale(1.28)', offset: 0.5 }, { transform: 'scale(1)' }], { duration: 260, easing: 'ease-out' });
}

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

function money(cents: number, currency: string) {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: currency.toUpperCase() }).format(cents / 100);
}

type LiveOverlayProps = {
  /* The room's one feed (LiveRoom polls it once for this overlay and its own live-status check). */
  feedState: LiveFeedState;
  /* The video's frame, for double-tap to like anywhere on the video. */
  stageRef: RefObject<HTMLElement | null>;
  /* The picture inside the frame, which a big gift shakes. */
  pictureRef: RefObject<HTMLElement | null>;
  /* The player and everything drawn on the broadcast itself. */
  video: ReactNode;
  /* The stream's shape: an upright one gets a taller frame. */
  shape: 'landscape' | 'portrait' | 'split';
  creatorHandle: string | null;
  fallbackName: string;
  viewerCount: number | null;
  reconnecting: boolean;
  /** Whether the video is really playing here; null while there is no player yet. */
  picture: PlayerHealth | null;
  owner: boolean;
  /* The result of a coin checkout that returned to the stream (LiveRoom reads it from the URL). */
  checkoutReturn: CoinCheckoutReturn | null;
};

/* The viewer room: the video with its badges, creator pill, hearts and gift animations, then the gift goal, the chat and
   the message / like / gift bar below it, so nothing but the badges sits on the broadcast. */
export default function LiveOverlay({ feedState, stageRef, pictureRef, video, shape, creatorHandle, fallbackName, viewerCount, reconnecting, picture, owner, checkoutReturn }: LiveOverlayProps) {
  const { feed, loaded, error: feedError, refresh } = feedState;
  const creatorProfile = useLiveProfile(creatorHandle);
  const [catalog, setCatalog] = useState<CatalogGift[]>([]);
  const [bundles, setBundles] = useState<Bundle[]>([]);
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [coinsOpen, setCoinsOpen] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [reporting, setReporting] = useState<number | null>(null);
  const [composer, setComposer] = useState('');
  const [busy, setBusy] = useState('');
  const [status, setStatus] = useState('');
  const [wallet, setWallet] = useState<WalletSnapshot | null>(null);
  const [walletLoading, setWalletLoading] = useState(false);
  const [walletMessage, setWalletMessage] = useState('');
  const [bundlesLoaded, setBundlesLoaded] = useState(false);
  const [purchasesEnabled, setPurchasesEnabled] = useState<boolean | null>(null);
  const [tapHearts, setTapHearts] = useState<TapHeart[]>([]);
  const [quantity, setQuantity] = useState(1);
  const [confirm, setConfirm] = useState<{ giftId: string; quantity: number } | null>(null);
  const [signedOut, setSignedOut] = useState(false);
  const [checkoutBusy, setCheckoutBusy] = useState('');
  const native = useNativeAppShell();
  const [coinsError, setCoinsError] = useState('');
  const combo = useRef<{ giftId: string; comboId: string; count: number; expires: number } | null>(null);
  /* Gifts whose answer never came, by gift and quantity. Sending the same one again soon repeats its id, so the server
     answers with the gift already paid for instead of charging twice. */
  const unanswered = useRef(new Map<string, { clientRequestId: string; comboId: string; count: number; expires: number }>());
  const reactionInFlight = useRef(false);
  const animations = useRef<GiftAnimationHandle>(null);

  useEffect(() => {
    if (!status) return;
    const timer = window.setTimeout(() => setStatus(''), STATUS_MS);
    return () => window.clearTimeout(timer);
  }, [status]);
  useEffect(() => { if (creatorProfile.followError) setStatus(creatorProfile.followError); }, [creatorProfile.followError]);
  // Back from a coin checkout: say how it went, and after a purchase open the gift drawer (which reloads the wallet)
  // once the feed says the room is live; opening it earlier would be undone by the not-live reset below.
  const drawerOpenedFor = useRef<number | null>(null);
  useEffect(() => { if (checkoutReturn) setStatus(checkoutReturn.message); }, [checkoutReturn]);
  useEffect(() => {
    if (checkoutReturn?.tone !== 'success' || !feed.live || drawerOpenedFor.current === checkoutReturn.id) return;
    drawerOpenedFor.current = checkoutReturn.id;
    setDrawerOpen(true);
  }, [checkoutReturn, feed.live]);
  // A large send waits this long for its confirming tap.
  useEffect(() => {
    if (!confirm) return;
    const timer = window.setTimeout(() => setConfirm(null), CONFIRM_MS);
    return () => window.clearTimeout(timer);
  }, [confirm]);

  const loadWallet = useCallback(async () => {
    setWalletLoading(true);
    try {
      const response = await fetch('/api/wallet', { cache: 'no-store', credentials: 'include' });
      if (response.status === 401) {
        setWallet(null);
        setSignedOut(true);
        setWalletMessage('Sign in to use coins and send gifts.');
        return;
      }
      setSignedOut(false);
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

  // The wallet is read while the gift drawer or Get Coins is open, not polled for every viewer all broadcast long.
  useEffect(() => {
    if (!feed.live) {
      setDrawerOpen(false);
      setWallet(null);
      setWalletMessage('');
      return;
    }
    if (!drawerOpen && !coinsOpen) return;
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
  }, [coinsOpen, drawerOpen, feed.live, loadWallet]);

  useEffect(() => {
    if (!sheet && !coinsOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (coinsOpen) setCoinsOpen(false); else setSheet(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [coinsOpen, sheet]);

  const sendChat = useCallback(async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const body = composer.trim();
    if (!body || busy) return;
    setBusy('chat');
    setStatus('');
    try {
      const response = await fetch('/api/live/chat', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ body }) });
      if (response.status === 403) void refresh(); // A level raised mid-live: the feed read shows the gate.
      if (!response.ok) throw new Error(await responseMessage(response, 'Chat message was not sent'));
      setComposer('');
      await refresh();
    } catch (cause) {
      setStatus(cause instanceof Error ? cause.message : 'Chat message was not sent.');
    } finally {
      setBusy('');
    }
  }, [busy, composer, refresh]);

  /* Every tap floats at once (GiftAnimationLayer), and its copy from the next feed poll is skipped. Reactions are sent
     one at a time; a tap while one is on its way still floats and shows its heart but is not sent again. */
  const sendReaction = useCallback(async (reaction: LiveReactionKey) => {
    if (!feed.live) return;
    const sending = !reactionInFlight.current;
    const own = animations.current?.launchOwn(reaction, sending);
    if (!sending) return;
    reactionInFlight.current = true;
    try {
      const response = await fetch('/api/live/reactions', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reaction, clientRequestId: requestId() }) });
      if (response.status === 403) void refresh(); // A level raised mid-live: the feed read shows the gate.
      if (!response.ok) throw new Error(await responseMessage(response, 'Reaction was not sent'));
      const result = await response.json().catch(() => null) as { accepted?: unknown } | null;
      own?.settle(result?.accepted !== false);
      void refresh();
    } catch (cause) {
      own?.settle(false);
      setStatus(cause instanceof Error ? cause.message : 'Reaction was not sent.');
    } finally {
      reactionInFlight.current = false;
    }
  }, [feed.live, refresh]);

  const showTapHeart = useCallback((x: number, y: number) => {
    const heart = { id: requestId(), x, y, tilt: Math.round((Math.random() - 0.5) * 36) };
    setTapHearts(current => [...current, heart].slice(-12));
    window.setTimeout(() => setTapHearts(current => current.filter(item => item.id !== heart.id)), TAP_HEART_MS);
  }, []);

  const { like, combo: likeCombo, likes } = useLikes({ live: feed.live, sessionId: feed.sessionId, likeCount: feed.game.likeCount, animations, onError: setStatus, onRefused: refresh });
  const likeAt = useCallback((point: { x: number; y: number }) => {
    showTapHeart(point.x, point.y);
    like();
  }, [like, showTapHeart]);
  useDoubleTap(stageRef, likeAt, feed.live);

  const sendGift = useCallback(async (gift: CatalogGift) => {
    if (busy) return;
    const total = gift.coinCost * quantity;
    const label = `${gift.name}${quantity > 1 ? ` ×${quantity}` : ''}`;
    if (wallet?.frozen) {
      setStatus('Your wallet is temporarily unavailable for gifts.');
      return;
    }
    if (wallet && wallet.balance < total) {
      setStatus(`${label} costs ${total.toLocaleString()} coins, but your wallet has ${wallet.balance.toLocaleString()}. ${native ? NATIVE_WALLET_MESSAGE : 'Tap Get coins to top up.'}`);
      return;
    }
    // A send of 1,000+ coins takes a second tap on the same gift and quantity.
    if (total >= TAKEOVER_MIN_COINS && (confirm?.giftId !== gift.id || confirm.quantity !== quantity)) {
      setConfirm({ giftId: gift.id, quantity });
      setStatus(`Tap ${gift.name} again to send ${label} for ${total.toLocaleString()} coins.`);
      return;
    }
    setConfirm(null);
    const now = Date.now();
    const attemptKey = `${gift.id}:${quantity}`;
    const kept = unanswered.current.get(attemptKey);
    const next = kept && kept.expires > now ? kept : { ...nextCombo(combo.current, gift.id, now), clientRequestId: requestId(), expires: now + GIFT_RETRY_MS };
    unanswered.current.set(attemptKey, next);
    combo.current = { giftId: gift.id, comboId: next.comboId, count: next.count, expires: now + 7000 };
    setBusy(`gift:${gift.id}`);
    setStatus('');
    try {
      const response = await fetch('/api/live/gifts', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ giftId: gift.id, quantity, comboId: next.comboId, comboCount: next.count, clientRequestId: next.clientRequestId }) }).catch(() => { throw new Error(`No answer came back for ${label}. Tap it again to retry; you will not be charged twice.`); });
      // An answer settles this gift, except "busy" and server errors: the coins may have been spent before those.
      if (response.status < 500 && response.status !== 408 && response.status !== 429) unanswered.current.delete(attemptKey);
      if (response.status === 402 && native) throw new Error(`Not enough coins for that gift. ${NATIVE_WALLET_MESSAGE}`);
      if (response.status === 403) void refresh(); // A level raised mid-live: the feed read shows the gate.
      if (!response.ok) throw new Error(await responseMessage(response, 'Gift was not sent'));
      setStatus(`${label} sent${next.count > 1 ? ` · x${next.count} combo` : ''}.`);
      await Promise.all([refresh(), loadWallet()]);
    } catch (cause) {
      combo.current = null;
      setStatus(cause instanceof Error ? cause.message : 'Gift was not sent.');
    } finally {
      setBusy('');
    }
  }, [busy, confirm, loadWallet, native, quantity, refresh, wallet]);

  const chooseQuantity = useCallback((value: number) => {
    setQuantity(value);
    setConfirm(null);
  }, []);

  /* Checkout from the room: Stripe returns the buyer to the stream instead of the wallet page. */
  const startCheckout = useCallback(async (bundle: Bundle) => {
    if (checkoutBusy) return;
    setCheckoutBusy(bundle.id);
    setCoinsError('');
    try {
      const response = await fetch('/api/coins/checkout', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ bundleId: bundle.id, returnTo: CHECKOUT_RETURN_PATH }) });
      if (!response.ok) throw new Error(await responseMessage(response, 'Checkout could not start'));
      const body = await response.json() as { url?: string };
      const url = body.url ? new URL(body.url) : null;
      if (!url || url.protocol !== 'https:') throw new Error('Checkout did not return a secure payment link.');
      window.location.assign(url.toString());
    } catch (cause) {
      setCoinsError(cause instanceof Error ? cause.message : 'Checkout could not start.');
      setCheckoutBusy('');
    }
  }, [checkoutBusy]);

  const openCoins = useCallback(async () => {
    setCoinsOpen(true);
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
  }, [bundlesLoaded]);

  const blockChatter = async (handle: string) => {
    if (!window.confirm(`Block @${handle}? You won't see each other's posts, comments or messages, and their live chat is hidden from you. You can unblock them in Settings.`)) return;
    try {
      const response = await fetch(`/api/social/accounts/${encodeURIComponent(handle)}/block`, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ active: true }) });
      if (!response.ok) throw new Error(await responseMessage(response, 'Block failed'));
      setSheet(null);
      setStatus(`@${handle} is blocked.`);
      await refresh();
    } catch (cause) { setSheet(null); setStatus(cause instanceof Error ? cause.message : 'Block failed.'); }
  };
  const reportMessage = async (id: number, reason: string) => {
    const response = await fetch('/api/report', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ type: 'live_chat', id, reason }) });
    if (!response.ok) throw new Error(await responseMessage(response, 'Report failed'));
  };

  const closeDrawer = useCallback(() => setDrawerOpen(false), []);
  const reactionCounts = useMemo(() => feed.reactions.reduce<Record<string, number>>((counts, reaction) => {
    const key = canonicalReaction(reaction.reaction);
    counts[key] = (counts[key] || 0) + 1;
    return counts;
  }, {}), [feed.reactions]);
  const walletNotice = native ? (wallet ? NATIVE_WALLET_MESSAGE : walletMessage || NATIVE_WALLET_MESSAGE) : wallet?.purchaseMessage || walletMessage;
  const canBuy = purchasesEnabled === true && Boolean(wallet?.canPurchase) && !wallet?.frozen;
  const notice = status || (feedError && loaded ? `Live chat is behind: ${feedError}` : '');
  const shownViewers = viewerCount ?? (loaded ? feed.viewerCount : null);

  return <div className={styles.room} data-shape={shape}>
    <section className={styles.stage} ref={stageRef} id="live-stage" aria-label="Live video">
      {video}
      <div className={styles.root}>
        {feed.live ? <GiftAnimationLayer ref={animations} shakeRef={pictureRef} gifts={feed.gifts} reactions={feed.reactions} ready={loaded} citronHearts /> : null}
        <div className={styles.tapHearts} aria-hidden="true">{tapHearts.map(heart => <span key={heart.id} style={{ left: heart.x, top: heart.y, '--tap-tilt': `${heart.tilt}deg` } as CSSProperties}><Heart className={styles.citronHeart} size={64} /></span>)}</div>
        <div className={styles.badges}>
          <span className={styles.liveNow}>{picture === 'playing' ? 'LIVE NOW' : picture === 'reconnecting' ? 'RECONNECTING' : 'CONNECTING'}</span>
          <span className={styles.badge} aria-label={shownViewers == null ? 'Viewer count loading' : `${shownViewers.toLocaleString()} watching`}><Eye size={15} aria-hidden="true" />{shownViewers == null ? '…' : formatCount(shownViewers)}<em className={styles.wideOnly}>watching</em></span>
          <span className={styles.badge} aria-label={`${likes.toLocaleString()} likes`}><Heart size={14} fill="currentColor" aria-hidden="true" />{formatCount(likes)}<em>{likes === 1 ? 'like' : 'likes'}</em></span>
        </div>
        <Link className={styles.closeRoom} href="/" aria-label="Leave the live stream"><X size={24} aria-hidden="true" /></Link>
        <LiveCreatorBadge handle={creatorHandle} fallbackName={fallbackName} profile={creatorProfile} reconnecting={reconnecting} onOpenProfile={() => setSheet({ kind: 'creator' })} />
        {likeCombo > 1 ? <span className={styles.likeCombo} key={likeCombo} aria-hidden="true">×{likeCombo} Combo</span> : null}
      </div>
    </section>

    <div className={styles.below}>
      <LiveGoalCard feed={feed} loaded={loaded} />
      {feed.live
        ? <LiveChatOverlay
          variant="panel"
          className={styles.chat}
          limit={50}
          header={<div className={styles.chatHeader}>
            <h2>Live Chat</h2>
            {owner ? null : <JoinRequest live={feed.live} />}
            <LiveShareButton variant="rail" className={styles.tool} onStatus={setStatus} />
            {owner ? <button className={styles.tool} type="button" onClick={() => setSheet({ kind: 'moderation' })} aria-label="Open live chat moderation"><Shield aria-hidden="true" /></button> : null}
            {owner ? <Link className={styles.tool} href="/live/stream?mode=streamer" aria-label="Open Streamer POV"><MonitorPlay aria-hidden="true" /></Link> : null}
          </div>}
          lines={feed.chat.map(message => ({ id: message.id, author: message.author, text: message.body }))}
          pinned={feed.pinned ? { id: feed.pinned.id, author: feed.pinned.author, text: feed.pinned.body } : null}
          onAuthor={author => setSheet({ kind: 'viewer', handle: author })}
          onReport={line => setReporting(Number(line.id))}
          composer={{ value: composer, onChange: setComposer, onSubmit: sendChat, placeholder: 'Type a message…', label: 'Live chat message', sending: busy === 'chat' }}
          notice={notice ? <p className={chatNoticeClassName} role="status">{notice}</p> : null}
          above={pickerOpen ? <div className={styles.picker} id="live-reaction-picker" role="group" aria-label="Reactions">{LIVE_REACTION_SET.map(reaction => <button type="button" key={reaction.key} onClick={event => { springPop(event.currentTarget.querySelector('img')); if (reaction.key === 'heart') like(); else void sendReaction(reaction.key); }} aria-label={`Send ${reaction.label} reaction`}><img src={reaction.asset} alt="" draggable={false} />{reactionCounts[reaction.key] ? <span>{reactionCounts[reaction.key]}</span> : null}</button>)}</div> : null}
          accessory={<button className={chatAccessoryClassName} type="button" onClick={() => setPickerOpen(current => !current)} aria-expanded={pickerOpen} aria-controls="live-reaction-picker" aria-label="More reactions"><SmilePlus size={17} aria-hidden="true" /></button>}
          actions={<>
            <button className={styles.likeButton} type="button" onClick={event => { springPop(event.currentTarget.querySelector('svg')); like(); }} aria-label="Like this live stream"><Heart size={24} aria-hidden="true" /></button>
            <button className={styles.giftButton} type="button" onClick={() => setDrawerOpen(current => !current)} aria-expanded={drawerOpen} aria-controls="live-gift-drawer"><Gift size={18} aria-hidden="true" />Send Gift</button>
          </>}
        />
        : <p className={styles.chatPending} role="status">{feedError ? `Live chat is unavailable: ${feedError}` : 'Connecting to live chat…'}</p>}
    </div>

    {drawerOpen && feed.live ? <LiveGiftDrawer
      id="live-gift-drawer"
      className={styles.drawer}
      onClose={closeDrawer}
      supporters={feed.supporters}
      gifts={feed.gifts}
      send={{
        catalog,
        loading: catalogLoading,
        walletLine: walletLoading && !wallet ? 'Checking wallet…' : wallet ? `${wallet.balance.toLocaleString()} coins available` : 'Wallet balance unavailable',
        balance: wallet ? wallet.balance : null,
        quantity,
        onQuantity: chooseQuantity,
        confirmGiftId: confirm?.giftId ?? null,
        notice: walletNotice,
        disabled: Boolean(busy),
        onSend: gift => void sendGift(gift),
        onGetCoins: native ? undefined : () => void openCoins(),
      }}
    /> : null}

    {coinsOpen && !native ? <div className={styles.backdrop} role="presentation" onClick={event => { if (event.target === event.currentTarget) setCoinsOpen(false); }}>
      <section className={styles.modal} role="dialog" aria-modal="true" aria-labelledby="get-coins-title">
        <div className={styles.modalHeader}><strong id="get-coins-title">Get Coins</strong><button className={styles.closeButton} type="button" onClick={() => setCoinsOpen(false)}>Close</button></div>
        <p>Coins pay for live gifts. Checkout opens securely on Stripe and brings you back to this stream; no payment is simulated here.</p>
        <div className={styles.walletState}>{walletLoading && !wallet ? 'Checking wallet…' : wallet ? `Current balance: ${wallet.balance.toLocaleString()} coins` : walletNotice || 'Sign in to view your wallet balance.'}</div>
        {purchasesEnabled === false ? <p className={styles.walletState}>Coin purchases are not configured yet. Existing legitimate wallet balances remain usable.</p> : null}
        {coinsError ? <p className={styles.walletState} role="alert">{coinsError}</p> : null}
        {bundles.length ? <div className={styles.bundleList}>{bundles.map(bundle => <div className={styles.bundle} key={bundle.id}><span><b>{bundle.totalCoins.toLocaleString()} coins</b><small>{bundle.name}{bundle.bonusCoins ? ` · ${bundle.bonusCoins.toLocaleString()} bonus` : ''}</small></span>{canBuy
          ? <button className={styles.walletLink} type="button" onClick={() => void startCheckout(bundle)} disabled={Boolean(checkoutBusy)} aria-label={`Buy ${bundle.totalCoins.toLocaleString()} coins for ${money(bundle.priceCents, bundle.currency)}`}>{checkoutBusy === bundle.id ? 'Opening…' : money(bundle.priceCents, bundle.currency)}</button>
          : <a className={styles.walletLink} href={signedOut ? LOGIN_HREF : '/wallet'}>{signedOut ? 'Sign in' : purchasesEnabled === false ? 'Open wallet' : money(bundle.priceCents, bundle.currency)}</a>}</div>)}</div> : <p>Coin checkout is not configured yet. You can still use an existing legitimate wallet balance.</p>}
        <a className={styles.walletLink} href={signedOut ? LOGIN_HREF : '/wallet'}>{signedOut ? 'Sign in to buy coins' : 'Open wallet'}</a>
      </section>
    </div> : null}

    {sheet ? <div className={styles.backdrop} role="presentation" onClick={event => { if (event.target === event.currentTarget) setSheet(null); }}>
      <div className={styles.sheet} role="dialog" aria-modal="true" aria-label={sheet.kind === 'moderation' ? 'Live chat moderation' : sheet.kind === 'creator' ? "Creator's profile" : 'Viewer profile'}>
        {sheet.kind === 'creator' && creatorHandle ? <LiveProfileCard handle={creatorHandle} eyebrow="CREATOR" state={creatorProfile} onClose={() => setSheet(null)} /> : null}
        {sheet.kind === 'viewer' ? <><LiveProfileCard handle={sheet.handle} onClose={() => setSheet(null)} />{sheet.handle === creatorHandle ? null : <button className={styles.blockButton} type="button" onClick={() => void blockChatter(sheet.handle)}>Block @{sheet.handle}</button>}</> : null}
        {sheet.kind === 'moderation' ? <><div className={styles.sheetHeader}><strong>Moderation</strong><button className={styles.closeButton} type="button" onClick={() => setSheet(null)}>Close</button></div><LiveModerationPanel /></> : null}
      </div>
    </div> : null}
    {reporting === null ? null : <ReportDialog what="message" send={reason => reportMessage(reporting, reason)} onClose={() => setReporting(null)} />}
  </div>;
}

export type { LiveGiftItem };
