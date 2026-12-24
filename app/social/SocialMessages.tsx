'use client';

import { type FormEvent, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { api, post } from './socialApi';
import { Avatar, FounderBadge, fullDate, isFounder, postHref, profileHref, relativeTime, type FeedPerson, type FeedUser } from './SocialShared';
import { SocialIcon } from './SocialIcons';
import ReportDialog from '../_sir/ReportDialog';
import css from './Feed.module.css';

type Message = { id: number; sender: number; recipient?: number; body: string; created: number; kind?: string; shared_record_id?: number | null };
type Conversation = { person: FeedPerson | null; last?: Message | null; unread: number };

/** The server keeps no presence, so the ring means "sent you a message in the last five minutes". */
const ACTIVE_SECONDS = 5 * 60;
function recentlyActive(conversation?: Conversation) {
  const last = conversation?.last;
  return Boolean(last && last.sender === conversation?.person?.id && Date.now() / 1000 - last.created < ACTIVE_SECONDS);
}

export default function SocialMessages({ me, recipient, share, onNotice }: { me: FeedUser; recipient: string; share: number | null; onNotice: (text: string) => void }) {
  const [conversations, setConversations] = useState<Conversation[] | null>(null);
  const [mode, setMode] = useState('off');
  const [peer, setPeer] = useState<FeedPerson | null>(null);
  const [thread, setThread] = useState<Message[] | null>(null);
  const [draft, setDraft] = useState('');
  const [attached, setAttached] = useState<number | null>(share);
  const [query, setQuery] = useState('');
  const [found, setFound] = useState<FeedPerson[] | null>(null);
  const [error, setError] = useState('');
  const [sending, setSending] = useState(false);
  const [reporting, setReporting] = useState<number | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const openId = useRef(0);
  const fail = (cause: unknown) => setError(cause instanceof Error ? cause.message : 'Messages are unavailable.');

  const open = async (person: FeedPerson, unread: boolean) => {
    openId.current = person.id;
    setPeer(person); setThread(null); setError(''); setDraft(''); setQuery(''); setFound(null);
    try {
      const result = await api<{ items: Message[] }>(`/api/social/messages/${person.id}`);
      if (openId.current !== person.id) return;
      setThread(result.items || []);
      if (unread) {
        await post(`/api/social/messages/${person.id}/read`);
        setConversations(items => items && items.map(item => item.person?.id === person.id ? { ...item, unread: 0 } : item));
      }
    } catch (cause) { if (openId.current === person.id) { setThread([]); fail(cause); } }
  };

  const load = async () => {
    setError('');
    try {
      const [list, preference] = await Promise.all([api<{ items: Conversation[] }>('/api/social/messages'), api<{ mode: string }>('/api/social/messages/preferences')]);
      const items = (list.items || []).filter(item => item.person);
      setConversations(items);
      setMode(preference.mode);
      if (recipient) {
        const known = items.find(item => item.person?.handle.toLowerCase() === recipient.toLowerCase());
        await open(known?.person || await api<FeedPerson>(`/api/social/accounts/${encodeURIComponent(recipient)}`), Boolean(known?.unread));
      }
    } catch (cause) { setConversations(items => items || []); fail(cause); }
  };
  useEffect(() => { void load(); }, [recipient]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (scroller.current) scroller.current.scrollTop = scroller.current.scrollHeight; }, [thread]);

  // People search waits for a pause in typing, so one search is one request.
  useEffect(() => {
    const text = query.trim();
    if (!text) { setFound(null); return; }
    let live = true;
    const timer = window.setTimeout(() => {
      api<{ items: FeedPerson[] }>(`/api/social/messages/people?q=${encodeURIComponent(text)}`).then(result => { if (live) setFound((result.items || []).filter(person => person.id !== me.id)); }).catch(cause => { if (live) fail(cause); });
    }, 350);
    return () => { live = false; window.clearTimeout(timer); };
  }, [query, me.id]);

  const send = async (event: FormEvent) => {
    event.preventDefault();
    const body = draft.trim();
    if (!peer || sending || (!body && !attached)) return;
    const target = peer;
    setSending(true); setError('');
    try {
      const result = await post<{ id: number }>(`/api/social/messages/${target.id}`, { body, kind: attached ? 'share' : 'text', shared_record_id: attached });
      const message: Message = { id: result.id, sender: me.id, recipient: target.id, body, created: Math.floor(Date.now() / 1000), kind: attached ? 'share' : 'text', shared_record_id: attached };
      if (openId.current === target.id) setThread(items => [...(items || []), message]);
      setConversations(items => [{ person: target, last: message, unread: 0 }, ...(items || []).filter(item => item.person?.id !== target.id)]);
      setDraft(''); setAttached(null);
    } catch (cause) { fail(cause); }
    finally { setSending(false); }
  };
  const changeMode = async (next: string) => {
    const previous = mode;
    setMode(next);
    try { await post('/api/social/messages/preferences', { mode: next }, 'PUT'); onNotice('Message permissions saved.'); } catch (cause) { setMode(previous); fail(cause); }
  };
  const block = async () => {
    if (!peer || !window.confirm(`Block @${peer.handle}? You will stop following each other.`)) return;
    try {
      await post(`/api/social/accounts/${peer.id}/block`, { active: true });
      onNotice(`@${peer.handle} is blocked.`);
      setConversations(rows => rows && rows.filter(row => row.person?.id !== peer.id));
      openId.current = 0; setPeer(null);
    } catch (cause) { fail(cause); }
  };

  const current = conversations?.find(item => item.person?.id === peer?.id);
  const face = (person: FeedPerson, active: boolean, size: number) => <span className={`${css.presence} ${active ? css.presenceOn : ''}`}><Avatar src={person.avatar} name={person.name} size={size} /></span>;
  const personRow = (person: FeedPerson, conversation?: Conversation) => {
    const active = recentlyActive(conversation);
    const last = conversation?.last;
    const preview = last ? `${last.sender === me.id ? 'You: ' : ''}${last.body || (last.kind === 'share' ? 'Shared a post' : 'Sent an attachment')}` : `@${person.handle}`;
    return <button type="button" key={person.id} className={`${css.dmRow} ${conversation?.unread ? css.dmUnread : ''}`} aria-current={peer?.id === person.id || undefined} onClick={() => void open(person, Boolean(conversation?.unread))}>
      {face(person, active, 52)}
      <span className={css.dmRowText}><strong>{person.name}</strong><span>{preview}{last ? ` · ${relativeTime(last.created)}` : ''}</span></span>
      {active ? <span className={css.srOnly}>Active recently</span> : null}
      {conversation?.unread ? <span className={css.dmDot} role="img" aria-label={`${conversation.unread} unread`} /> : null}
    </button>;
  };

  return <section className={`${css.dm} ${peer ? css.dmOpen : ''}`} aria-label="Direct messages">
    <div className={css.dmList}>
      <header className={css.dmHead}><h1>{me.handle}</h1><label>Who can message me<select value={mode} onChange={event => void changeMode(event.target.value)}><option value="off">Nobody</option><option value="following">People I follow</option><option value="all">Everyone</option></select></label></header>
      <div className={css.searchBar}><SocialIcon name="search" /><input type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="Search people to message" aria-label="Search people to message" /></div>
      {attached && !peer ? <p className={css.status} role="status">Choose who to send this post to.</p> : null}
      {error && !peer ? <p className={css.formError} role="alert">{error}</p> : null}
      <div className={css.dmRows}>
        {found ? (found.length ? found.map(person => personRow(person, conversations?.find(item => item.person?.id === person.id))) : <p className={css.empty}>No people match that search.</p>)
          : !conversations ? <p className={css.status} role="status">Loading messages…</p>
          : conversations.length ? conversations.map(item => item.person && personRow(item.person, item))
          : <p className={css.empty}>No messages yet. Search for someone to start a conversation.</p>}
      </div>
    </div>
    <div className={css.dmThread}>
      {peer ? <>
        <header className={css.dmPeer}>
          <button type="button" className={`${css.iconButton} ${css.dmBack}`} onClick={() => { openId.current = 0; setPeer(null); setError(''); }} aria-label="Back to messages"><SocialIcon name="left" /></button>
          {face(peer, recentlyActive(current), 40)}
          <div className={css.postWho}><Link href={profileHref(peer.handle)} className={css.handleLink}>{peer.name}</Link><span className={css.postSub}><span>{recentlyActive(current) ? 'Active recently' : `@${peer.handle}`}</span>{isFounder(peer.handle) ? <FounderBadge /> : null}</span></div>
          <button type="button" className={`${css.textButton} ${css.pushRight}`} onClick={() => void block()}>Block</button>
        </header>
        <div className={css.dmMessages} ref={scroller} role="log" aria-label={`Conversation with ${peer.name}`} tabIndex={0}>
          {!thread ? <p className={css.status} role="status">Loading conversation…</p> : !thread.length ? <p className={css.empty}>Say hello to {peer.name}.</p> : thread.map((message, index) => {
            const mine = message.sender === me.id;
            const before = thread[index - 1];
            return <div key={message.id} className={css.dmLine}>
              {!before || message.created - before.created > 3600 ? <time className={css.dmTime}>{fullDate(message.created)}</time> : null}
              <div className={`${css.dmBubble} ${mine ? css.dmMine : ''}`} title={fullDate(message.created)}>
                {message.shared_record_id ? <Link href={postHref(message.shared_record_id)} className={css.dmShared}><SocialIcon name="image" />View shared post</Link> : null}
                {message.body ? <span>{message.body}</span> : null}
              </div>
              {mine ? null : <button type="button" className={css.dmReport} onClick={() => setReporting(message.id)} aria-label={`Report message from ${peer.handle}`} title="Report message"><SocialIcon name="flag" /></button>}
            </div>;
          })}
        </div>
        {error ? <p className={css.formError} role="alert">{error}</p> : null}
        <form className={css.dmCompose} onSubmit={send}>
          {attached ? <p className={css.dmAttached}><Link href={postHref(attached)}>Post attached</Link><button type="button" className={css.textButton} onClick={() => setAttached(null)}>Remove</button></p> : null}
          <div><input value={draft} onChange={event => setDraft(event.target.value)} maxLength={4000} placeholder="Message…" aria-label={`Message ${peer.name}`} /><button type="submit" disabled={sending || (!draft.trim() && !attached)}>Send</button></div>
        </form>
      </> : <div className={css.dmBlank}><SocialIcon name="share" /><strong>Your messages</strong><span>Choose a conversation or search for someone.</span></div>}
    </div>
    {reporting === null ? null : <ReportDialog what="message" send={reason => post(`/api/social/messages/${reporting}/report`, { reason })} onClose={() => setReporting(null)} />}
  </section>;
}
