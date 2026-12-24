'use client';

import { Coins, X } from 'lucide-react';
import { useEffect } from 'react';
import { giftArtSource } from '../../../lib/monetization/giftArt';
import { GIFT_QUANTITIES } from './giftTiers';
import type { LiveGiftItem, Supporter } from './useLiveFeed';
import styles from './LiveGiftDrawer.module.css';

export type CatalogGift = {
  id: string;
  name: string;
  coinCost: number;
  assetType: string;
  assetValue: string;
  fallbackEmoji: string;
  tier: string;
};

/* Always an image: bundled art for Unicode gifts, else the gift's own image, else a generic gift box. */
function CatalogAsset({ gift }: { gift: CatalogGift }) {
  return <img className={styles.giftAsset} src={giftArtSource(gift.id, gift.assetType, gift.assetValue)} alt="" draggable={false} />;
}

/* Viewers only: the gift grid, quantity picker and wallet line. */
export type GiftSendOptions = {
  catalog: CatalogGift[];
  loading: boolean;
  walletLine: string;
  /** Wallet balance when known, to mark gifts the viewer can't afford at this quantity. */
  balance: number | null;
  quantity: number;
  onQuantity: (quantity: number) => void;
  /** The gift waiting for its confirming second tap (large sends). */
  confirmGiftId: string | null;
  notice?: string;
  disabled: boolean;
  onSend: (gift: CatalogGift) => void;
  /** Left out in the iOS and Android apps, which sell nothing. */
  onGetCoins?: () => void;
};

type LiveGiftDrawerProps = {
  id: string;
  onClose: () => void;
  supporters: Supporter[];
  gifts: LiveGiftItem[];
  totals?: { coins: number; gifts: number };
  send?: GiftSendOptions;
  className?: string;
};

/* The gift drawer shared by the viewer room (sending gifts) and the creator screens, Streamer POV and the camera
   publisher (what came in: totals, top supporters, recent gifts). */
export default function LiveGiftDrawer({ id, onClose, supporters, gifts, totals, send, className = '' }: LiveGiftDrawerProps) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const title = send ? 'Send a gift' : 'Gifts received';
  return <section className={`${styles.drawer} ${className}`} id={id} aria-label={title}>
    <div className={styles.header}>
      <strong>{title}</strong>
      <div className={styles.headerActions}>
        {send?.onGetCoins ? <button className={styles.coinsButton} type="button" onClick={send.onGetCoins}><Coins size={14} aria-hidden="true" />Get coins</button> : null}
        <button className={styles.closeButton} type="button" onClick={onClose} aria-label="Close gift drawer"><X size={16} aria-hidden="true" /></button>
      </div>
    </div>
    {send ? <>
      <div className={styles.meta}><span>{send.walletLine}</span><span>Combo taps: x1 → x2 → x3 → x5</span></div>
      {send.notice ? <p className={styles.walletState} role="status">{send.notice}</p> : null}
      <div className={styles.quantity} role="group" aria-label="Gift quantity">
        <span aria-hidden="true">Qty</span>
        {GIFT_QUANTITIES.map(quantity => <button className={quantity === send.quantity ? styles.quantityActive : ''} type="button" key={quantity} onClick={() => send.onQuantity(quantity)} aria-pressed={quantity === send.quantity} aria-label={`Send ${quantity} at a time`}>×{quantity}</button>)}
      </div>
      {send.loading ? <span className={styles.hint}>Loading gifts…</span> : send.catalog.length ? <div className={styles.grid}>{send.catalog.map(gift => {
        const total = gift.coinCost * send.quantity;
        const confirming = send.confirmGiftId === gift.id;
        const short = send.balance != null && send.balance < total;
        const coins = `${total.toLocaleString()} ${total === 1 ? 'coin' : 'coins'}`;
        return <button className={`${styles.giftCard} ${confirming ? styles.confirming : ''} ${short ? styles.short : ''}`} type="button" key={gift.id} onClick={() => send.onSend(gift)} disabled={send.disabled} aria-label={`${confirming ? 'Tap again to send' : 'Send'} ${gift.name}${send.quantity > 1 ? ` ×${send.quantity}` : ''} for ${coins}`}>
          {send.quantity > 1 ? <span className={styles.giftQuantity} aria-hidden="true">×{send.quantity}</span> : null}
          <CatalogAsset gift={gift} />
          <span className={styles.giftName}>{confirming ? 'Tap to confirm' : gift.name}</span>
          <span className={styles.giftCost}>{coins}</span>
        </button>;
      })}</div> : <span className={styles.hint}>Gifts are unavailable right now.</span>}
    </> : totals ? <div className={styles.totals}><span><b>{totals.gifts.toLocaleString()}</b> gifts</span><span><b>{totals.coins.toLocaleString()}</b> coins</span></div> : null}
    {supporters.length ? <div className={styles.list}><span className={styles.listLabel}>TOP SUPPORTERS</span>{supporters.slice(0, 3).map((supporter, index) => <div className={styles.row} key={`${supporter.sender}-${index}`}><span>#{index + 1} @{supporter.sender}</span><b>{supporter.coins.toLocaleString()} coins</b></div>)}</div> : null}
    {gifts.length ? <div className={styles.list}><span className={styles.listLabel}>RECENT GIFTS</span>{gifts.slice(-5).reverse().map(gift => <div className={styles.row} key={gift.id}><span>@{gift.sender} · {gift.giftName}{gift.quantity > 1 ? ` ×${gift.quantity}` : ''}</span><b>{gift.coinsTotal.toLocaleString()}</b></div>)}</div> : !send ? <span className={styles.hint}>No gifts yet this broadcast.</span> : null}
  </section>;
}
