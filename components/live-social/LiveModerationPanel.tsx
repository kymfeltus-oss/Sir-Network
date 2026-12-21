'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { canProduce, useSirSession } from '../../app/_sir/session';
import type { LiveSocialChatSettings, LiveSocialModerationMessage, LiveSocialParticipant } from './types';
import styles from './LiveSocial.module.css';

type SessionPayload = { viewerCount?: unknown; chat?: Partial<LiveSocialChatSettings> | null; participants?: LiveSocialParticipant[] };

const DEFAULT_SETTINGS: LiveSocialChatSettings = { enabled: true, readOnly: false, slowModeSeconds: 0, blockedKeywords: [] };

async function responseMessage(response: Response, fallback: string) {
  const body = await response.json().catch(() => ({})) as { error?: string; detail?: string };
  return body.error || body.detail || `${fallback} (${response.status}).`;
}

export default function LiveModerationPanel() {
  const session = useSirSession();
  const owner = canProduce(session.user);
  const [settings, setSettings] = useState<LiveSocialChatSettings | null>(null);
  const [messages, setMessages] = useState<LiveSocialModerationMessage[]>([]);
  const [participants, setParticipants] = useState<LiveSocialParticipant[]>([]);
  const [viewerCount, setViewerCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const loadInFlightRef = useRef(false);

  const load = useCallback(async () => {
    if (!owner) return;
    if (loadInFlightRef.current) return;
    loadInFlightRef.current = true;
    const controller = new AbortController();
    const abortTimer = window.setTimeout(() => controller.abort(), 5_000);
    try {
      const [sessionResponse, chatResponse] = await Promise.all([
        fetch('/api/live/session', { credentials: 'include', cache: 'no-store', signal: controller.signal }),
        fetch('/api/owner/chat', { credentials: 'include', cache: 'no-store', signal: controller.signal }),
      ]);
      if (!sessionResponse.ok) throw new Error(await responseMessage(sessionResponse, 'Live session state unavailable'));
      if (!chatResponse.ok) throw new Error(await responseMessage(chatResponse, 'Moderation state unavailable'));
      const live = await sessionResponse.json() as SessionPayload;
      const moderation = await chatResponse.json() as { messages?: LiveSocialModerationMessage[] };
      setSettings({ ...DEFAULT_SETTINGS, ...(live.chat || {}) });
      setParticipants(Array.isArray(live.participants) ? live.participants : []);
      setViewerCount(Math.max(0, Number(live.viewerCount) || 0));
      setMessages(Array.isArray(moderation.messages) ? moderation.messages : []);
      setError('');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Moderation state unavailable.');
    } finally {
      window.clearTimeout(abortTimer);
      loadInFlightRef.current = false;
      setLoading(false);
    }
  }, [owner]);

  useEffect(() => {
    if (!owner) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    let timer: number | undefined;
    const poll = async () => {
      await load();
      if (!cancelled) timer = window.setTimeout(() => void poll(), 3500);
    };
    void poll();
    return () => {
      cancelled = true;
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [load, owner]);

  const saveSettings = async (patch: Partial<LiveSocialChatSettings>) => {
    if (!settings || busy) return;
    const next = { ...settings, ...patch };
    setSettings(next);
    setBusy('settings');
    setError('');
    setSuccess('');
    try {
      const response = await fetch('/api/owner/chat', { method: 'PATCH', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'settings', enabled: next.enabled, readOnly: next.readOnly, slowModeSeconds: next.slowModeSeconds, blockedKeywords: next.blockedKeywords }) });
      if (!response.ok) throw new Error(await responseMessage(response, 'Chat settings could not be saved'));
      setSuccess('Chat settings saved.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Chat settings could not be saved.');
      await load();
    } finally {
      setBusy('');
    }
  };

  const moderateMessage = async (message: LiveSocialModerationMessage, action: 'hide' | 'pin' | 'block') => {
    if (busy) return;
    const value = action === 'hide' ? !message.hidden : action === 'pin' ? !message.pinned : !message.authorBlocked;
    setBusy(`${action}:${message.id}`);
    setError('');
    setSuccess('');
    try {
      const body = action === 'hide'
        ? { id: message.id, hidden: value }
        : action === 'pin'
          ? { id: message.id, action, pinned: value }
          : { id: message.id, action, blocked: value };
      const response = await fetch('/api/owner/chat', { method: 'PATCH', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      if (!response.ok) throw new Error(await responseMessage(response, 'Moderation action failed'));
      setSuccess(action === 'hide' ? value ? 'Comment hidden.' : 'Comment restored.' : action === 'pin' ? value ? 'Comment pinned.' : 'Comment unpinned.' : value ? 'User blocked from live chat.' : 'User unblocked from live chat.');
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Moderation action failed.');
    } finally {
      setBusy('');
    }
  };

  if (!owner) return null;

  return <section className={styles.panel} aria-label="Live moderation and audience management">
    <div className={styles.panelHeader}><div><span className={styles.eyebrow}>HOST / MODERATION</span><h2>Keep the room kind.</h2></div><span className={styles.badge}>Owner controls</span></div>
    {loading ? <p className={styles.hint}>Loading moderation state…</p> : null}
    {error ? <p className={styles.error} role="alert">{error}</p> : null}
    {success ? <p className={styles.success} role="status">{success}</p> : null}

    {settings ? <div className={styles.settings}>
      <label className={styles.settingRow}><span><b>Chat enabled</b><small>Allow comments while the room is live.</small></span><input type="checkbox" checked={settings.enabled} onChange={event => void saveSettings({ enabled: event.target.checked })} disabled={Boolean(busy)} /></label>
      <label className={styles.settingRow}><span><b>Read-only chat</b><small>Viewers can read, but only the host/moderation flow can change access.</small></span><input type="checkbox" checked={settings.readOnly} onChange={event => void saveSettings({ readOnly: event.target.checked })} disabled={Boolean(busy)} /></label>
      <label className={styles.settingRow}><span><b>Slow mode</b><small>Minimum seconds between messages from one viewer.</small></span><select className={styles.select} value={settings.slowModeSeconds} onChange={event => void saveSettings({ slowModeSeconds: Number(event.target.value) })} disabled={Boolean(busy)}><option value={0}>Off</option><option value={10}>10 sec</option><option value={30}>30 sec</option><option value={60}>60 sec</option></select></label>
      <div className={`${styles.settingRow} ${styles.unsupported}`} aria-disabled="true"><span><b>Followers-only chat</b><small>Not supported by the current Live chat API; no restriction is being faked.</small></span><input type="checkbox" disabled /></div>
      <div className={`${styles.settingRow} ${styles.unsupported}`} aria-disabled="true"><span><b>Subscribers / members-only chat</b><small>No live entitlement gate is exposed by the current API.</small></span><input type="checkbox" disabled /></div>
      <p className={styles.hint}>Blocked words are enforced by the existing API, but the owner GET contract does not return the current word list. This panel does not overwrite or pretend to display that hidden state.</p>
    </div> : null}

    <div><div className={styles.tag}>AUDIENCE</div><div className={styles.metrics}><div className={styles.metric}><span>Watching now</span><strong>{viewerCount.toLocaleString()}</strong></div><div className={styles.metric}><span>Known stages</span><strong>{participants.length.toLocaleString()}</strong></div><div className={styles.metric}><span>Messages</span><strong>{messages.length.toLocaleString()}</strong></div></div><p className={styles.hint}>Presence exposes a truthful count, not individual viewer identities. Individual viewer mute/remove controls are unavailable until the backend exposes them.</p></div>

    {participants.length ? <div className={styles.participantList}>{participants.map(participant => <div className={styles.participantRow} key={participant.id}><div className={styles.participantMeta}><strong>{participant.displayName}</strong><small>{participant.role === 'host' ? 'Host' : 'Guest'} · {participant.status}</small></div><span className={styles.statusPill}>{participant.status}</span></div>)}</div> : null}

    <div><div className={styles.tag}>COMMENTS</div>{messages.length ? <div className={styles.commentList}>{messages.slice(0, 60).map(message => <article className={`${styles.comment} ${message.pinned ? styles.pinned : ''} ${message.hidden ? styles.hidden : ''}`} key={message.id}><div className={styles.commentTop}><strong>@{message.author}</strong><span>{message.hidden ? 'Hidden' : message.authorBlocked ? 'Blocked' : message.pinned ? 'Pinned' : 'Visible'}</span></div><p className={styles.commentBody}>{message.body}</p><div className={styles.commentActions}><button className={`${styles.button} ${styles.subtle}`} type="button" onClick={() => void moderateMessage(message, 'hide')} disabled={Boolean(busy)}>{message.hidden ? 'Restore' : 'Remove'}</button><button className={`${styles.button} ${styles.subtle}`} type="button" onClick={() => void moderateMessage(message, 'pin')} disabled={Boolean(busy)}>{message.pinned ? 'Unpin' : 'Pin'}</button><button className={`${styles.button} ${styles.subtle} ${styles.danger}`} type="button" onClick={() => void moderateMessage(message, 'block')} disabled={Boolean(busy)}>{message.authorBlocked ? 'Unblock' : 'Mute / block'}</button></div></article>)}</div> : <p className={styles.empty}>No comments in the current live session.</p>}</div>
    <p className={styles.hint}>The current backend supports hide/remove, pin, read-only, slow mode, blocked-word enforcement, and durable live-chat blocking. Temporary commenter mute and per-user moderator badges are not exposed, so this UI does not claim to provide them.</p>
  </section>;
}
