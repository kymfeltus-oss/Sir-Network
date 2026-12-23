'use client';

import { Archive, ArchiveRestore, ArrowRightLeft, Ellipsis, ExternalLink, Eye, EyeOff, Pencil, Play, Plus, RefreshCw, Search, Star, StarOff, Trash2, X, type LucideIcon } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import CatalogVideoPlayer from '../live/CatalogVideoPlayer';
import { adminCatalogMediaUrl } from '@/lib/live/catalog-media-url';
import VideoPanel from './VideoPanel';
import { adminFetch, dateLabel, errorText, jsonRequest, previewOf, type CatalogVideo, type PreviewSource } from './catalogClient';
import SavedLives from '@/components/owner/SavedLives';
import styles from './LiveHub.module.css';

type Filter = 'all' | 'published' | 'hidden' | 'archived';
type Notice = { kind: 'done' | 'error'; text: string };
type VideoAction = { label: string; icon: LucideIcon; danger?: boolean } & ({ run: () => void } | { href: string });

const FILTERS: Array<[Filter, string]> = [['all', 'All'], ['published', 'Published'], ['hidden', 'Hidden'], ['archived', 'Archived']];
/** The panel sits beside the library from this width (LiveHub.module.css); below it, it opens on request. */
const WIDE = '(min-width: 1000px)';

const stateOf = (video: CatalogVideo): Exclude<Filter, 'all'> => video.archived ? 'archived' : video.active ? 'published' : 'hidden';

function Thumb({ video, children }: { video: CatalogVideo; children?: ReactNode }) {
  return <span className={styles.thumb}>
    <span aria-hidden="true">{video.title.slice(0, 1).toUpperCase()}</span>
    {video.thumbnailUrl ? <img key={video.thumbnailUrl} src={adminCatalogMediaUrl(video.thumbnailUrl)} alt="" loading="lazy" onError={(event) => { event.currentTarget.style.display = 'none'; }} /> : null}
    {children}
  </span>;
}

function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { ref.current?.showModal(); }, []);
  return <dialog className={styles.modal} ref={ref} aria-label={title} onClose={onClose} onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <div><header className={styles.panelHead}><h2>{title}</h2><button type="button" onClick={onClose} aria-label="Close" title="Close"><X aria-hidden="true" /></button></header>{children}</div>
  </dialog>;
}

function PreviewModal({ source, onClose }: { source: PreviewSource; onClose: () => void }) {
  const [status, setStatus] = useState('Checking playback…');
  return <Modal title={source.title} onClose={onClose}>
    <CatalogVideoPlayer url={source.url} sourceType={source.sourceType} title={source.title} onPlaybackReady={() => setStatus(source.sourceType === 'youtube' ? 'YouTube player loaded.' : 'Playback loaded.')} onPlaybackError={() => setStatus('This video could not be played in this browser.')} />
    <p className={styles.muted} role="status">{status}</p>
  </Modal>;
}

function ActionButton({ action, disabled, onDone }: { action: VideoAction; disabled: boolean; onDone?: () => void }) {
  const Icon = action.icon;
  if ('href' in action) return <Link href={action.href} target="_blank" rel="noreferrer" onClick={onDone}><Icon aria-hidden="true" />{action.label}</Link>;
  return <button type="button" className={action.danger ? styles.danger : undefined} disabled={disabled} onClick={() => { onDone?.(); action.run(); }}><Icon aria-hidden="true" />{action.label}</button>;
}

