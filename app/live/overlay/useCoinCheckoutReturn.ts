'use client';

import { useEffect, useRef, useState } from 'react';

export type CoinCheckoutReturn = { id: number; message: string; tone: 'info' | 'success' | 'error' };

const CONFIRM_ATTEMPTS = 4;
const CONFIRM_DELAY_MS = 1_500;

/* A coin checkout started from the live room comes back to /live/stream?coins=success&session_id=… (or
   ?coins=cancelled). This confirms the payment the way the wallet page does: the status read also credits a paid
   session the Stripe webhook hasn't reached yet. The query is dropped straight away, so a reload doesn't repeat it. */
export function useCoinCheckoutReturn(): CoinCheckoutReturn | null {
  const [result, setResult] = useState<CoinCheckoutReturn | null>(null);
  // Runs once per page load, including under React's development double effect.
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const params = new URLSearchParams(window.location.search);
    const outcome = params.get('coins');
    if (outcome !== 'success' && outcome !== 'cancelled') return;
    const sessionId = params.get('session_id') || '';
    params.delete('coins');
    params.delete('session_id');
    const query = params.toString();
    window.history.replaceState(null, '', `${window.location.pathname}${query ? `?${query}` : ''}${window.location.hash}`);

    let id = 0;
    const show = (message: string, tone: CoinCheckoutReturn['tone']) => setResult({ id: (id += 1), message, tone });
    if (outcome === 'cancelled') { show('Checkout cancelled. No charge was made.', 'info'); return; }
    if (!/^cs_[A-Za-z0-9_]+$/.test(sessionId) || sessionId.length > 200) { show('That checkout link is incomplete. Your wallet shows your current balance.', 'error'); return; }

    void (async () => {
      show('Confirming your payment with Stripe…', 'info');
      for (let attempt = 0; attempt < CONFIRM_ATTEMPTS; attempt += 1) {
        try {
          const response = await fetch(`/api/coins/checkout/${encodeURIComponent(sessionId)}`, { credentials: 'include', cache: 'no-store' });
          if (response.ok) {
            const body = await response.json() as { status?: string; coins?: number };
            if (body.status === 'paid') { show(`${Number(body.coins || 0).toLocaleString()} coins were added to your wallet.`, 'success'); return; }
            if (body.status === 'review') { show('Your payment is under review. Coins were not credited automatically.', 'error'); return; }
          } else if (response.status === 400 || response.status === 401 || response.status === 404) {
            show('We could not confirm that checkout. Your wallet shows your current balance.', 'error');
            return;
          }
        } catch {
          // Network hiccup: try again.
        }
        await new Promise(resolve => window.setTimeout(resolve, CONFIRM_DELAY_MS));
      }
      show('Payment received or still processing. Your balance updates in a moment.', 'info');
    })();
  }, []);

  return result;
}
