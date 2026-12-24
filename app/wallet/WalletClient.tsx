'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Coins, Gift, Landmark, Send } from 'lucide-react';
import { SiteFooter, SiteHeader, SiteNav, type SiteBrandLogo } from '../_sir/SiteShell';
import { canAdmin, useSirSession } from '../_sir/session';
import { useNativeAppShell } from '../_sir/useNativeAppShell';
import { NATIVE_WALLET_MESSAGE } from '@/lib/native-shell';
import styles from './Wallet.module.css';

const BRAND_LOGO: SiteBrandLogo = { src: '/assets/sir-network-gold-crown-logo.webp', width: 1536, height: 1024 };

type Bundle = { id: string; name: string; coins: number; bonusCoins: number; totalCoins: number; priceCents: number; currency: string };
type Setup = { enabled: boolean; mode: 'live' | 'test' | null; problems: string[] };
type Wallet = { balance: number; frozen: boolean; lifetimePurchased: number; lifetimeSpent: number; ledger: { id: number; delta: number; balanceAfter: number; kind: string; memo: string; created: number }[]; purchasesEnabled: boolean; testMode?: boolean; canPurchase: boolean; purchaseMessage?: string; setup?: Setup };

const KIND_LABEL: Record<string, string> = { purchase: 'Coins bought', gift_sent: 'Gift sent', refund_reversal: 'Refund', adjustment: 'Adjustment' };
/** Payouts have no backend yet, so Cash Out explains that instead of pretending to move money. */
const CASH_OUT_MESSAGE = 'Cash outs are not open yet. Coins you earn from gifts stay on your balance.';
const CLOSED_MESSAGE = 'Coin purchases open soon. Coins already in your wallet still work for gifts.';

function money(cents: number, currency = 'usd') {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: currency.toUpperCase() }).format(cents / 100);
}

function dateLabel(value: number) {
  return value ? new Date(value * 1000).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : 'Time unavailable';
}

/** The wallet's emblem: a struck gold coin carrying the crown. */
function CrownCoin() {
  return <svg className={styles.coin} viewBox="0 0 200 200" aria-hidden="true">
    <defs>
      <linearGradient id="coin-rim" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#fff3b8" /><stop offset=".28" stopColor="#d4af37" /><stop offset=".55" stopColor="#7d5a10" /><stop offset=".8" stopColor="#e9c85a" /><stop offset="1" stopColor="#8a6414" /></linearGradient>
      <radialGradient id="coin-face" cx=".36" cy=".28" r=".85"><stop offset="0" stopColor="#ffe48a" /><stop offset=".45" stopColor="#d4a52c" /><stop offset="1" stopColor="#80590d" /></radialGradient>
      <linearGradient id="coin-crown" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#fffbe0" /><stop offset=".5" stopColor="#f5d366" /><stop offset="1" stopColor="#b98a1f" /></linearGradient>
    </defs>
    <circle cx="100" cy="107" r="90" fill="#5a3f08" />
    <circle cx="100" cy="99" r="90" fill="url(#coin-rim)" />
    <circle cx="100" cy="99" r="77" fill="#6b4a0a" />
    <circle cx="100" cy="101" r="75" fill="url(#coin-face)" />
    <circle cx="100" cy="100" r="83.5" fill="none" stroke="#5a3f08" strokeOpacity=".55" strokeWidth="5" strokeDasharray="1.6 5" />
    <g transform="translate(0 4)" fill="#5a3f08" opacity=".55"><path d="M53 76l24 22 23-40 23 40 24-22-11 55H64z" /></g>
    <g fill="url(#coin-crown)" stroke="#8a6414" strokeWidth="1.5" strokeLinejoin="round"><path d="M53 73l24 22 23-40 23 40 24-22-11 51H64z" /><rect x="63" y="128" width="74" height="10" rx="3" /><circle cx="53" cy="70" r="6" /><circle cx="100" cy="52" r="7" /><circle cx="147" cy="70" r="6" /></g>
  </svg>;
}

async function responseMessage(response: Response, fallback: string) {
  const body = await response.json().catch(() => ({})) as { detail?: string; error?: string };
  return body.detail || body.error || `${fallback} (${response.status}).`;
}

