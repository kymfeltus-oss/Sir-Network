'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { SiteFooter, SiteHeader, SiteNav } from '../_sir/SiteShell';
import { useSirSession } from '../_sir/session';
import styles from './Wallet.module.css';

type Bundle = { id: string; name: string; coins: number; bonusCoins: number; totalCoins: number; priceCents: number; currency: string };
type Setup = { enabled: boolean; mode: 'live' | 'test' | null; problems: string[] };
type Wallet = { balance: number; frozen: boolean; lifetimePurchased: number; lifetimeSpent: number; ledger: { id: number; delta: number; balanceAfter: number; kind: string; memo: string; created: number }[]; purchasesEnabled: boolean; testMode?: boolean; canPurchase: boolean; purchaseMessage?: string; setup?: Setup };

const KIND_LABEL: Record<string, string> = { purchase: 'Coins bought', gift_sent: 'Gift sent', refund_reversal: 'Refund', adjustment: 'Adjustment' };
const CLOSED_MESSAGE = 'Coin purchases open soon. Coins already in your wallet still work for gifts.';

function money(cents: number, currency = 'usd') {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: currency.toUpperCase() }).format(cents / 100);
}

function dateLabel(value: number) {
  return value ? new Date(value * 1000).toLocaleString() : 'Time unavailable';
}

async function responseMessage(response: Response, fallback: string) {
  const body = await response.json().catch(() => ({})) as { detail?: string; error?: string };
  return body.detail || body.error || `${fallback} (${response.status}).`;
}

export default function WalletClient() {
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

  const unavailableReason = useMemo(() => {
    if (wallet && !wallet.canPurchase) return wallet.purchaseMessage || 'Sign in with your own account to buy coins.';
    if (!purchasesEnabled) return CLOSED_MESSAGE;
    return '';
  }, [purchasesEnabled, wallet]);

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
    <SiteHeader session={session} returnTo="/wallet" />
    <main className={styles.main} id="main" tabIndex={-1}>
      <header className={styles.hero}>
        <div><span className={styles.eyebrow}>SIR. NETWORK / LIVE ECONOMY</span><h1>Get your<br />COOOINS<span className="sir-dot">.</span></h1><p>Top up your wallet securely through Stripe, then use your coins for live creator gifts when the room is on air.</p></div>
        <Link className="sir-btn sir-btn-out" href="/live">Back to the live room</Link>
      </header>

      {error ? <p className={styles.error} role="alert">{error}</p> : null}
      {message ? <p className={styles.success} role="status">{message}</p> : null}

      <section className={styles.walletCard} aria-labelledby="wallet-balance-title">
        <div><span className={styles.eyebrow}>AVAILABLE COINS</span><strong id="wallet-balance-title">{session.status === 'signed-in' ? (wallet ? wallet.balance.toLocaleString() : '…') : '—'}</strong><p>{session.status === 'signed-in' ? 'Verified wallet balance.' : 'Sign in to view your balance.'}</p></div>
        <div className={styles.walletStats}><span>Purchased<br /><b>{wallet?.lifetimePurchased.toLocaleString() || '0'}</b></span><span>Spent<br /><b>{wallet?.lifetimeSpent.toLocaleString() || '0'}</b></span></div>
      </section>

      {testMode ? <p className={styles.notice} role="note"><b>Test mode.</b> Checkout uses Stripe test cards and no real money moves. The live site only sells coins with real payments.</p> : null}
      {unavailableReason ? <p className={styles.notice}>{unavailableReason}</p> : null}
      {wallet?.setup && !wallet.setup.enabled ? <section className={styles.setup} aria-labelledby="coin-setup-title"><span className={styles.eyebrow}>ONLY STAFF SEE THIS</span><h2 id="coin-setup-title">Coin sales need setting up.</h2><ul>{wallet.setup.problems.map(problem => <li key={problem}>{problem}</li>)}</ul><p>Change these in the Vercel project settings, then redeploy. The <Link href="/owner/cockpit">Production Cockpit</Link> can test the Stripe key.</p></section> : null}
      {!session.user && session.status !== 'loading' ? <p className={styles.notice}><Link href="/account?mode=login&returnTo=%2Fwallet">Sign in</Link> to purchase coins. Your wallet belongs to your account.</p> : null}

      <section className={styles.section} aria-labelledby="bundles-title">
        <div className={styles.sectionHead}><div><span className={styles.eyebrow}>COIN BUNDLES</span><h2 id="bundles-title">Choose your top-up.</h2></div></div>
        {loading ? <p className={styles.muted}>Loading available bundles…</p> : bundles.length ? <div className={styles.grid}>{bundles.map(bundle => <article className={styles.bundle} key={bundle.id}>
          <span className={styles.bundleName}>{bundle.name}</span><strong>{bundle.totalCoins.toLocaleString()} <small>COINS</small></strong>
          <p>{bundle.coins.toLocaleString()} coins{bundle.bonusCoins ? ` + ${bundle.bonusCoins.toLocaleString()} bonus` : ''}</p>
          <button className="sir-btn sir-btn-lime" type="button" disabled={Boolean(busy) || session.status === 'loading' || !purchasesEnabled || (Boolean(session.user) && (!wallet?.canPurchase || Boolean(wallet?.frozen)))} onClick={() => void checkout(bundle)}>{busy === bundle.id ? 'Opening Stripe…' : !session.user ? 'Sign in to buy' : money(bundle.priceCents, bundle.currency)}</button>
        </article>)}</div> : <p className={styles.notice}>No coin bundles are available.</p>}
      </section>

      <section className={styles.section} aria-labelledby="transactions-title"><div className={styles.sectionHead}><div><span className={styles.eyebrow}>WALLET HISTORY</span><h2 id="transactions-title">Your transactions.</h2></div></div>{wallet?.ledger.length ? <div className={styles.ledger}>{wallet.ledger.map(row => <div className={styles.ledgerRow} key={row.id}><span><strong>{KIND_LABEL[row.kind] || row.kind.replaceAll('_', ' ')}</strong><small>{row.memo || 'Coin wallet activity'} · {dateLabel(row.created)}</small></span><b className={row.delta > 0 ? styles.credit : styles.debit}>{row.delta > 0 ? '+' : ''}{row.delta.toLocaleString()}</b></div>)}</div> : <p className={styles.muted}>{session.user ? 'No coin transactions recorded yet.' : 'Sign in to view wallet history.'}</p>}</section>
      <SiteFooter />
    </main>
    <SiteNav active="wallet" session={session} returnTo="/wallet" />
  </div>;
}

