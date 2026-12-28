'use client';

import { type FormEvent, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { SiteHeader, SiteNav } from '../_sir/SiteShell';
import { useSirSession } from '../_sir/session';
import { SafeImage, mediaUrl, postHref, postMedia, type FeedItem } from '../social/SocialShared';
import { api, post as send } from '../social/socialApi';
import { uploadMedia } from '../social/uploadMedia';
import ManagedWelcome from './ManagedWelcome';
import css from './ExecutiveEditor.module.css';

type Greeting = { media: string; title: string; duration: number; peaks: number[] };
type Content = { headline: string; portrait: string | null; signature: string | null; banner: string | null; greeting: Greeting | null; collection: number[] };
type Settings = { version: number; draft: Content; published: Content | null };

const MAX_PICKS = 24;
const BARS = 60;

/** The length of a recording and the height of each bar of its waveform, measured in the browser. */
async function measure(file: File) {
  const context = new AudioContext();
  try {
    const sound = await context.decodeAudioData(await file.arrayBuffer());
    const samples = sound.getChannelData(0);
    const size = Math.max(1, Math.floor(samples.length / BARS));
    const loud = Array.from({ length: BARS }, (_, bar) => { let top = 0; for (let index = bar * size; index < Math.min(samples.length, (bar + 1) * size); index += 8) top = Math.max(top, Math.abs(samples[index])); return top; });
    const loudest = Math.max(...loud) || 1;
    return { duration: Math.round(sound.duration * 10) / 10, peaks: loud.map(value => Math.round(value / loudest * 100)) };
  } catch { throw new Error('That recording could not be read. Use an MP3 or M4A file.'); } finally { void context.close(); }
}

const same = (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right);

/** A picture just chosen, to show before it is saved. */
const readPicture = (file: File) => new Promise<string>((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.onerror = () => reject(new Error('That picture could not be read.')); reader.readAsDataURL(file); });

/** The editor of one's own executive profile. `managed`: of Sir William's, by the person who manages it for him. `manages`:
    this person has that one to go to as well. */
export default function ExecutiveEditor({ handle, designation, platinum, collectionTitle, managed = false, manages = false }: { handle: string; designation: string; platinum: boolean; collectionTitle: string; managed?: boolean; manages?: boolean }) {
  const API = managed ? '/api/social/executive/managed' : '/api/social/executive';
  const page = managed ? '/executive-profile/sir-william' : '/executive-profile';
  const whose = managed ? 'Sir William’s' : 'Your';
  const session = useSirSession();
  const [settings, setSettings] = useState<Settings | null>(null);
  const [content, setContent] = useState<Content | null>(null);
  const [posts, setPosts] = useState<FeedItem[]>([]);
  const [link, setLink] = useState('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  // His files open here only once a draft holds them, so until then the picture comes from this computer.
  const [chosen, setChosen] = useState<Record<string, string>>({});
  const uploading = useRef<AbortController | null>(null);
  const source = (id: string) => managed ? chosen[id] ?? `${API}/media/${id}` : mediaUrl(id);

  useEffect(() => {
    api<Settings>(API).then(async saved => {
      setSettings(saved); setContent(saved.draft);
      const own = (await api<{ items: FeedItem[] }>(`/api/social/accounts/${encodeURIComponent(handle)}/posts`).catch(() => ({ items: [] }))).items || [];
      const picked = await Promise.all(saved.draft.collection.filter(id => !own.some(item => item.id === id)).map(id => api<FeedItem>(`/api/social/posts/${id}`).catch(() => null)));
      setPosts([...picked.filter((item): item is FeedItem => Boolean(item)), ...own]);
    }).catch(cause => setError(cause instanceof Error ? cause.message : 'Your profile could not load.'));
    return () => uploading.current?.abort();
  }, [handle, API]);

  const change = (patch: Partial<Content>) => { setNotice(''); setContent(current => current && { ...current, ...patch }); };
  const run = async (label: string, work: () => Promise<string>) => {
    setBusy(label); setError(''); setNotice('');
    try { setNotice(await work()); } catch (cause) { setError(cause instanceof Error ? cause.message : 'That did not work. Try again.'); } finally { setBusy(''); }
  };
  const upload = (file: File | undefined, done: (id: string) => Partial<Content>, before?: () => Promise<void>) => {
    if (!file) return;
    void run('Uploading…', async () => {
      await before?.();
      uploading.current = new AbortController();
      const id = await uploadMedia(file, loaded => setBusy(`Uploading… ${Math.round(loaded / file.size * 100)}%`), uploading.current.signal, managed ? 'managed-executive' : 'executive');
      if (managed) { const picture = file.type.startsWith('image/') ? await readPicture(file) : ''; setChosen(current => ({ ...current, [id]: picture })); }
      change(done(id));
      return 'Uploaded. Save the draft to keep it.';
    });
  };
  const store = async () => { const saved = await api<Settings>(API, { method: 'PUT', body: JSON.stringify({ version: settings!.version, content }) }); setSettings(saved); setContent(saved.draft); setChosen({}); return saved; };
  const save = (event: FormEvent) => { event.preventDefault(); void run('Saving…', async () => { await store(); return 'Draft saved. Visitors see it once you publish.'; }); };
  const publish = () => void run('Publishing…', async () => {
    const saved = dirty ? await store() : settings!;
    setSettings(await send<Settings>(API, { version: saved.version, published: true }));
    return 'Published.';
  });
  const takeDown = () => {
    if (!window.confirm(managed ? 'Take Sir William’s executive profile down? Visitors will see the standard profile. The draft is kept.' : 'Take your executive profile down? Visitors will see your standard profile. Your draft is kept.')) return;
    void run('Working…', async () => { setSettings(await send<Settings>(API, { version: settings!.version, published: false })); return `${whose} standard profile is showing.`; });
  };
  const toggle = (id: number) => { if (!content) return; const has = content.collection.includes(id); if (!has && content.collection.length >= MAX_PICKS) { setError(`You can choose up to ${MAX_PICKS} posts.`); return; } change({ collection: has ? content.collection.filter(entry => entry !== id) : [...content.collection, id] }); };
  const addLink = () => {
    const id = Number(link.trim().match(/(\d+)\/?$/)?.[1]);
    if (!id) { setError('Paste the link of a post on SIR Social.'); return; }
    void run('Adding…', async () => {
      const item = await api<FeedItem>(`/api/social/posts/${id}`);
      setPosts(current => current.some(entry => entry.id === id) ? current : [item, ...current]);
      if (!content!.collection.includes(id)) toggle(id);
      setLink('');
      return 'Added. Save the draft to keep it.';
    });
  };

  const dirty = Boolean(settings && content && !same(settings.draft, content));
  const live = Boolean(settings?.published);
  const waiting = live && (dirty || !same(settings!.published, settings!.draft));
  const working = Boolean(busy);

  return <div className={css.app}>
    <SiteHeader session={session} returnTo={page} />
    <main className={css.page} id="main" tabIndex={-1}>
      <span className={`${css.eyebrow} ${platinum ? css.platinum : ''}`}>{designation}</span>
      <h1>{whose} executive profile</h1>
      {manages ? <p className={css.muted}>You also manage Sir William’s. <Link href="/executive-profile/sir-william">Edit Sir William’s profile</Link></p> : null}
      {managed ? <p className={css.muted}>You manage this for Sir William. What you publish appears as theirs, and the activity log shows that you did it. <Link href="/executive-profile">Edit my own</Link></p> : null}
      <p className={css.muted}>{!settings ? 'Loading…' : !live ? `Not published. Visitors see ${managed ? 'the' : 'your'} standard profile.` : waiting ? 'Published. You have changes visitors can’t see yet.' : 'Published and up to date.'} <Link href={`/social/${encodeURIComponent(handle)}`}>{managed ? 'View the profile' : 'View my profile'}</Link></p>
      {error ? <p className={css.error} role="alert">{error}</p> : null}
      {settings && content ? <form onSubmit={save}>
        <section>
          <h2>Headline</h2>
          <label>{managed ? 'One line under the name' : 'One line under your name'}<input value={content.headline} maxLength={120} onChange={event => change({ headline: event.target.value })} /></label>
        </section>
        <section>
          <h2>Portrait</h2>
          <p className={css.muted}>A photo without text on it, with {managed ? 'Sir William' : 'you'} on the right side. PNG, JPG or WebP.</p>
          {content.portrait ? <SafeImage className={css.portrait} src={source(content.portrait)} alt={`${whose} portrait`} /> : null}
          <div className={css.row}><label className={css.file}>{content.portrait ? 'Replace portrait' : 'Choose portrait'}<input type="file" accept="image/png,image/jpeg,image/webp" disabled={working} onChange={event => { upload(event.target.files?.[0], portrait => ({ portrait })); event.target.value = ''; }} /></label>{content.portrait ? <button type="button" onClick={() => change({ portrait: null })}>Remove</button> : null}</div>
        </section>
        <section>
          <h2>Signature</h2>
          <p className={css.muted}>{whose} signature on a clear background. PNG or WebP.</p>
          {content.signature ? <SafeImage className={css.signature} src={source(content.signature)} alt={`${whose} signature`} /> : null}
          <div className={css.row}><label className={css.file}>{content.signature ? 'Replace signature' : 'Choose signature'}<input type="file" accept="image/png,image/webp" disabled={working} onChange={event => { upload(event.target.files?.[0], signature => ({ signature })); event.target.value = ''; }} /></label>{content.signature ? <button type="button" onClick={() => change({ signature: null })}>Remove</button> : null}</div>
        </section>
        <section>
          <h2>Banner</h2>
          <p className={css.muted}>A wide picture without text on it, dark on the left side where the words go. PNG, JPG or WebP.</p>
          {content.banner ? <SafeImage className={css.portrait} src={source(content.banner)} alt={`${whose} banner`} /> : null}
          <div className={css.row}><label className={css.file}>{content.banner ? 'Replace banner' : 'Choose banner'}<input type="file" accept="image/png,image/jpeg,image/webp" disabled={working} onChange={event => { upload(event.target.files?.[0], banner => ({ banner })); event.target.value = ''; }} /></label>{content.banner ? <button type="button" onClick={() => change({ banner: null })}>Remove</button> : null}</div>
        </section>
        <section>
          <h2>Greeting</h2>
          <p className={css.muted}>A recording of up to two minutes. MP3 or M4A.</p>
          {content.greeting ? <><label>Title<input value={content.greeting.title} maxLength={80} onChange={event => change({ greeting: { ...content.greeting!, title: event.target.value } })} /></label>{source(content.greeting.media) ? <audio controls preload="none" src={source(content.greeting.media)} /> : <p className={css.muted}>Save the draft to listen to it here.</p>}</> : null}
          <div className={css.row}><label className={css.file}>{content.greeting ? 'Replace recording' : 'Choose recording'}<input type="file" accept="audio/mpeg,audio/mp4,.mp3,.m4a" disabled={working} onChange={event => {
            const file = event.target.files?.[0]; let sound = { duration: 0, peaks: [] as number[] };
            // Some systems call an M4A file audio/x-m4a, which is the same thing.
            const named = file && file.type === 'audio/x-m4a' ? new File([file], file.name, { type: 'audio/mp4' }) : file;
            upload(named, media => ({ greeting: { media, title: content.greeting?.title || (managed ? 'A word from Sir William' : 'A word from me'), ...sound } }), async () => { sound = await measure(named!); if (sound.duration > 120) throw new Error('The greeting can be up to 2 minutes long.'); });
            event.target.value = '';
          }} /></label>{content.greeting ? <button type="button" onClick={() => change({ greeting: null })}>Remove</button> : null}</div>
        </section>
        <section>
          <h2>{collectionTitle}</h2>
          <p className={css.muted}>{content.collection.length} of {MAX_PICKS} chosen. Only published posts everyone can see can be added.</p>
          <div className={css.row}><input aria-label="Link of a post" placeholder="Paste a post link" value={link} onChange={event => setLink(event.target.value)} onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); addLink(); } }} /><button type="button" onClick={addLink} disabled={working || !link.trim()}>Add</button></div>
          <div className={css.posts}>{posts.map(item => {
            const { format, ids } = postMedia(item); const text = String(item.title || item.body || 'Post'); const picked = content.collection.includes(item.id);
            return <button type="button" key={item.id} aria-pressed={picked} aria-label={`${text.slice(0, 80)}${item.owner_handle ? `, @${item.owner_handle}` : ''}`} title={postHref(item.id)} onClick={() => toggle(item.id)}>
              {ids[0] && (format === 'video' || format === 'reel') ? <video src={mediaUrl(ids[0])} muted playsInline preload="metadata" tabIndex={-1} /> : ids[0] && format !== 'audio' ? <SafeImage src={mediaUrl(ids[0])} alt="" loading="lazy" /> : <span>{text}</span>}
              {picked ? <b aria-hidden="true">{content.collection.indexOf(item.id) + 1}</b> : null}
            </button>;
          })}</div>
        </section>
        <div className={css.bar}>
          <span role="status">{busy || notice || (dirty ? 'Unsaved changes' : '')}</span>
          <button type="submit" disabled={working || !dirty}>Save draft</button>
          <button type="button" className={css.primary} disabled={working || (live && !waiting)} onClick={publish}>Publish</button>
        </div>
        {live ? <button type="button" className={css.takeDown} disabled={working} onClick={takeDown}>{managed ? 'Take this executive profile down' : 'Take my executive profile down'}</button> : null}
      </form> : null}
      {managed ? <ManagedWelcome published={live} /> : null}
    </main>
    <SiteNav active="social" session={session} returnTo={page} />
  </div>;
}
