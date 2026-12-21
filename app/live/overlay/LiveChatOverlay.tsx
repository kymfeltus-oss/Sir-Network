'use client';

import { Pin, Send } from 'lucide-react';
import { useEffect, useRef, type FormEvent, type ReactNode, type Ref } from 'react';
import { GENERIC_GIFT_ART } from '../../../lib/monetization/giftArt';
import { liveFont } from './liveFont';
import styles from './LiveChatOverlay.module.css';

export type LiveChatLine = { id: string | number; author: string; text: string; kind?: 'chat' | 'gift' | 'event' };

type Composer = {
  value: string;
  onChange: (value: string) => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  placeholder: string;
  label: string;
  disabled?: boolean;
  sending?: boolean;
  inputRef?: Ref<HTMLInputElement>;
};

type LiveChatOverlayProps = {
  lines: LiveChatLine[];
  /** The host's pinned message, shown above the latest lines (and left out of them). */
  pinned?: { id: string | number; author: string; text: string } | null;
  composer: Composer;
  /** Makes chat authors tappable, to open their profile. */
  onAuthor?: (author: string) => void;
  /** A status or error line above the composer. */
  notice?: ReactNode;
  /** Extra controls inside the composer, before Send (the reaction picker). */
  accessory?: ReactNode;
  /** Shown above the pinned message (the reaction picker's choices). */
  above?: ReactNode;
  limit?: number;
  className?: string;
};

/* The bottom-left live chat shared by the viewer room, Streamer POV and the host camera screen. It has no position of
   its own: each screen places it with `className`. */
export default function LiveChatOverlay({ lines, pinned, composer, onAuthor, notice, accessory, above, limit = 8, className = '' }: LiveChatOverlayProps) {
  const listRef = useRef<HTMLDivElement>(null);
  const pinnedKey = pinned ? String(pinned.id) : '';
  const visible = lines.filter(line => !pinnedKey || String(line.id) !== pinnedKey).slice(-limit);
  const lastKey = visible.at(-1)?.id;

  // Follow new lines unless the viewer has scrolled up to read older ones.
  useEffect(() => {
    const list = listRef.current;
    if (!list) return;
    if (list.scrollHeight - list.scrollTop - list.clientHeight < 60) list.scrollTop = list.scrollHeight;
  }, [lastKey]);

  return <section className={`${styles.chat} ${liveFont.variable} ${className}`} aria-label="Live chat">
    {above}
    {pinned ? <div className={styles.pinned} role="note" aria-label="Pinned comment"><Pin size={13} aria-hidden="true" /><span><b>@{pinned.author}</b>{pinned.text}</span></div> : null}
    <div className={styles.list} ref={listRef} aria-live="polite">
      {visible.map(line => <div className={`${styles.line} ${line.kind === 'gift' ? styles.gift : line.kind === 'event' ? styles.event : ''}`} key={line.id}>
        {onAuthor && line.kind !== 'event'
          ? <button className={styles.author} type="button" onClick={() => onAuthor(line.author)} aria-label={`Open ${line.author}'s profile`}>@{line.author}</button>
          : <strong className={styles.author}>{line.kind === 'gift' ? <img className={styles.giftMark} src={GENERIC_GIFT_ART} alt="" /> : line.kind === 'event' ? '' : '@'}{line.author}</strong>}
        <span>{line.text}</span>
      </div>)}
    </div>
    {notice}
    <form className={styles.composer} onSubmit={composer.onSubmit}>
      <input ref={composer.inputRef} value={composer.value} onChange={event => composer.onChange(event.target.value)} maxLength={500} disabled={composer.disabled} placeholder={composer.placeholder} aria-label={composer.label} enterKeyHint="send" />
      {accessory}
      <button className={styles.send} type="submit" disabled={!composer.value.trim() || composer.disabled || composer.sending} aria-label="Send chat message"><Send size={17} aria-hidden="true" /></button>
    </form>
  </section>;
}

/* For buttons passed as `accessory`, so they match the composer. */
export const chatAccessoryClassName = styles.accessory;
export const chatNoticeClassName = styles.notice;