export default function WalletClient({ nativeApp }: { nativeApp: boolean }) {
  // Inside the iOS and Android apps the wallet shows the balance and history, and sells nothing.
  const native = useNativeAppShell(nativeApp);
  const router = useRouter();
  const session = useSirSession();
  const [bundles, setBundles] = useState<Bundle[]>([]);
  const [purchasesEnabled, setPurchasesEnabled] = useState(false);
  const [testMode, setTestMode] = useState(false);
  const [wallet, setWallet] = useState<Wallet | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [earnings, setEarnings] = useState<number | null>(null);
  const bundlesRef = useRef<HTMLElement>(null);
  const isHost = canAdmin(session.user);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const bundleResponse = await fetch('/api/coins/bundles', { cache: 'no-store' });
      if (!bundleResponse.ok) throw new Error(await responseMessage(bundleResponse, 'Coin bundles unavailable'));
      const bundleBody = await bundleResponse.json() as { bundles?: Bundle[]; purchasesEnabled?: boolean; testMode?: boolean };
      setBundles(Array.isArray(bundleBody.bundles) ? bundleBody.bundles : []);
      setPurchasesEnabled(Boolean(bundleBody.purchasesEnabled));
      setTestMode(bundleBody.testMode === true);
      if (session.status === 'signed-in') {
        const walletResponse = await fetch('/api/wallet', { credentials: 'include', cache: 'no-store' });
        if (!walletResponse.ok) throw new Error(await responseMessage(walletResponse, 'Wallet unavailable'));
        setWallet(await walletResponse.json() as Wallet);
      } else {
        setWallet(null);
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Coin wallet unavailable.');
    } finally {
      setLoading(false);
    }
  }, [session.status]);

  useEffect(() => { if (session.status !== 'loading') void load(); }, [load, session.status]);

  useEffect(() => {
    if (session.status !== 'signed-in') return;
    const params = new URLSearchParams(window.location.search);
    const sessionId = params.get('session_id');
    if (params.get('coins') !== 'success' || !sessionId) return;
    let cancelled = false;
    const confirm = async () => {
      setMessage('Confirming your payment with Stripe…');
      for (let attempt = 0; attempt < 4 && !cancelled; attempt += 1) {
        const response = await fetch(`/api/coins/checkout/${encodeURIComponent(sessionId)}`, { credentials: 'include', cache: 'no-store' });
        if (response.ok) {
          const body = await response.json() as { status?: string; balance?: number; coins?: number };
          if (body.status === 'paid') { setMessage(`${Number(body.coins || 0).toLocaleString()} coins were added to your wallet.`); void load(); return; }
          if (body.status === 'review') { setError('Your payment is under review. Coins were not credited automatically.'); return; }
        }
        await new Promise(resolve => window.setTimeout(resolve, 1500));
      }
      if (!cancelled) setMessage('Payment received or still processing. Refresh this page in a moment to see the updated balance.');
    };
    void confirm();
    return () => { cancelled = true; };
  }, [load, session.status]);

  // Gift earnings are kept for the accounts that host live broadcasts; the API answers only for them.
  useEffect(() => {
    if (!isHost) { setEarnings(null); return; }
    let cancelled = false;
    fetch('/api/live/gifts?view=earnings', { credentials: 'include', cache: 'no-store' })
      .then(async response => response.ok ? response.json() as Promise<{ earnings?: { earnedCoins?: number } }> : null)
      .then(body => { if (!cancelled && typeof body?.earnings?.earnedCoins === 'number') setEarnings(body.earnings.earnedCoins); })
      .catch(() => { /* The readout keeps its dash. */ });
    return () => { cancelled = true; };
  }, [isHost]);

  const unavailableReason = useMemo(() => {
    if (native) return NATIVE_WALLET_MESSAGE;
    if (wallet && !wallet.canPurchase) return wallet.purchaseMessage || 'Sign in with your own account to buy coins.';
    if (!purchasesEnabled) return CLOSED_MESSAGE;
    return '';
  }, [native, purchasesEnabled, wallet]);

  const checkout = async (bundle: Bundle) => {
    if (!session.user) { router.push('/account?mode=login&returnTo=%2Fwallet'); return; }
    if (!purchasesEnabled || !wallet?.canPurchase || wallet.frozen) return;
    setBusy(bundle.id); setError(''); setMessage('');
    try {
      const response = await fetch('/api/coins/checkout', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ bundleId: bundle.id }) });
      if (!response.ok) throw new Error(await responseMessage(response, 'Checkout could not start'));
      const body = await response.json() as { url?: string };
      if (!body.url) throw new Error('Checkout did not return a payment link.');
      window.location.assign(body.url);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Checkout could not start.');
    } finally {
      setBusy('');
    }
  };

  return <div className={styles.page}>
    <SiteHeader session={session} returnTo="/wallet" brandLogo={BRAND_LOGO} />
    <main className={styles.main} id="main" tabIndex={-1}>
      <header className={styles.hero}>
        <Link className={styles.back} href="/live"><ArrowLeft aria-hidden="true" />Back to the live room</Link>
        <h1>Creator Wallet</h1>
        <CrownCoin />
        <dl className={styles.readout}>
          <div><dt>Coin balance</dt><dd><Coins aria-hidden="true" />{session.status === 'signed-in' ? (wallet ? wallet.balance.toLocaleString() : '…') : '—'}</dd></div>
          <div><dt>Available earnings</dt><dd>{earnings === null ? '—' : earnings.toLocaleString()}{earnings === null ? null : <small> coins</small>}</dd></div>
        </dl>
        <div className={styles.actions}>
          {native ? null : <button className="sir-pill" type="button" onClick={() => bundlesRef.current?.scrollIntoView({ block: 'start' })}><Coins aria-hidden="true" />Add Coins</button>}
          <button className="sir-pill sir-pill-gold" type="button" onClick={() => { setError(''); setMessage(CASH_OUT_MESSAGE); }}><Landmark aria-hidden="true" />Cash Out</button>
          <Link className="sir-pill sir-pill-gold" href="/live"><Gift aria-hidden="true" />Send Gift</Link>
        </div>
        {error ? <p className={styles.error} role="alert">{error}</p> : null}
        {message ? <p className={styles.success} role="status">{message}</p> : null}
        {!session.user && session.status !== 'loading' ? <p className={styles.notice}><Link href="/account?mode=login&returnTo=%2Fwallet">Sign in</Link> to see your balance{native ? '' : ' and buy coins'}.</p> : null}
        {testMode && !native ? <p className={styles.notice} role="note"><b>Test mode.</b> Checkout uses Stripe test cards and no real money moves. The live site only sells coins with real payments.</p> : null}
        {unavailableReason ? <p className={styles.notice}>{unavailableReason}</p> : null}
      </header>

      {wallet?.setup && !wallet.setup.enabled && !native ? <section className={styles.setup} aria-labelledby="coin-setup-title"><h2 id="coin-setup-title">Coin sales need setting up</h2><p>Only staff see this.</p><ul>{wallet.setup.problems.map(problem => <li key={problem}>{problem}</li>)}</ul><p>Change these in the Vercel project settings, then redeploy. The <Link href="/owner/cockpit">Production Cockpit</Link> can test the Stripe key.</p></section> : null}

      <section className={styles.section} aria-labelledby="transactions-title">
        <div className={styles.sectionHead}><h2 id="transactions-title">Transactions</h2>{wallet ? <p>{wallet.lifetimePurchased.toLocaleString()} purchased · {wallet.lifetimeSpent.toLocaleString()} spent</p> : null}</div>
        {wallet?.ledger.length ? <ul className={styles.ledger}>{wallet.ledger.map(row => <li key={row.id}>
          <span className={styles.ledgerIcon} aria-hidden="true">{row.kind === 'gift_sent' ? <Send /> : <Coins />}</span>
          <span className={styles.ledgerText}><strong>{KIND_LABEL[row.kind] || row.kind.replaceAll('_', ' ')}</strong><small>{row.memo || 'Coin wallet activity'} · {dateLabel(row.created)}</small></span>
          <b>{row.delta > 0 ? '+' : ''}{row.delta.toLocaleString()}</b>
        </li>)}</ul> : <p className={styles.muted}>{session.user ? (native ? 'No coin transactions yet. Gifts you send are listed here.' : 'No coin transactions yet. Coins you buy and gifts you send are listed here.') : 'Sign in to view your transactions.'}</p>}
      </section>

      {native ? null : <section className={styles.section} ref={bundlesRef} aria-labelledby="bundles-title">
        <div className={styles.sectionHead}><h2 id="bundles-title">Add coins</h2><p>Paid securely through Stripe.</p></div>
        {loading ? <p className={styles.muted}>Loading available bundles…</p> : bundles.length ? <ul className={styles.bundles}>{bundles.map(bundle => <li key={bundle.id}>
          <span className={styles.ledgerIcon} aria-hidden="true"><Coins /></span>
          <span className={styles.ledgerText}><strong>{bundle.totalCoins.toLocaleString()} coins</strong><small>{bundle.name}{bundle.bonusCoins ? ` · includes ${bundle.bonusCoins.toLocaleString()} bonus` : ''}</small></span>
          <button className="sir-pill" type="button" aria-label={session.user ? `Buy ${bundle.totalCoins.toLocaleString()} coins for ${money(bundle.priceCents, bundle.currency)}` : `Sign in to buy ${bundle.totalCoins.toLocaleString()} coins`} disabled={Boolean(busy) || session.status === 'loading' || !purchasesEnabled || (Boolean(session.user) && (!wallet?.canPurchase || Boolean(wallet?.frozen)))} onClick={() => void checkout(bundle)}>{busy === bundle.id ? 'Opening Stripe…' : money(bundle.priceCents, bundle.currency)}</button>
        </li>)}</ul> : <p className={styles.muted}>No coin bundles are available.</p>}
      </section>}
      <SiteFooter className={styles.footer} />
    </main>
    <SiteNav active="wallet" session={session} returnTo="/wallet" />
  </div>;
}
