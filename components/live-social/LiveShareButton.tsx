'use client';

import { Share2 } from 'lucide-react';
import { useState } from 'react';
import styles from './LiveSocial.module.css';

type LiveShareButtonProps = {
  liveUrl?: string;
  title?: string;
  compact?: boolean;
  /** `rail`: one icon button for the Live room's right-side rail; its result goes to `onStatus` instead of inline text. */
  variant?: 'buttons' | 'rail';
  className?: string;
  disabled?: boolean;
  onStatus?: (message: string) => void;
};

/* Always an absolute link: a relative one copied to the clipboard is useless outside this site.
   Social sites remember a link's preview card for weeks, so the hour is added: each show gets a fresh card with its
   own title instead of an earlier show's. */
function currentLiveUrl(liveUrl?: string) {
  const path = liveUrl || `/live/stream?show=${new Date().toISOString().slice(0, 13)}`;
  return typeof window === 'undefined' ? path : new URL(path, window.location.origin).toString();
}

export default function LiveShareButton({ liveUrl, title = 'SIR. NETWORK Live', compact = false, variant = 'buttons', className, disabled = false, onStatus }: LiveShareButtonProps) {
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const report = (next: string) => { setMessage(next); onStatus?.(next); };

  const share = async () => {
    const url = currentLiveUrl(liveUrl);
    setBusy(true);
    setMessage('');
    try {
      if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
        await navigator.share({ title, text: 'Watch SIR. NETWORK Live.', url });
        report('Shared.');
      } else if (typeof navigator !== 'undefined' && navigator.clipboard) {
        await navigator.clipboard.writeText(url);
        report('Live link copied.');
      } else {
        report('Sharing is unavailable in this browser.');
      }
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return;
      report('Sharing is unavailable right now.');
    } finally {
      setBusy(false);
    }
  };

  const copy = async () => {
    if (typeof navigator === 'undefined' || !navigator.clipboard) {
      report('Copy is unavailable in this browser.');
      return;
    }
    try {
      await navigator.clipboard.writeText(currentLiveUrl(liveUrl));
      report('Live link copied.');
    } catch {
      report('Copy is unavailable right now.');
    }
  };

  if (variant === 'rail') return <button className={className} type="button" onClick={() => void share()} disabled={busy || disabled} aria-label="Share this live stream"><Share2 size={26} aria-hidden="true" /><span>Share</span></button>;

  return <div className={styles.shareActions} aria-label="Share Live">
    <button className={styles.shareButton} type="button" onClick={() => void share()} disabled={busy}>{compact ? 'Share' : 'Share Live'}</button>
    <button className={`${styles.shareButton} ${styles.secondary}`} type="button" onClick={() => void copy()} disabled={busy}>Copy link</button>
    {message ? <span className={styles.hint} role="status">{message}</span> : null}
  </div>;
}
