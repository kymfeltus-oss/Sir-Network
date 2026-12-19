'use client';

import { useState } from 'react';
import styles from './LiveSocial.module.css';

type LiveShareButtonProps = {
  liveUrl?: string;
  title?: string;
  compact?: boolean;
};

function currentLiveUrl(liveUrl?: string) {
  if (liveUrl) return liveUrl;
  if (typeof window !== 'undefined') return `${window.location.origin}/live/stream`;
  return '/live/stream';
}

export default function LiveShareButton({ liveUrl, title = 'SIR. NETWORK Live', compact = false }: LiveShareButtonProps) {
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  const share = async () => {
    const url = currentLiveUrl(liveUrl);
    setBusy(true);
    setMessage('');
    try {
      if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
        await navigator.share({ title, text: 'Watch SIR. NETWORK Live.', url });
        setMessage('Shared.');
      } else if (typeof navigator !== 'undefined' && navigator.clipboard) {
        await navigator.clipboard.writeText(url);
        setMessage('Live link copied.');
      } else {
        setMessage('Sharing is unavailable in this browser.');
      }
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return;
      setMessage('Sharing is unavailable right now.');
    } finally {
      setBusy(false);
    }
  };

  const copy = async () => {
    if (typeof navigator === 'undefined' || !navigator.clipboard) {
      setMessage('Copy is unavailable in this browser.');
      return;
    }
    try {
      await navigator.clipboard.writeText(currentLiveUrl(liveUrl));
      setMessage('Live link copied.');
    } catch {
      setMessage('Copy is unavailable right now.');
    }
  };

  return <div className={styles.shareActions} aria-label="Share Live">
    <button className={styles.shareButton} type="button" onClick={() => void share()} disabled={busy}>{compact ? 'Share' : 'Share Live'}</button>
    <button className={`${styles.shareButton} ${styles.secondary}`} type="button" onClick={() => void copy()} disabled={busy}>Copy link</button>
    {message ? <span className={styles.hint} role="status">{message}</span> : null}
  </div>;
}
