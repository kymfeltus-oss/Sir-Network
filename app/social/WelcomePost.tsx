'use client';

import { type FormEvent, type HTMLAttributes, type ReactNode, useRef, useState } from 'react';
import { cinematicFonts } from './CinematicHeader';
import { Crown, Verified } from './ExecutiveProfile';
import { SocialIcon } from './SocialIcons';
import { useDialog, type FeedItem } from './SocialShared';
import { post as send } from './socialApi';
import feed from './Feed.module.css';
import forms from './SocialWorkspace.module.css';
import css from './WelcomePost.module.css';

/* Sir William's welcome post in the look of his executive profile. The words are the post's own title and body, so they
   stay editable; the portrait, signature and designation come from the server with the post (lib/welcome-post.ts). */

/** The network's name is set with its pink square, so every full stop in the headline is one. */
function Headline({ title }: { title: string }) {
  return <>{title.split('.').map((part, index, parts) => <span key={index}>{part}{index < parts.length - 1 ? <i /> : null}</span>)}</>;
}

export default function WelcomePost({ item, taps, children }: { item: FeedItem; taps: HTMLAttributes<HTMLDivElement>; children?: ReactNode }) {
  const { welcome } = item;
  if (!welcome) return null;
  const name = item.owner_name || 'Sir William';
  const title = String(item.title || '');
  const [lead, ...rest] = String(item.body || '').split(/\n\s*\n/).map(part => part.trim()).filter(Boolean);
  return <div className={`${css.frame} ${cinematicFonts}`} {...taps}>
    <div className={css.card}>
      <div className={css.stage}>
        <div className={css.portrait} aria-hidden="true">{welcome.portrait ? <img src={welcome.portrait} alt="" draggable={false} /> : null}</div>
        <p className={css.designation}><Crown />{welcome.designation}</p>
        {title ? <h2 className={`${css.headline} ${title.length > 40 ? css.long : ''}`} aria-label={title}><span aria-hidden="true"><Headline title={title} /></span></h2> : null}
        {lead ? <p className={css.lead}>{lead}</p> : null}
      </div>
      <div className={css.message}>
        {rest.map((paragraph, index) => <p key={index}>{paragraph}</p>)}
        <div className={css.sign}>
          {welcome.signature ? <img src={welcome.signature} alt={`${name}’s signature`} draggable={false} /> : null}
          <strong>{name}<Verified platinum={false} label="Verified network owner" /></strong>
          <span>{welcome.designation}</span>
        </div>
      </div>
    </div>
    {children}
  </div>;
}

/** The welcome post in a grid of posts. */
export function WelcomeTile({ item }: { item: FeedItem }) {
  return <span className={`${css.tile} ${cinematicFonts}`}>
    {item.welcome?.portrait ? <img src={item.welcome.portrait} alt="" loading="lazy" /> : null}
    <span className={css.tileTitle}><Headline title={String(item.title || item.body || '')} /></span>
    {item.welcome?.pinned ? <span className={css.pin} role="img" aria-label="Pinned"><SocialIcon name="pin" /></span> : null}
  </span>;
}

export function WelcomeEditor({ item, onClose, onSaved }: { item: FeedItem; onClose: () => void; onSaved: (change: { title: string; body: string }) => void }) {
  const dialog = useRef<HTMLDivElement>(null);
  const [title, setTitle] = useState(String(item.title || ''));
  const [body, setBody] = useState(String(item.body || ''));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const close = () => { if (!busy && ((title === String(item.title || '') && body === String(item.body || '')) || window.confirm('Discard your changes?'))) onClose(); };
  useDialog(dialog, close);
  const save = async (event: FormEvent) => {
    event.preventDefault();
    const change = { title: title.trim(), body: body.trim() };
    setBusy(true); setError('');
    try { await send(`/api/social/posts/${item.id}`, { ...change, format: 'text' }, 'PUT'); onSaved(change); } catch (cause) { setError(cause instanceof Error ? cause.message : 'The post could not be saved.'); setBusy(false); }
  };
  return <div className={feed.overlay} onMouseDown={event => { if (event.target === event.currentTarget) close(); }}>
    <div className={feed.sheet} role="dialog" aria-modal="true" aria-label="Edit welcome post" tabIndex={-1} ref={dialog}>
      <header className={feed.sheetHead}><h2>Edit welcome post</h2><button type="button" className={feed.iconButton} onClick={close} aria-label="Close"><SocialIcon name="close" /></button></header>
      <form className={`${forms.form} ${css.editor}`} onSubmit={save}>
        <label className={forms.field}>Headline<input value={title} onChange={event => setTitle(event.target.value)} maxLength={160} required /></label>
        <label className={forms.field}>Message<textarea value={body} onChange={event => setBody(event.target.value)} maxLength={20000} required /></label>
        <p>Your signature, name and title are added under the message.</p>
        {error ? <p role="alert" className={css.error}>{error}</p> : null}
        <button type="submit" className={`${forms.button} ${forms.buttonLime}`} disabled={busy || !title.trim() || !body.trim()}>{busy ? 'Saving…' : 'Save'}</button>
      </form>
    </div>
  </div>;
}
