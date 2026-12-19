'use client';

import { useCallback, useEffect, useState } from 'react';
import LiveProfileCard from './LiveProfileCard';
import LiveShareButton from './LiveShareButton';
import type { LiveSocialChatMessage, LiveSocialFeed } from './types';
import styles from './LiveSocial.module.css';

type LiveAudiencePanelProps = {
  hostHandle?: string;
  liveUrl?: string;
  onHide?: () => void;
};

const EMPTY_FEED: LiveSocialFeed = { live: false, chat: [], supporters: [], viewerCount: 0 };

function text(value: unknown, fallback = '') {
  return typeof value === 'string' && value.trim() ? value.trim() : fallback;
}

function number(value: unknown) {
  const result = Number(value);
  return Number.isFinite(result) ? result : 0;
}

function chatItems(value: unknown): LiveSocialChatMessage[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap(item => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return [];
    const row = item as Record<string, unknown>;
    const body = text(row.body ?? row.text);
    if (!body) return [];
    const createdAt = text(row.createdAt ?? row.created, new Date().toISOString());
    return [{ id: number(row.id) || Date.now(), author: text(row.author ?? row.handle ?? row.name, 'Member'), body, createdAt, pinned: Boolean(row.pinned) }];
  });
}

function feedFrom(body: Record<string, unknown>): LiveSocialFeed {
  const supporterRows = Array.isArray(body.supporters) ? body.supporters : [];
  return {
    live: Boolean(body.live ?? body.isLive),
    sessionStatus: text(body.sessionStatus, Boolean(body.live ?? body.isLive) ? 'live' : 'offline'),
    title: text(body.title),
    chat: chatItems(body.chat ?? body.messages),
    supporters: supporterRows.flatMap(item => {
      if (!item || typeof item !== 'object' || Array.isArray(item)) return [];
      const row = item as Record<string, unknown>;
      return [{ sender: text(row.sender, 'Supporter'), coins: number(row.coins), gifts: number(row.gifts) }];
    }),
    viewerCount: Math.max(0, number(body.viewerCount)),
  };
}

function timeLabel(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

export default function LiveAudiencePanel({ hostHandle, liveUrl, onHide }: LiveAudiencePanelProps) {
  const [feed, setFeed] = useState<LiveSocialFeed>(EMPTY_FEED);
  const [open, setOpen] = useState(true);
  const [profileHandle, setProfileHandle] = useState<string | null>(null);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      const response = await fetch('/api/live/feed', { credentials: 'include', cache: 'no-store' });
      if (!response.ok) throw new Error('Live audience feed unavailable.');
      setFeed(feedFrom(await response.json() as Record<string, unknown>));
      setError('');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Live audience feed unavailable.');
    }
  }, []);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => void load(), 2500);
    return () => window.clearInterval(timer);
  }, [load]);

  const pinned = feed.chat.filter(message => message.pinned).slice(-3);
  const recent = feed.chat.filter(message => !message.pinned).slice(-8);
  const topSupporter = feed.supporters[0];

  return <section className={styles.panel} aria-label="Live audience and social controls">
    <div className={styles.panelHeader}>
      <div><span className={styles.eyebrow}>LIVE SOCIAL</span><h2>Audience.</h2></div>
      <button className={styles.iconButton} type="button" onClick={() => onHide ? onHide() : setOpen(current => !current)} aria-expanded={onHide ? true : open} aria-label={onHide ? 'Hide live social panel' : open ? 'Hide audience details' : 'Show audience details'}>{onHide ? 'Hide' : open ? 'Hide' : 'Show'}</button>
    </div>
    {open ? <>
      <div className={styles.metrics}>
        <div className={styles.metric}><span>Watching</span><strong>{feed.viewerCount.toLocaleString()}</strong></div>
        <div className={styles.metric}><span>Messages</span><strong>{feed.chat.length.toLocaleString()}</strong></div>
        <div className={styles.metric}><span>Status</span><strong>{feed.live ? 'LIVE' : 'OFF'}</strong></div>
      </div>
      <LiveShareButton liveUrl={liveUrl} compact />
      {hostHandle ? <LiveProfileCard handle={hostHandle} compact /> : <p className={styles.hint}>Loading the creator&apos;s profile…</p>}
      {topSupporter ? <div className={styles.notice}><span aria-hidden="true">★</span><span><strong>Top supporter</strong> @{topSupporter.sender} · {topSupporter.coins.toLocaleString()} coins</span></div> : null}
      {pinned.length ? <div><div className={styles.tag}>PINNED COMMENTS</div><div className={styles.commentList}>{pinned.map(message => <Comment key={message.id} message={message} onProfile={() => setProfileHandle(message.author)} />)}</div></div> : null}
      <div><div className={styles.tag}>LIVE CHAT</div>{error ? <p className={styles.error}>{error}</p> : null}{recent.length ? <div className={styles.commentList}>{recent.map(message => <Comment key={message.id} message={message} onProfile={() => setProfileHandle(message.author)} />)}</div> : <p className={styles.empty}>No live comments yet.</p>}</div>
    </> : null}
    {profileHandle ? <div className={styles.sheetBackdrop} role="presentation" onClick={event => { if (event.target === event.currentTarget) setProfileHandle(null); }}><div className={styles.profileSheet}><LiveProfileCard handle={profileHandle} onClose={() => setProfileHandle(null)} /></div></div> : null}
  </section>;
}

function Comment({ message, onProfile }: { message: LiveSocialChatMessage; onProfile: () => void }) {
  return <article className={`${styles.comment} ${message.pinned ? styles.pinned : ''}`}>
    <div className={styles.commentTop}><button className={styles.iconButton} type="button" onClick={onProfile} aria-label={`Open ${message.author}'s profile`}>@{message.author}</button><time dateTime={message.createdAt}>{timeLabel(message.createdAt)}</time></div>
    <p className={styles.commentBody}>{message.body}</p>
    {message.pinned ? <span className={styles.tag}>Pinned by host</span> : null}
  </article>;
}
