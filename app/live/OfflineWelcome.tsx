'use client';

import Link from 'next/link';
import { SiteHeader, SiteNav, type SiteBrandLogo } from '../_sir/SiteShell';
import { canProduce, type SirSession } from '../_sir/session';
import LiveAlertSignup from './LiveAlertSignup';
import type { CoinCheckoutReturn } from './overlay/useCoinCheckoutReturn';
import styles from './OfflineWelcome.module.css';

const BRAND_LOGO: SiteBrandLogo = { src: '/assets/sir-network-gold-crown-logo.webp', width: 1536, height: 1024 };

/* Join Live with no broadcast on. LiveRoom keeps checking the live state behind it and swaps in the stream when one starts. */
export default function OfflineWelcome({ session, checkoutReturn }: { session: SirSession; checkoutReturn: CoinCheckoutReturn | null }) {
  return <div className={styles.page}>
    <SiteHeader session={session} returnTo="/live/join" brandLogo={BRAND_LOGO} accountInMenu />
    <main className={styles.main} id="main" tabIndex={-1} aria-labelledby="offline-title">
      <img className={styles.backdrop} src="/assets/sirstudiodesktop.webp" alt="" width={1920} height={1080} fetchPriority="high" />
      <div className={styles.copy}>
        {checkoutReturn ? <p className={`${styles.notice} ${checkoutReturn.tone === 'error' ? styles.noticeError : ''}`} role="status">{checkoutReturn.message}</p> : null}
        <h1 id="offline-title">Welcome to <span>SIR. NETWORK</span></h1>
        <p className={styles.lead}>Live stream coming soon. Check back soon or sign up below to get notified the moment we go live.</p>
        <LiveAlertSignup session={session} />
        <div className={styles.links}>
          <Link className="sir-pill sir-pill-gold" href="/live/hub">Browse past replays</Link>
          {canProduce(session.user) ? <Link className="sir-pill sir-pill-gold" href="/live/stream?mode=streamer">Streamer POV</Link> : null}
        </div>
      </div>
    </main>
    <SiteNav active="live" session={session} returnTo="/live/join" />
  </div>;
}
