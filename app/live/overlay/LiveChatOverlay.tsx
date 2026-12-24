'use client';

import { Flag, Pin, Send } from 'lucide-react';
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
  /** Adds a report button to each chat message. */
  onReport?: (line: LiveChatLine) => void;
  /** A status or error line above the composer. */
  notice?: ReactNode;
  /** Extra controls inside the composer, before Send (the reaction picker). */
  accessory?: ReactNode;
  /** Shown above the pinned message (the reaction picker's choices). */
  above?: ReactNode;
  limit?: number;
  className?: string;
  /** `panel`: fills the space it is given instead of floating over the video, with authors' initials. */
  variant?: 'overlay' | 'panel';
  /** Shown at the top of the panel. */
  header?: ReactNode;
  /** Buttons beside the composer. */
  actions?: ReactNode;
};

/* The live chat shared by the viewer room (as a panel), Streamer POV and the host camera screen (over the video). It has
   no position of its own: each screen places it with `className`. */
export default function LiveChatOverlay({ lines, pinned, composer, onAuthor, onReport, notice, accessory, above, limit = 8, className = '', variant = 'overlay', header, actions }: LiveChatOverlayProps) {
  const listRef = useRef<HTMLDivElement>(null);
  const started = useRef(false);
  const panel = variant === 'panel';
  const pinnedKey = pinned ? String(pinned.id) : '';
  const visible = lines.filter(line => !pinnedKey || String(line.id) !== pinnedKey).slice(-limit);
  const lastKey = visible.at(-1)?.id;

  // Follow new lines unless the viewer has scrolled up to read older ones.
  useEffect(() => {
    const list = listRef.current;
    if (!list || lastKey === undefined) return;
    // The panel holds a longer history: it opens at the newest line.
    if (panel && !started.current) list.scrollTop = list.scrollHeight;
    started.current = true;
    if (list.scrollHeight - list.scrollTop - list.clientHeight < 60) list.scrollTop = list.scrollHeight;
  }, [lastKey, panel]);

  return <section className={`${styles.chat} ${panel ? styles.panel : ''} ${liveFont.variable} ${className}`} aria-label="Live chat">
    {header}
    {panel ? null : above}
    {pinned ? <div className={styles.pinned} role="note" aria-label="Pinned comment"><Pin size={13} aria-hidden="true" /><span><b>@{pinned.author}</b>{pinned.text}</span></div> : null}
    <div className={styles.list} ref={listRef} aria-live="polite">
      {visible.map(line => <div className={`${styles.line} ${line.kind === 'gift' ? styles.gift : line.kind === 'event' ? styles.event : ''}`} key={line.id}>
        {panel ? <i className={styles.initial} aria-hidden="true">{line.author.slice(0, 1).toUpperCase()}</i> : null}
        {onAuthor && line.kind !== 'event'
          ? <button className={styles.author} type="button" onClick={() => onAuthor(line.author)} aria-label={`Open ${line.author}'s profile`}>@{line.author}</button>
          : <strong className={styles.author}>{line.kind === 'gift' ? <img className={styles.giftMark} src={GENERIC_GIFT_ART} alt="" /> : line.kind === 'event' ? '' : '@'}{line.author}</strong>}
        <span>{line.text}</span>
        {onReport && (!line.kind || line.kind === 'chat') ? <button className={styles.report} type="button" onClick={() => onReport(line)} aria-label={`Report message from ${line.author}`} title="Report message"><Flag size={13} aria-hidden="true" /></button> : null}
      </div>)}
    </div>
    {panel ? above : null}
    {notice}
    <div className={styles.bar}>
    <form className={styles.composer} onSubmit={composer.onSubmit}>
      <input ref={composer.inputRef} value={composer.value} onChange={event => composer.onChange(event.target.value)} maxLength={500} disabled={composer.disabled} placeholder={composer.placeholder} aria-label={composer.label} enterKeyHint="send" />
      {accessory}
      <button className={styles.send} type="submit" disabled={!composer.value.trim() || composer.disabled || composer.sending} aria-label="Send chat message"><Send size={17} aria-hidden="true" /></button>
    </form>
    {actions}
    </div>
  </section>;
}

/* For buttons passed as `accessory`, so they match the composer. */
export const chatAccessoryClassName = styles.accessory;
export const chatNoticeClassName = styles.notice;
