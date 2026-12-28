'use client';

import { type FormEvent, useEffect, useState } from 'react';
import Link from 'next/link';
import { postHref } from '../social/SocialShared';
import { api } from '../social/socialApi';
import css from './ExecutiveEditor.module.css';

type Welcome = { id: number; title: string; body: string; pinned: boolean };
const API = '/api/social/executive/managed/welcome';

/** Sir William's welcome post, written, changed, pinned and unpinned by the person who manages his profile. */
export default function ManagedWelcome({ published }: { published: boolean }) {
  const [post, setPost] = useState<Welcome | null>(null);
  const [ready, setReady] = useState(false);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const show = (saved: Welcome | null) => { setPost(saved); if (saved) { setTitle(saved.title); setBody(saved.body); } };

  useEffect(() => {
    api<{ post: Welcome | null }>(API).then(answer => { show(answer.post); setReady(true); }).catch(cause => setError(cause instanceof Error ? cause.message : 'The welcome post could not load.'));
  }, []);

  const store = async (pinned: boolean, done: string) => {
    setBusy(true); setError(''); setNotice('');
    try { show((await api<{ post: Welcome | null }>(API, { method: 'PUT', body: JSON.stringify({ title, body, pinned }) })).post); setNotice(done); } catch (cause) { setError(cause instanceof Error ? cause.message : 'The welcome post could not be saved.'); } finally { setBusy(false); }
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!post && !window.confirm('Post this publicly as Sir William and pin it?')) return;
    void store(post ? post.pinned : true, post ? 'Saved.' : 'Posted and pinned.');
  };
  const remove = async () => {
    if (!window.confirm("Delete Sir William's welcome post? It disappears for everyone, with its likes and comments. This can't be undone.")) return;
    setBusy(true); setError(''); setNotice('');
    try { await api(API, { method: 'DELETE' }); setPost(null); setNotice('Deleted.'); } catch (cause) { setError(cause instanceof Error ? cause.message : 'The welcome post could not be deleted.'); } finally { setBusy(false); }
  };
  const changed = !post || post.title !== title.trim() || post.body !== body.trim();

  return <form className={css.welcome} onSubmit={submit}>
    <section>
      <h2>Welcome post</h2>
      <p className={css.muted}>{post ? `${post.pinned ? 'Pinned to the top of Sir William’s profile, and first in the feed of new members for a day.' : 'Not pinned. It shows as an ordinary post.'} ` : 'A post from Sir William, pinned to the top of the profile and first in the feed of members who join after it is posted.'}{post ? <Link href={postHref(post.id)}>View the post</Link> : null}</p>
      {!published ? <p className={css.muted}>Publish the profile first: this post shows its portrait and signature.</p> : null}
      {error ? <p className={css.error} role="alert">{error}</p> : null}
      {ready ? <>
        <label>Headline<input value={title} maxLength={160} required onChange={event => { setNotice(''); setTitle(event.target.value); }} /></label>
        <label>Message<textarea value={body} maxLength={20000} required rows={9} onChange={event => { setNotice(''); setBody(event.target.value); }} /></label>
        <div className={css.row}>
          <button type="submit" disabled={busy || !changed || !title.trim() || !body.trim() || (!post && !published)}>{busy ? 'Saving…' : post ? 'Save changes' : 'Post and pin'}</button>
          {post ? <button type="button" disabled={busy || changed} onClick={() => void store(!post.pinned, post.pinned ? 'Unpinned.' : 'Pinned.')}>{post.pinned ? 'Unpin' : 'Pin'}</button> : null}
          {post ? <button type="button" disabled={busy} onClick={() => void remove()}>Delete</button> : null}
          <span role="status">{notice}</span>
        </div>
      </> : null}
    </section>
  </form>;
}
