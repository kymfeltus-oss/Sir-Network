'use client';

import { Coins, X } from 'lucide-react';
import { useEffect } from 'react';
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

function CatalogAsset({ gift }: { gift: CatalogGift }) {
  if (gift.assetType === 'unicode') return <span className={styles.giftAsset} aria-hidden="true">{gift.assetValue || gift.fallbackEmoji}</span>;
  const source = gift.assetValue.startsWith('/') || gift.assetValue.startsWith('https://') ? gift.assetValue : '';
  return source ? <img className={styles.giftAsset} src={source} alt="" /> : <span className={styles.giftAsset} aria-hidden="true">{gift.fallbackEmoji}</span>;
}

/* Viewers only: the gift grid and the wallet line. */
export type GiftSendOptions = {
  catalog: CatalogGift[];
  loading: boolean;
  walletLine: string;
  notice?: string;
  disabled: boolean;
  onSend: (gift: CatalogGift) => void;
  onGetCoins: () => void;
};

type LiveGiftDrawerProps = {
  id: string;
  onClose: () => void;
  supporters: Supporter[];
  gifts: LiveGiftItem[];
  totals?: { coins: number; gifts: number };
  send?: GiftSendOptions;
};

/* The gift drawer shared by the viewer room (sending gifts) and the creator screens, Streamer POV and the camera
   publisher (what came in: totals, top supporters, recent gifts). */
export default function LiveGiftDrawer({ id, onClose, supporters, gifts, totals, send }: LiveGiftDrawerProps) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const title = send ? 'Send a gift' : 'Gifts received';
  return <section className={styles.drawer} id={id} aria-label={title}>
    <div className={styles.header}>
      <strong>{title}</strong>
      <div className={styles.headerActions}>
        {send ? <button className={styles.coinsButton} type="button" onClick={send.onGetCoins}><Coins size={14} aria-hidden="true" />Get coins</button> : null}
        <button className={styles.closeButton} type="button" onClick={onClose} aria-label="Close gift drawer"><X size={16} aria-hidden="true" /></button>
      </div>
    </div>
    {send ? <>
      <div className={styles.meta}><span>{send.walletLine}</span><span>Combo taps: x1 → x2 → x3 → x5</span></div>
      {send.notice ? <p className={styles.walletState} role="status">{send.notice}</p> : null}
      {send.loading ? <span className={styles.hint}>Loading gifts…</span> : send.catalog.length ? <div className={styles.grid}>{send.catalog.map(gift => <button className={styles.giftCard} type="button" key={gift.id} onClick={() => send.onSend(gift)} disabled={send.disabled}><CatalogAsset gift={gift} /><span className={styles.giftName}>{gift.name}</span><span className={styles.giftCost}>{gift.coinCost.toLocaleString()} {gift.coinCost === 1 ? 'coin' : 'coins'}</span></button>)}</div> : <span className={styles.hint}>Gifts are unavailable right now.</span>}
    </> : totals ? <div className={styles.totals}><span><b>{totals.gifts.toLocaleString()}</b> gifts</span><span><b>{totals.coins.toLocaleString()}</b> coins</span></div> : null}
    {supporters.length ? <div className={styles.list}><span className={styles.listLabel}>TOP SUPPORTERS</span>{supporters.slice(0, 3).map((supporter, index) => <div className={styles.row} key={`${supporter.sender}-${index}`}><span>#{index + 1} @{supporter.sender}</span><b>{supporter.coins.toLocaleString()} coins</b></div>)}</div> : null}
    {gifts.length ? <div className={styles.list}><span className={styles.listLabel}>RECENT GIFTS</span>{gifts.slice(-5).reverse().map(gift => <div className={styles.row} key={gift.id}><span>@{gift.sender} · {gift.giftName}{gift.quantity > 1 ? ` ×${gift.quantity}` : ''}</span><b>{gift.coinsTotal.toLocaleString()}</b></div>)}</div> : !send ? <span className={styles.hint}>No gifts yet this broadcast.</span> : null}
  </section>;
}
