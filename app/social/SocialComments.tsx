'use client';

import { type FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { Avatar, FounderBadge, fullDate, isFounder, profileHref, relativeTime, useDialog, type FeedItem, type FeedUser, type SocialComment } from './SocialShared';
import ReportDialog from '../_sir/ReportDialog';
import { post } from './socialApi';
import { SocialIcon } from './SocialIcons';
import css from './Feed.module.css';

const QUICK_REACTIONS = ['Amen', 'Preach', 'Love this', 'So true', 'Congratulations', 'Praying for you'];

/**
 * Comments are stored flat, so a reply is a comment that opens with "@handle": it nests under the latest earlier
 * thread that member took part in.
 */
export function threadComments(comments: SocialComment[]) {
  const threads: Array<{ root: SocialComment; replies: SocialComment[] }> = [];
  for (const comment of comments) {
    const target = /^@([a-z0-9_.-]+)/i.exec(comment.body)?.[1].toLowerCase();
    const thread = target ? [...threads].reverse().find(({ root, replies }) => [root, ...replies].some(entry => entry.author.handle.toLowerCase() === target)) : undefined;
    if (thread) thread.replies.push(comment); else threads.push({ root: comment, replies: [] });
  }
  return threads;
}

/** The server has no comment likes, so they are kept per member on this device and never shown as a shared count. */
function useCommentLikes(userId?: number) {
  const key = `sir-comment-likes-${userId || 0}`;
  const [liked, setLiked] = useState<number[]>([]);
  useEffect(() => {
    try { const saved = JSON.parse(window.localStorage.getItem(key) || '[]'); setLiked(Array.isArray(saved) ? saved : []); } catch { setLiked([]); }
  }, [key]);
  const toggle = (id: number) => {
    const next = liked.includes(id) ? liked.filter(entry => entry !== id) : [...liked, id].slice(-500);
    setLiked(next);
    try { window.localStorage.setItem(key, JSON.stringify(next)); } catch { /* private mode: the like lasts for this visit */ }
  };
  return { liked, toggle };
}

type PanelProps = { item: FeedItem; me: FeedUser | null; signInHref: string; placeholder?: string; onPosted: (item: FeedItem) => void };

/** The comment thread and its input bar, shared by the sheet, the post page and the profile lightbox. */
export function CommentPanel({ item, me, signInHref, placeholder = 'Add a comment…', onPosted }: PanelProps) {
  const [comments, setComments] = useState<SocialComment[] | null>(item.comment_items || null);
  const [earlier, setEarlier] = useState<number | null>(null);
  const [draft, setDraft] = useState('');
  const [status, setStatus] = useState('');
  const [failed, setFailed] = useState(false);
  const [posting, setPosting] = useState(false);
  const [reporting, setReporting] = useState<number | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const { liked, toggle } = useCommentLikes(me?.id);
  const threads = useMemo(() => threadComments(comments || []), [comments]);

  const load = async (before?: number) => {
    setFailed(false);
    setStatus('Loading comments…');
    try {
      const response = await fetch(`/api/social/comments/${item.id}/page${before ? `?before=${before}` : ''}`, { credentials: 'include' });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || payload.detail || 'Comments are unavailable.');
      setComments(current => before ? [...(payload.items || []), ...(current || [])] : payload.items || []);
      setEarlier(payload.next || null);
      setStatus('');
    } catch (cause) { setFailed(true); setStatus(cause instanceof Error ? cause.message : 'Comments are unavailable.'); }
  };
  useEffect(() => {
    if (item.comment_items) return;
    if (Number(item.comments || 0)) void load(); else setComments([]);
  }, [item.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const body = draft.trim();
    if (!body || posting) return;
    setPosting(true);
    setStatus('');
    try {
      const response = await fetch(`/api/records/${item.id}/comments`, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ body }) });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || payload.detail || 'Comment failed.');
      setDraft('');
      setComments(current => [...(current || []), payload]);
      onPosted(item);
      window.requestAnimationFrame(() => list.current?.querySelector(`[data-comment="${payload.id}"]`)?.scrollIntoView({ block: 'nearest' }));
    } catch (cause) { setStatus(cause instanceof Error ? cause.message : 'Comment failed.'); }
    finally { setPosting(false); }
  };
  const reply = (handle: string) => { setDraft(`@${handle} `); input.current?.focus(); };

  const row = (comment: SocialComment, nested = false) => {
    const handle = comment.author?.handle || 'member';
    const active = liked.includes(comment.id);
    return <div className={`${css.comment} ${nested ? css.commentReply : ''}`} data-comment={comment.id} key={comment.id}>
      <Link href={profileHref(handle)} className={css.avatarLink} tabIndex={-1} aria-hidden="true"><Avatar src={comment.author?.avatar} name={comment.author?.name || handle} size={nested ? 26 : 34} /></Link>
      <div className={css.commentText}>
        <p><Link href={profileHref(handle)} className={css.handleLink}>{handle}</Link>{isFounder(handle) ? <FounderBadge /> : null} {comment.body}</p>
        <div className={css.commentMeta}>
          <time dateTime={comment.created ? new Date(comment.created * 1000).toISOString() : undefined} title={fullDate(comment.created)}>{relativeTime(comment.created)}</time>
          {me ? <button type="button" onClick={() => reply(handle)} aria-label={`Reply to ${handle}`}>Reply</button> : null}
          {me && comment.author?.id !== me.id && handle !== me.handle ? <button type="button" onClick={() => setReporting(comment.id)} aria-label={`Report comment from ${handle}`}>Report</button> : null}
        </div>
      </div>
      {me ? <button type="button" className={`${css.commentLike} ${active ? css.liked : ''}`} aria-pressed={active} aria-label={`Like comment from ${handle}`} title="Comment likes are saved on this device" onClick={() => toggle(comment.id)}><SocialIcon name="heart" /></button> : null}
    </div>;
  };

  return <div className={css.commentPanel}>
    <div className={css.commentScroll} ref={list}>
      {earlier ? <button type="button" className={css.textButton} onClick={() => void load(earlier)}>View earlier comments</button> : null}
      {threads.map(thread => <div className={css.thread} key={thread.root.id}>{row(thread.root)}{thread.replies.map(entry => row(entry, true))}</div>)}
      {comments && !comments.length ? <div className={css.commentEmpty}><strong>No comments yet</strong><span>Start the conversation.</span></div> : null}
      {status ? <p className={css.status} role="status">{status}{failed ? <button type="button" className={css.textButton} onClick={() => void load()}>Try again</button> : null}</p> : null}
    </div>
    {me ? <div className={css.commentBar}>
      <div className={css.reactions} role="group" aria-label="Quick reactions">{QUICK_REACTIONS.map(text => <button type="button" key={text} onClick={() => { setDraft(current => current.trim() ? `${current.trimEnd()} ${text}` : text); input.current?.focus(); }}>{text}</button>)}</div>
      <form className={css.addComment} onSubmit={submit}>
        <Avatar src={me.avatar_url} name={me.name} size={32} />
        <input ref={input} value={draft} onChange={event => setDraft(event.target.value)} maxLength={5000} placeholder={placeholder} aria-label="Add a comment" />
        <button type="submit" disabled={!draft.trim() || posting}>Post</button>
      </form>
    </div> : <div className={css.commentBar}><a className={css.signInComment} href={signInHref}>Sign in to comment</a></div>}
    {reporting === null ? null : <ReportDialog what="comment" send={reason => post('/api/report', { type: 'comment', id: reporting, reason })} onClose={() => setReporting(null)} />}
  </div>;
}

/** Bottom sheet on phones, centered modal on wider screens. */
export function CommentSheet({ onClose, ...panel }: PanelProps & { onClose: () => void }) {
  const dialog = useRef<HTMLDivElement>(null);
  const start = useRef<number | null>(null);
  useDialog(dialog, onClose);
  return <div className={css.overlay} onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <div className={css.sheet} role="dialog" aria-modal="true" aria-label="Comments" tabIndex={-1} ref={dialog}>
      <header className={css.sheetHead} onPointerDown={event => { start.current = event.clientY; }} onPointerUp={event => { if (start.current !== null && event.clientY - start.current > 60) onClose(); start.current = null; }}>
        <span className={css.sheetGrip} aria-hidden="true" />
        <h2>Comments</h2>
        <button type="button" className={css.iconButton} onClick={onClose} aria-label="Close comments"><SocialIcon name="close" /></button>
      </header>
      <CommentPanel {...panel} />
    </div>
  </div>;
}
