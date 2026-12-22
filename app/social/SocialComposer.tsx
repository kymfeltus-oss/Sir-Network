'use client';

import { type ChangeEvent, type FormEvent, useEffect, useRef, useState } from 'react';
import { api, post } from './socialApi';
import { useDialog, type FeedItem } from './SocialShared';
import { SocialIcon } from './SocialIcons';
import css from './Feed.module.css';

export type ComposerMode = 'post' | 'story' | 'reel' | 'poll';
export type ComposerResult = { kind: 'published' | 'story' | 'scheduled' | 'draft'; item?: FeedItem | null };

const MODES: Array<[ComposerMode, string]> = [['post', 'Post'], ['reel', 'Reel'], ['story', 'Story'], ['poll', 'Poll']];
const MAX_BYTES = 25 * 1024 * 1024;
type Picked = { file: File; preview: string; video: boolean };

/** Photos preview as data URLs because the site's content policy allows data: images but not blob: ones. */
function previewOf(file: File) {
  if (file.type.startsWith('video/')) return Promise.resolve(URL.createObjectURL(file));
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error(`${file.name} could not be read.`));
    reader.readAsDataURL(file);
  });
}

export default function SocialComposer({ initialMode, onClose, onDone }: { initialMode: ComposerMode; onClose: () => void; onDone: (result: ComposerResult) => void }) {
  const [mode, setMode] = useState<ComposerMode>(initialMode);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [options, setOptions] = useState(['', '']);
  const [members, setMembers] = useState(false);
  const [due, setDue] = useState('');
  const [picked, setPicked] = useState<Picked[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const dialog = useRef<HTMLDivElement>(null);
  const pickedRef = useRef(picked);
  pickedRef.current = picked;
  const dirty = Boolean(title || body || picked.length || options.some(Boolean));
  const close = () => { if (busy || (dirty && !window.confirm('Discard this post?'))) return; onClose(); };
  useDialog(dialog, close);

  const release = (items: Picked[]) => items.forEach(item => { if (item.video) URL.revokeObjectURL(item.preview); });
  useEffect(() => () => release(pickedRef.current), []);

  const pick = async (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files || []);
    event.target.value = '';
    if (!files.length) return;
    setError('');
    const video = files.find(file => file.type.startsWith('video/'));
    // A video, Reel or Story is one file; a photo post takes up to ten.
    const chosen = video ? [video] : mode === 'story' ? files.slice(0, 1) : files.slice(0, 10);
    const large = chosen.find(file => file.size > MAX_BYTES);
    if (large) { setError(`${large.name} is over the 25 MB limit.`); return; }
    if (mode === 'reel' && !video) { setError('A Reel needs a video.'); return; }
    try {
      const next = await Promise.all(chosen.map(async file => ({ file, preview: await previewOf(file), video: file.type.startsWith('video/') })));
      release(picked);
      setPicked(next);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'That file could not be read.'); }
  };
  const switchMode = (next: ComposerMode) => {
    setMode(next); setError('');
    if (next === 'poll' || (next === 'reel' && !picked[0]?.video) || (next === 'story' && picked.length > 1)) { release(picked); setPicked([]); }
  };

  const format = mode === 'post' ? (picked[0]?.video ? 'video' : picked.length ? 'photo' : 'text') : mode;
  const answers = options.map(option => option.trim()).filter(Boolean);
  const ready = mode === 'poll' ? Boolean(title.trim()) && answers.length >= 2 : mode === 'post' ? Boolean(picked.length || title.trim() || body.trim()) : picked.length > 0;

  const save = async (draft: boolean) => {
    if (busy) return;
    setBusy(true); setError('');
    try {
      const media: string[] = [];
      for (const { file } of picked) {
        const form = new FormData();
        form.set('file', file);
        media.push((await api<{ id: string }>('/api/social/media', { method: 'POST', body: form })).id);
      }
      const payload = { title, body, format, visibility: members && mode !== 'story' ? 'members' : 'public', options: mode === 'poll' ? answers : [], media };
      if (draft) { await post('/api/social/drafts', payload); onDone({ kind: 'draft' }); }
      else if (due) { await post('/api/social/schedule', { ...payload, due: Math.floor(new Date(due).getTime() / 1000) }); onDone({ kind: 'scheduled' }); }
      else if (mode === 'story') { await post('/api/social/stories', payload); onDone({ kind: 'story' }); }
      else onDone({ kind: 'published', item: (await post<{ item?: FeedItem }>('/api/social/posts', payload)).item });
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'This could not be published.'); setBusy(false); }
  };

  return <div className={css.overlay} onMouseDown={event => { if (event.target === event.currentTarget) close(); }}>
    <div className={`${css.sheet} ${css.composer}`} role="dialog" aria-modal="true" aria-label="Create" tabIndex={-1} ref={dialog}>
      <header className={css.sheetHead}>
        <button type="button" className={css.iconButton} onClick={close} aria-label="Close"><SocialIcon name="close" /></button>
        <h2>New {mode}</h2>
        <button type="submit" form="social-composer" className={css.shareButton} disabled={!ready || busy}>{busy ? 'Working…' : due ? 'Schedule' : 'Share'}</button>
      </header>
      <form id="social-composer" className={css.composerBody} onSubmit={(event: FormEvent) => { event.preventDefault(); if (ready) void save(false); }}>
        <div className={css.composerModes} role="group" aria-label="What to create">{MODES.map(([key, label]) => <button type="button" key={key} aria-pressed={mode === key} disabled={busy} onClick={() => switchMode(key)}>{label}</button>)}</div>
        {mode !== 'poll' ? <label className={`${css.dropzone} ${picked.length ? css.dropzoneFilled : ''}`}>
          <input type="file" className={css.srOnly} multiple={mode === 'post'} accept={mode === 'reel' ? 'video/mp4,video/webm,video/quicktime' : 'image/png,image/jpeg,image/gif,image/webp,video/mp4,video/webm,video/quicktime'} onChange={event => void pick(event)} disabled={busy} />
          {picked.length ? <span className={css.previews}>{picked.map((item, index) => item.video ? <video key={index} src={item.preview} muted playsInline autoPlay loop /> : <img key={index} src={item.preview} alt={item.file.name} />)}</span> : <><SocialIcon name={mode === 'reel' ? 'reels' : 'image'} /><strong>{mode === 'reel' ? 'Choose a video' : 'Choose photos or a video'}</strong><small>{mode === 'post' ? 'Up to 10 photos or one video. Optional.' : 'Vertical 9:16 looks best.'} 25 MB each.</small></>}
          {picked.length ? <span className={css.dropzoneChange}>Change</span> : null}
        </label> : null}
        <label className={css.field}>{mode === 'poll' ? 'Question' : 'Title (optional)'}<input value={title} onChange={event => setTitle(event.target.value)} maxLength={160} /></label>
        {mode === 'poll' ? <fieldset className={css.pollFields}><legend>Answers</legend>
          {options.map((option, index) => <input key={index} value={option} maxLength={120} aria-label={`Answer ${index + 1}`} placeholder={`Answer ${index + 1}`} onChange={event => setOptions(current => current.map((entry, at) => at === index ? event.target.value : entry))} />)}
          {options.length < 4 ? <button type="button" className={css.textButton} onClick={() => setOptions(current => [...current, ''])}>Add an answer</button> : null}
        </fieldset> : null}
        <label className={css.field}>Caption<textarea value={body} onChange={event => setBody(event.target.value)} maxLength={20000} placeholder="Write a caption…" /></label>
        {mode !== 'story' ? <details className={css.advanced}><summary>Audience and schedule</summary>
          <label className={css.profileCheck}><input type="checkbox" checked={members} onChange={event => setMembers(event.target.checked)} /> Members only</label>
          <label className={css.field}>Publish later<input type="datetime-local" value={due} onChange={event => setDue(event.target.value)} /></label>
        </details> : null}
        {error ? <p className={css.formError} role="alert">{error}</p> : null}
        {mode !== 'story' ? <button type="button" className={css.profileButton} disabled={busy || !ready} onClick={() => void save(true)}>Save draft</button> : null}
      </form>
    </div>
  </div>;
}