function VideoRow({ video, selected, busy, actions, onSelect }: { video: CatalogVideo; selected: boolean; busy: boolean; actions: VideoAction[]; onSelect: () => void }) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!menuOpen) return;
    const outside = (event: PointerEvent) => { if (!menuRef.current?.contains(event.target as Node)) setMenuOpen(false); };
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') { setMenuOpen(false); menuRef.current?.querySelector('button')?.focus(); } };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => { document.removeEventListener('pointerdown', outside); document.removeEventListener('keydown', escape); };
  }, [menuOpen]);

  const state = stateOf(video);
  return <li className={styles.row} data-selected={selected} data-menu={menuOpen}>
    <Thumb video={video}>{video.durationLabel ? <small>{video.durationLabel}</small> : null}</Thumb>
    <div className={styles.rowText}>
      <button className={styles.rowTitle} type="button" aria-pressed={selected} onClick={onSelect}>{video.title}</button>
      <p>{[video.category, dateLabel(video.publishedAt), video.durationLabel].filter(Boolean).map((part, index) => <span key={index}>{part}</span>)}</p>
    </div>
    <span className={styles.pill} data-state={video.featured ? 'featured' : state}>{video.featured ? <><Star fill="currentColor" aria-hidden="true" />Featured</> : state}</span>
    <div className={styles.menu} ref={menuRef}>
      <button type="button" aria-expanded={menuOpen} aria-label={`Actions for ${video.title}`} title="Actions" onClick={() => setMenuOpen(open => !open)}><Ellipsis aria-hidden="true" /></button>
      {menuOpen ? <div className={styles.menuList}>{actions.map(action => <ActionButton key={action.label} action={action} disabled={busy} onDone={() => setMenuOpen(false)} />)}</div> : null}
    </div>
    {selected ? <div className={styles.rowActions}>{actions.map(action => <ActionButton key={action.label} action={action} disabled={busy} />)}</div> : null}
  </li>;
}

/** The Live Hub video manager: what plays when no broadcast is on, the whole library, and the add/edit panel.
    `adding` opens the form for a new video. */
export default function LiveHubManager({ adding = false }: { adding?: boolean }) {
  const router = useRouter();
  const [items, setItems] = useState<CatalogVideo[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [notice, setNotice] = useState<Notice | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [panel, setPanel] = useState<{ open: boolean; editingId: number | null; key: number }>(() => ({ open: typeof window !== 'undefined' && window.matchMedia(WIDE).matches, editingId: null, key: 0 }));
  const [preview, setPreview] = useState<PreviewSource | null>(null);
  const [choosing, setChoosing] = useState(false);
  const [deleting, setDeleting] = useState<CatalogVideo | null>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const body = await adminFetch<{ items?: CatalogVideo[] }>('/api/admin/live-catalog', 'The video library could not be loaded');
      setItems(Array.isArray(body.items) ? body.items : []);
      setLoadError('');
    } catch (cause) {
      setLoadError(errorText(cause, 'The video library could not be loaded.'));
    } finally { setLoading(false); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    if (notice?.kind !== 'done') return;
    const timer = window.setTimeout(() => setNotice(null), 5000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const videos = useMemo(() => items ?? [], [items]);
  const featured = videos.find(video => video.featured) ?? null;
  // With nothing featured, the Live Room plays the first published video (app/api/live/spotlight).
  const fallback = featured ?? videos.find(video => stateOf(video) === 'published') ?? null;
  const published = videos.filter(video => stateOf(video) === 'published');
  const counts: Record<Filter, number> = { all: videos.length, published: published.length, hidden: videos.filter(video => stateOf(video) === 'hidden').length, archived: videos.filter(video => video.archived).length };
  const categories = useMemo(() => Array.from(new Set(['Culture', ...videos.map(video => video.category)])).sort((left, right) => left.localeCompare(right)), [videos]);
  const needle = query.trim().toLocaleLowerCase();
  const shown = videos.filter(video => (filter === 'all' || stateOf(video) === filter) && (!needle || `${video.title} ${video.category} ${video.description}`.toLocaleLowerCase().includes(needle)));
  const activeId = shown.some(video => video.id === selectedId) ? selectedId : shown[0]?.id ?? null;
  const editing = panel.editingId === null ? null : videos.find(video => video.id === panel.editingId) ?? null;

  const openPanel = (editingId: number | null) => {
    setPanel(current => ({ open: true, editingId, key: current.key + 1 }));
    window.requestAnimationFrame(() => {
      if (!window.matchMedia(WIDE).matches) panelRef.current?.scrollIntoView({ block: 'start', behavior: 'smooth' });
      panelRef.current?.querySelector<HTMLInputElement>('form input:not([type=file])')?.focus({ preventScroll: true });
    });
  };
  const openPanelRef = useRef(openPanel);
  useEffect(() => { openPanelRef.current = openPanel; });
  useEffect(() => {
    if (!adding) return;
    openPanelRef.current(null);
    // Back to the plain address, so choosing Add Video again opens a fresh form again.
    router.replace('/admin', { scroll: false });
  }, [adding, router]);

  const change = async (video: CatalogVideo, changes: Partial<CatalogVideo>, done: string) => {
    setBusyId(video.id); setNotice(null);
    try {
      await adminFetch(`/api/admin/live-catalog/${video.id}`, 'The video could not be updated', jsonRequest('PATCH', changes));
      await load();
      // If this video is open in the panel, saving there would undo this change.
      setPanel(current => current.editingId !== video.id ? current : { ...current, editingId: null, key: current.key + 1 });
      setNotice({ kind: 'done', text: done });
      return true;
    } catch (cause) {
      setNotice({ kind: 'error', text: errorText(cause, 'The video could not be updated.') });
      return false;
    } finally { setBusyId(null); }
  };

  const remove = async (video: CatalogVideo) => {
    setBusyId(video.id); setNotice(null);
    try {
      await adminFetch(`/api/admin/live-catalog/${video.id}`, 'The video could not be deleted', { method: 'DELETE' });
      if (panel.editingId === video.id) setPanel(current => ({ ...current, editingId: null, key: current.key + 1 }));
      await load();
      setNotice({ kind: 'done', text: `“${video.title}” was deleted.` });
    } catch (cause) {
      setNotice({ kind: 'error', text: errorText(cause, 'The video could not be deleted.') });
    } finally { setBusyId(null); setDeleting(null); }
  };

  const feature = (video: CatalogVideo) => change(video, { featured: true, status: 'active' }, `“${video.title}” is now featured.`);

  const actionsFor = (video: CatalogVideo): VideoAction[] => [
    { label: 'Preview', icon: Play, run: () => setPreview(previewOf(video)) },
    { label: 'Edit', icon: Pencil, run: () => { setSelectedId(video.id); openPanel(video.id); } },
    ...(video.archived
      ? [{ label: 'Restore', icon: ArchiveRestore, run: () => void change(video, { archived: false, status: 'active', featured: false }, `“${video.title}” is published again.`) }]
      : [
        video.featured
          ? { label: 'Unfeature', icon: StarOff, run: () => void change(video, { featured: false, status: 'active' }, `“${video.title}” is no longer featured.`) }
          : { label: 'Set featured', icon: Star, run: () => void feature(video) },
        video.active
          ? { label: 'Hide', icon: EyeOff, run: () => void change(video, { status: 'hidden', featured: false }, `“${video.title}” is hidden from the Live Hub.`) }
          : { label: 'Publish', icon: Eye, run: () => void change(video, { status: 'active' }, `“${video.title}” is published.`) },
        { label: 'Archive', icon: Archive, run: () => void change(video, { archived: true, status: 'hidden', featured: false }, `“${video.title}” is archived.`) },
        ...(video.active ? [{ label: 'View Live Hub', icon: ExternalLink, href: `/live/stream?catalog=${video.id}` }] : []),
      ]),
    { label: 'Delete', icon: Trash2, danger: true, run: () => setDeleting(video) },
  ];

  return <div className={styles.manager}>
    <header className={styles.head}>
      <div><h1>Live Hub Video Manager<i>.</i></h1><p>Upload, organize and publish videos to the Live Hub.</p></div>
      <div className={styles.headActions}>
        <strong><b>{items ? counts.all : '…'}</b> {counts.all === 1 ? 'video' : 'videos'}</strong>
        <button className={styles.refresh} type="button" onClick={() => void load()} disabled={loading}><RefreshCw aria-hidden="true" />{loading ? 'Refreshing…' : 'Refresh'}</button>
        <button className={styles.lime} type="button" onClick={() => openPanel(null)}><Plus aria-hidden="true" />Add video</button>
      </div>
    </header>

    {loadError ? <p className={styles.formError} role="alert">{loadError}</p> : null}

    {items ? <section className={styles.featured} aria-labelledby="featured-video">
      {fallback ? <>
        <button className={styles.featuredThumb} type="button" aria-label={`Preview ${fallback.title}`} onClick={() => setPreview(previewOf(fallback))}><Thumb video={fallback} /><span className={styles.play}><Play fill="currentColor" aria-hidden="true" /></span></button>
        <div className={styles.featuredText}><span>{featured ? 'Currently featured' : 'Nothing featured: playing the first published video'}</span><h2 id="featured-video">{fallback.title}</h2><em title="Plays in the Live Room when no broadcast is on">Live fallback</em></div>
      </> : <div className={styles.featuredText}><span>Currently featured</span><h2 id="featured-video">No published videos yet</h2></div>}
      <div className={styles.featuredActions}>
        {fallback ? <button className={styles.outline} type="button" onClick={() => setPreview(previewOf(fallback))}><Play aria-hidden="true" />Preview</button> : null}
        <button className={styles.outline} type="button" onClick={() => setChoosing(true)} disabled={!published.length}><ArrowRightLeft aria-hidden="true" />{featured ? 'Change featured' : 'Choose featured'}</button>
      </div>
    </section> : null}

    <SavedLives onPublished={() => void load()} />

    <div className={styles.columns} data-panel={panel.open}>
      <section className={styles.library} aria-labelledby="library-title">
        <div className={styles.libraryHead}><h2 id="library-title">Video Library</h2><label className={styles.withIcon}><Search aria-hidden="true" /><input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search videos" aria-label="Search videos" /></label></div>
        <div className={styles.filters} role="group" aria-label="Filter videos">{FILTERS.map(([key, label]) => <button key={key} type="button" aria-pressed={filter === key} onClick={() => setFilter(key)}>{label} ({counts[key]})</button>)}</div>
        {!items ? loadError ? null : <p className={styles.empty} role="status">Loading the video library…</p>
          : shown.length ? <ul className={styles.rows}>{shown.map(video => <VideoRow key={video.id} video={video} selected={video.id === activeId} busy={busyId !== null} actions={actionsFor(video)} onSelect={() => setSelectedId(video.id)} />)}</ul>
            : <p className={styles.empty} role="status">{videos.length ? 'No videos match.' : 'No Live Hub videos yet. Add the first one.'}{videos.length ? <button type="button" onClick={() => { setQuery(''); setFilter('all'); }}>Show all videos</button> : null}</p>}
      </section>
      {panel.open ? <div className={styles.panelWrap} ref={panelRef}><VideoPanel key={panel.key} item={editing} categories={categories}
        onPreview={setPreview}
        onClear={() => setPanel(current => ({ ...current, editingId: null, key: current.key + 1 }))}
        onClose={() => setPanel(current => ({ ...current, open: false, editingId: null }))}
        onSaved={(video, added) => {
          setPanel(current => ({ open: window.matchMedia(WIDE).matches, editingId: null, key: current.key + 1 }));
          setSelectedId(video.id); setQuery(''); setFilter('all');
          setNotice({ kind: 'done', text: added ? `“${video.title}” was added.` : `“${video.title}” was saved.` });
          void load();
        }} /></div> : null}
    </div>

    {notice ? <div className={styles.toast} data-kind={notice.kind} role={notice.kind === 'error' ? 'alert' : 'status'}><span>{notice.text}</span><button type="button" onClick={() => setNotice(null)} aria-label="Dismiss"><X aria-hidden="true" /></button></div> : null}
    {preview ? <PreviewModal source={preview} onClose={() => setPreview(null)} /> : null}
    {choosing ? <Modal title="Choose the featured video" onClose={() => setChoosing(false)}>
      <p className={styles.muted}>It plays in the Live Room when no broadcast is on. Only published videos are listed.</p>
      <ul className={styles.choices}>{published.map(video => <li key={video.id}><button type="button" aria-pressed={video.featured} disabled={busyId !== null || video.featured} onClick={async () => { await feature(video); setChoosing(false); }}><Thumb video={video} /><span><strong>{video.title}</strong><small>{video.category}</small></span>{video.featured ? <em>Featured</em> : null}</button></li>)}</ul>
    </Modal> : null}
    {deleting ? <Modal title="Delete this video?" onClose={() => setDeleting(null)}>
      <p>“{deleting.title}” will be removed from the Live Hub for good, with any file uploaded for it. To keep it out of sight instead, archive it.</p>
      <div className={styles.formActions}><button className={styles.deleteButton} type="button" disabled={busyId !== null} onClick={() => void remove(deleting)}><Trash2 aria-hidden="true" />{busyId !== null ? 'Deleting…' : 'Delete video'}</button><button className={styles.outline} type="button" onClick={() => setDeleting(null)}>Cancel</button></div>
    </Modal> : null}
  </div>;
}
