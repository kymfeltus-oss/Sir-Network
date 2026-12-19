'use client';

import { Archive, Edit3, ExternalLink, Eye, EyeOff, Play, Plus, RotateCw, Save, Star, Trash2, X } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import CatalogVideoPlayer from '../live/CatalogVideoPlayer';
import { adminCatalogMediaUrl } from '@/lib/live/catalog-media-url';
import { INVALID_YOUTUBE_URL_MESSAGE, looksLikeYoutubeLink, parseYoutubeThumbnailUrl, resolveYoutubeThumbnail, youtubeVideoId } from '@/lib/live/youtube';
import styles from './Admin.module.css';

type CatalogVideo = {
  id: number;
  title: string;
  category: string;
  description: string;
  durationLabel: string;
  sourceType: 'mux' | 'youtube' | 'mp4' | 'hls';
  playbackUrl: string;
  muxPlaybackId: string;
  thumbnailUrl: string;
  status: 'active' | 'hidden';
  active: boolean;
  featured: boolean;
  archived: boolean;
  sortOrder: number;
  publishedAt: number;
  createdAt: number;
  updatedAt: number;
};

type CatalogForm = {
  title: string;
  category: string;
  description: string;
  sourceValue: string;
  sourceType: '' | 'mux' | 'youtube' | 'mp4' | 'hls';
  durationLabel: string;
  thumbnailUrl: string;
  publishedAt: string;
  active: boolean;
  featured: boolean;
  sortOrder: string;
};

type UploadKind = 'video' | 'thumbnail';
type PreviewSource = { url: string; sourceType: CatalogVideo['sourceType']; title: string };
type PreviewStatus = 'loading' | 'playing' | 'error';

const blankForm: CatalogForm = {
  title: '', category: 'Culture', description: '', sourceValue: '', sourceType: '', durationLabel: '', thumbnailUrl: '', publishedAt: '', active: true, featured: false, sortOrder: '0',
};

function dateInputValue(seconds: number) {
  if (!seconds) return '';
  const date = new Date(seconds * 1000);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function sourceFor(video: CatalogVideo) {
  return `${video.sourceType.toUpperCase()} · ${video.muxPlaybackId || video.playbackUrl || 'Source unavailable'}`;
}

/** The YouTube video a form source points at: a link (or embed code) with "Auto detect", or also a bare ID with "YouTube". */
function formYoutubeId(sourceValue: string, sourceType: CatalogForm['sourceType']) {
  if (sourceType !== '' && sourceType !== 'youtube') return null;
  return youtubeVideoId(sourceValue, { allowBareId: sourceType === 'youtube' });
}

/** True when the source is meant to be YouTube but no video ID can be read from it. */
function invalidYoutubeSource(sourceValue: string, sourceType: CatalogForm['sourceType']) {
  if (!sourceValue.trim() || formYoutubeId(sourceValue, sourceType)) return false;
  return sourceType === 'youtube' || (sourceType === '' && looksLikeYoutubeLink(sourceValue));
}

/** Whether YouTube has this thumbnail size: a missing size fails to load or comes back as a 120×90 placeholder. */
function browserImageExists(url: string) {
  return new Promise<boolean>((resolve) => {
    const image = new Image();
    const timer = window.setTimeout(() => resolve(false), 4000);
    image.onload = () => { window.clearTimeout(timer); resolve(image.naturalWidth > 120); };
    image.onerror = () => { window.clearTimeout(timer); resolve(false); };
    image.src = url;
  });
}

const thumbnailQualityLabels: Record<string, string> = { maxresdefault: 'max resolution', sddefault: 'standard definition', hqdefault: 'high quality' };

async function responseMessage(response: Response, fallback: string) {
  const body = await response.json().catch(() => ({})) as { detail?: string; error?: string };
  return body.detail || body.error || `${fallback} (${response.status}).`;
}

export default function LiveHubCatalog({ refreshToken = 0 }: { refreshToken?: number }) {
  const [items, setItems] = useState<CatalogVideo[]>([]);
  const [form, setForm] = useState<CatalogForm>(blankForm);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState<UploadKind | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [fileInputKey, setFileInputKey] = useState(0);
  const [previewSource, setPreviewSource] = useState<PreviewSource | null>(null);
  const [previewStatus, setPreviewStatus] = useState<PreviewStatus>('loading');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  // Thumbnail: generated from the YouTube link unless the admin typed or uploaded their own (manual override).
  const [thumbnailManual, setThumbnailManual] = useState(false);
  const [thumbnailResolving, setThumbnailResolving] = useState(false);
  const [brokenThumbnail, setBrokenThumbnail] = useState('');

  const youtubeId = formYoutubeId(form.sourceValue, form.sourceType);
  const youtubeSourceInvalid = invalidYoutubeSource(form.sourceValue, form.sourceType);
  const generatedThumbnail = parseYoutubeThumbnailUrl(form.thumbnailUrl);

  // A YouTube link fills the thumbnail with the best size that exists (maxres, then sd, then hq), as soon as it is pasted.
  useEffect(() => {
    if (thumbnailManual) return;
    const generatedFor = parseYoutubeThumbnailUrl(form.thumbnailUrl)?.id;
    if (!youtubeId) {
      // The source stopped being a YouTube video: drop the thumbnail generated for it.
      if (generatedFor) setForm((current) => ({ ...current, thumbnailUrl: '' }));
      return;
    }
    if (generatedFor === youtubeId) return;
    let cancelled = false;
    setThumbnailResolving(true);
    void resolveYoutubeThumbnail(youtubeId, browserImageExists).then((url) => {
      if (!cancelled) setForm((current) => ({ ...current, thumbnailUrl: url }));
    }).finally(() => { if (!cancelled) setThumbnailResolving(false); });
    return () => { cancelled = true; setThumbnailResolving(false); };
  }, [youtubeId, thumbnailManual, form.thumbnailUrl]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const response = await fetch('/api/admin/live-catalog', { credentials: 'include', cache: 'no-store' });
      if (!response.ok) throw new Error(await responseMessage(response, 'Live Hub catalog could not be loaded'));
      const body = await response.json() as { items?: CatalogVideo[] };
      setItems(Array.isArray(body.items) ? body.items : []);
      setError('');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Live Hub catalog could not be loaded.');
    } finally { setLoading(false); }
  }, []);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => { if (refreshToken > 0) void load(); }, [load, refreshToken]);

  const setField = <K extends keyof CatalogForm>(field: K, value: CatalogForm[K]) => setForm((current) => ({ ...current, [field]: value }));

  const reset = () => {
    setForm(blankForm);
    setEditingId(null);
    setThumbnailManual(false);
    setPreviewSource(null);
    setPreviewStatus('loading');
    setFileInputKey((value) => value + 1);
    setMessage('');
    setError('');
  };

  const uploadFile = async (file: File, kind: UploadKind) => {
    setUploading(kind); setMessage(''); setError('');
    const body = new FormData(); body.set('file', file); body.set('kind', kind);
    try {
      const response = await fetch('/api/admin/live-catalog/upload', { method: 'POST', credentials: 'include', body });
      if (!response.ok) throw new Error(await responseMessage(response, 'File upload failed'));
      const uploaded = await response.json() as { url?: string };
      if (!uploaded.url) throw new Error('Upload response was incomplete.');
      if (kind === 'video') {
        setField('sourceValue', uploaded.url);
        setField('sourceType', 'mp4');
        setPreviewSource({ url: adminCatalogMediaUrl(uploaded.url), sourceType: 'mp4', title: file.name });
        setPreviewStatus('loading');
        setMessage('Video uploaded. Preview it below or save the catalog entry.');
      } else {
        setThumbnailManual(true);
        setField('thumbnailUrl', uploaded.url);
        setMessage('Thumbnail uploaded.');
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'File upload failed.');
    } finally { setUploading(null); }
  };

  const onFile = (kind: UploadKind) => (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (file) void uploadFile(file, kind);
  };

  const preview = async (sourceValue = form.sourceValue, sourceType = form.sourceType, title = form.title || 'Live Hub catalog video') => {
    if (!sourceValue.trim()) { setError('Add a source URL, playback ID, or video upload before previewing.'); return; }
    if (invalidYoutubeSource(sourceValue, sourceType)) { setMessage(''); setError(INVALID_YOUTUBE_URL_MESSAGE); return; }
    setPreviewing(true); setMessage(''); setError('');
    try {
      const response = await fetch('/api/admin/live-catalog/preview', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ source: sourceValue, sourceType: sourceType || undefined }) });
      if (!response.ok) throw new Error(await responseMessage(response, 'Source could not be validated'));
      const body = await response.json() as { previewUrl?: string; sourceType?: CatalogVideo['sourceType'] };
      if (!body.previewUrl || !body.sourceType) throw new Error('Preview response was incomplete.');
      setPreviewSource({ url: body.previewUrl, sourceType: body.sourceType, title });
      setPreviewStatus('loading');
      setMessage('Source normalized successfully. Playback preview is shown below.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Source could not be validated.');
    } finally { setPreviewing(false); }
  };

  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (youtubeSourceInvalid) { setMessage(''); setError(INVALID_YOUTUBE_URL_MESSAGE); return; }
    setSaving(true); setMessage(''); setError('');
    try {
      const payload = {
        title: form.title,
        category: form.category,
        description: form.description,
        source: form.sourceValue,
        sourceType: form.sourceType || undefined,
        durationLabel: form.durationLabel,
        thumbnailUrl: form.thumbnailUrl,
        publishedAt: form.publishedAt || undefined,
        status: form.active ? 'active' : 'hidden',
        featured: form.featured,
        sortOrder: Number(form.sortOrder || 0),
      };
      const response = await fetch(editingId ? `/api/admin/live-catalog/${editingId}` : '/api/admin/live-catalog', {
        method: editingId ? 'PATCH' : 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
      });
      if (!response.ok) throw new Error(await responseMessage(response, 'Catalog video could not be saved'));
      const body = await response.json() as { item?: CatalogVideo };
      if (!body.item) throw new Error('Catalog video response was incomplete.');
      const successMessage = editingId ? 'Catalog video updated.' : 'Catalog video added.';
      setItems((current) => editingId ? current.map((item) => item.id === body.item!.id ? body.item! : body.item!.featured ? { ...item, featured: false } : item) : [body.item!, ...current.map((item) => body.item!.featured ? { ...item, featured: false } : item)]);
      reset();
      setMessage(successMessage);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Catalog video could not be saved.');
    } finally { setSaving(false); }
  };

  const edit = (item: CatalogVideo) => {
    setEditingId(item.id);
    // A saved thumbnail counts as generated (and follows the link) only if it is this video's own YouTube thumbnail.
    const itemYoutubeId = item.sourceType === 'youtube' ? youtubeVideoId(item.playbackUrl) : null;
    setThumbnailManual(Boolean(item.thumbnailUrl) && parseYoutubeThumbnailUrl(item.thumbnailUrl)?.id !== itemYoutubeId);
    setForm({ title: item.title, category: item.category, description: item.description, sourceValue: item.muxPlaybackId || item.playbackUrl, sourceType: item.sourceType, durationLabel: item.durationLabel, thumbnailUrl: item.thumbnailUrl, publishedAt: dateInputValue(item.publishedAt), active: item.active, featured: item.featured, sortOrder: String(item.sortOrder) });
    setPreviewSource(null); setPreviewStatus('loading'); setMessage('Editing catalog video.'); setError('');
  };

  const patchItem = async (item: CatalogVideo, changes: Partial<CatalogVideo>) => {
    setBusyId(item.id); setMessage(''); setError('');
    try {
      const response = await fetch(`/api/admin/live-catalog/${item.id}`, { method: 'PATCH', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(changes) });
      if (!response.ok) throw new Error(await responseMessage(response, 'Catalog video could not be updated'));
      const body = await response.json() as { item?: CatalogVideo };
      if (!body.item) throw new Error('Catalog video response was incomplete.');
      setItems((current) => current.map((row) => row.id === body.item!.id ? body.item! : body.item!.featured ? { ...row, featured: false } : row));
      setMessage('Catalog video updated.');
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Catalog video could not be updated.'); }
    finally { setBusyId(null); }
  };

  const remove = async (item: CatalogVideo) => {
    if (!window.confirm(`Remove “${item.title}” from the Live Hub catalog?`)) return;
    setBusyId(item.id); setMessage(''); setError('');
    try {
      const response = await fetch(`/api/admin/live-catalog/${item.id}`, { method: 'DELETE', credentials: 'include' });
      if (!response.ok) throw new Error(await responseMessage(response, 'Catalog video could not be removed'));
      setItems((current) => current.filter((row) => row.id !== item.id));
      if (editingId === item.id) reset();
      setMessage('Catalog video removed.');
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Catalog video could not be removed.'); }
    finally { setBusyId(null); }
  };

  return <section className={styles.catalog} aria-labelledby="live-hub-catalog-title">
    <div className={styles.catalogHeader}>
      <div><span className={styles.eyebrow}>LIVE HUB / VIDEO CATALOG</span><h2 id="live-hub-catalog-title">Fallback programming.</h2><p className={styles.muted}>Manage the videos shown when the live broadcast is in standby. One active video can be featured on the Live Screen.</p></div>
      <div className={styles.catalogHeaderActions}><span className={styles.catalogCount}>{items.length} {items.length === 1 ? 'video' : 'videos'}</span><button className={styles.catalogAction} type="button" onClick={() => void load()} disabled={loading}><RotateCw size={14} aria-hidden="true" />{loading ? 'Refreshing…' : 'Refresh catalog'}</button></div>
    </div>
    {message ? <p className={styles.catalogSuccess} role="status">{message}</p> : null}
    {error ? <p className={styles.error} role="alert">{error}</p> : null}
    <form className={styles.catalogForm} onSubmit={save}>
      <div className={styles.catalogFormHeading}><span className={styles.eyebrow}>{editingId ? 'EDIT VIDEO' : 'ADD VIDEO'}</span><strong>{editingId ? 'Update catalog metadata' : 'Add a Live Hub video'}</strong></div>
      <label className={styles.catalogField}>Title<input className={styles.catalogInput} value={form.title} onChange={(event) => setField('title', event.target.value)} maxLength={160} required placeholder="Sunday service replay" /></label>
      <label className={styles.catalogField}>Category / tag<input className={styles.catalogInput} value={form.category} onChange={(event) => setField('category', event.target.value)} maxLength={80} required placeholder="Gospel, Church News, Culture" /></label>
      <div className={`${styles.catalogField} ${styles.catalogWide}`}><span>Source input</span><div className={styles.catalogSource}><select className={styles.catalogInput} value={form.sourceType} onChange={(event) => setField('sourceType', event.target.value as CatalogForm['sourceType'])} aria-label="Source type"><option value="">Auto detect</option><option value="mux">Mux Playback ID</option><option value="youtube">YouTube URL / iframe</option><option value="mp4">Direct MP4 / video URL</option><option value="hls">Direct HLS (.m3u8)</option></select><input className={styles.catalogInput} value={form.sourceValue} onChange={(event) => setField('sourceValue', event.target.value)} placeholder="Mux ID, YouTube URL or iframe, https://...mp4/.m3u8, or /assets/video.mp4" required aria-label="Source" aria-invalid={youtubeSourceInvalid || undefined} aria-describedby={youtubeSourceInvalid ? 'catalog-source-error' : undefined} /></div>{youtubeSourceInvalid ? <small className={styles.catalogFieldError} id="catalog-source-error" role="alert">{INVALID_YOUTUBE_URL_MESSAGE}</small> : null}<small className={styles.catalogHint}>Sources are normalized server-side. Use Preview source to verify the browser can open the selected media before saving.</small></div>
      <div className={`${styles.catalogField} ${styles.catalogWide}`}>
        <span>Thumbnail</span>
        <div className={styles.catalogThumbnail}>
          <div className={styles.catalogThumbnailPreview}>
            {form.thumbnailUrl && brokenThumbnail !== form.thumbnailUrl
              ? <img key={form.thumbnailUrl} src={adminCatalogMediaUrl(form.thumbnailUrl)} alt="Thumbnail preview" onError={() => setBrokenThumbnail(form.thumbnailUrl)} />
              : <span>{thumbnailResolving ? 'Finding thumbnail…' : form.thumbnailUrl ? 'Image could not be loaded' : 'No thumbnail yet'}</span>}
          </div>
          <div className={styles.catalogThumbnailControls}>
            <label className={styles.catalogField}>Thumbnail URL (optional override)<input className={styles.catalogInput} value={form.thumbnailUrl} onChange={(event) => { setThumbnailManual(true); setField('thumbnailUrl', event.target.value); }} placeholder="Filled in automatically from a YouTube link" /></label>
            <small className={styles.catalogHint} role="status">
              {thumbnailResolving ? 'Finding the best YouTube thumbnail…'
                : youtubeId && !thumbnailManual && generatedThumbnail?.id === youtubeId ? `Generated from the YouTube link (${thumbnailQualityLabels[generatedThumbnail.quality] || generatedThumbnail.quality}). Type or upload your own image to override it.`
                  : youtubeId && thumbnailManual ? (form.thumbnailUrl ? 'Custom thumbnail: saved instead of the YouTube one.' : 'Blank: the YouTube thumbnail is used when you save.')
                    : 'Paste a YouTube link above and the thumbnail fills in automatically, or add your own image here.'}
            </small>
            {youtubeId && thumbnailManual ? <button className={styles.catalogAction} type="button" onClick={() => setThumbnailManual(false)}><RotateCw size={14} aria-hidden="true" /> Use YouTube thumbnail</button> : null}
            <label className={styles.catalogField}>Upload thumbnail<input key={`thumbnail-${fileInputKey}`} className={styles.catalogFile} type="file" accept="image/png,image/jpeg,image/webp" onChange={onFile('thumbnail')} disabled={uploading !== null} /><small className={styles.catalogHint}>{uploading === 'thumbnail' ? 'Uploading thumbnail…' : 'PNG, JPG, or WEBP, up to 25 MB.'}</small></label>
          </div>
        </div>
      </div>
      <label className={styles.catalogField}>Upload video<input key={`video-${fileInputKey}`} className={styles.catalogFile} type="file" accept="video/mp4,video/webm" onChange={onFile('video')} disabled={uploading !== null} /><small className={styles.catalogHint}>{uploading === 'video' ? 'Uploading video…' : 'MP4 or WebM, up to 25 MB. Uploading fills the source field.'}</small></label>
      <label className={styles.catalogField}>Duration<input className={styles.catalogInput} value={form.durationLabel} onChange={(event) => setField('durationLabel', event.target.value)} maxLength={24} placeholder="42:15" /></label>
      <label className={styles.catalogField}>Publish date<input className={styles.catalogInput} type="date" value={form.publishedAt} onChange={(event) => setField('publishedAt', event.target.value)} /><small className={styles.catalogHint}>Used for user-facing date sorting. Blank defaults to today.</small></label>
      <label className={styles.catalogField}>Sort order<input className={styles.catalogInput} type="number" min="0" max="100000" value={form.sortOrder} onChange={(event) => setField('sortOrder', event.target.value)} /></label>
      <label className={`${styles.catalogField} ${styles.catalogWide}`}>Description<textarea className={styles.catalogTextarea} value={form.description} onChange={(event) => setField('description', event.target.value)} maxLength={2000} rows={3} placeholder="Short context for admins and viewers." /></label>
      <div className={`${styles.catalogToggles} ${styles.catalogWide}`}>
        <label className={styles.catalogToggle}><input type="checkbox" checked={form.active} onChange={(event) => setField('active', event.target.checked)} /><span>Active in catalog</span></label>
        <label className={styles.catalogToggle}><input type="checkbox" checked={form.featured} onChange={(event) => setField('featured', event.target.checked)} disabled={!form.active} /><span>Featured on Live Screen</span></label>
      </div>
      <div className={`${styles.catalogActions} ${styles.catalogWide}`}><button className="sir-btn sir-btn-lime" type="submit" disabled={saving || uploading !== null}>{saving ? 'Saving…' : editingId ? <><Save size={15} aria-hidden="true" /> Save changes</> : <><Plus size={15} aria-hidden="true" /> Add video</>}</button><button className="sir-btn sir-btn-out" type="button" onClick={() => void preview()} disabled={saving || uploading !== null || previewing || !form.sourceValue.trim()}><Play size={15} aria-hidden="true" />{previewing ? 'Checking…' : 'Preview source'}</button><button className="sir-btn sir-btn-out" type="button" onClick={reset}><X size={15} aria-hidden="true" /> {editingId ? 'Cancel' : 'Clear'}</button></div>
    </form>
    {previewSource ? <section className={styles.catalogPreview} aria-label="Catalog video preview"><div className={styles.catalogPreviewHeader}><div><span className={styles.eyebrow}>SOURCE PREVIEW</span><strong>{previewSource.title}</strong><span className={styles.catalogHint} role="status">{previewStatus === 'playing' ? 'Playback loaded.' : previewStatus === 'error' ? 'Playback could not be opened in this browser.' : 'Checking playback…'}</span></div><button className={styles.catalogAction} type="button" onClick={() => { setPreviewSource(null); setPreviewStatus('loading'); }}><X size={14} aria-hidden="true" /> Close preview</button></div><div className={styles.catalogPreviewStage}><CatalogVideoPlayer url={previewSource.url} sourceType={previewSource.sourceType} title={previewSource.title} onPlaybackReady={() => setPreviewStatus('playing')} onPlaybackError={() => setPreviewStatus('error')} /></div></section> : null}
    <div className={styles.catalogList} aria-live="polite">
      {loading ? <p className={styles.muted}>Loading Live Hub catalog…</p> : items.length ? items.map((item) => <article className={styles.catalogItem} key={item.id}>
        <div className={styles.catalogThumb}>{item.thumbnailUrl ? <img src={adminCatalogMediaUrl(item.thumbnailUrl)} alt="" onError={(event) => { event.currentTarget.style.display = 'none'; }} /> : <span>{item.category.slice(0, 1).toUpperCase()}</span>}</div>
        <div className={styles.catalogDetails}><div className={styles.catalogItemTop}><div><strong>{item.title}</strong><span>{item.category} · {sourceFor(item)}{item.durationLabel ? ` · ${item.durationLabel}` : ''} · Published {dateInputValue(item.publishedAt)}</span></div><div className={styles.catalogBadges}><span className={`${styles.catalogBadge} ${styles.catalogSourceBadge}`}>{item.sourceType.toUpperCase()}</span><span className={`${styles.catalogBadge} ${item.archived || !item.active ? styles.catalogBadgeHidden : styles.catalogBadgeActive}`}>{item.archived ? 'ARCHIVED' : item.featured ? 'LIVE FALLBACK' : item.active ? 'CATALOG' : 'HIDDEN'}</span></div></div>{item.description ? <p>{item.description}</p> : null}<div className={styles.catalogButtons}>
          <button className={styles.catalogAction} type="button" onClick={() => void preview(adminCatalogMediaUrl(item.playbackUrl), item.sourceType, item.title)} disabled={busyId === item.id || previewing}><Play size={14} aria-hidden="true" /> Preview</button>
          <button className={styles.catalogAction} type="button" onClick={() => edit(item)} disabled={busyId === item.id}><Edit3 size={14} aria-hidden="true" /> Edit</button>
          {!item.archived ? <>
            <button className={styles.catalogAction} type="button" onClick={() => void patchItem(item, item.featured ? { featured: false, status: item.active ? 'active' : 'hidden' } : { featured: true, status: 'active' })} disabled={busyId === item.id}>{item.featured ? <EyeOff size={14} aria-hidden="true" /> : <Star size={14} aria-hidden="true" />}{item.featured ? 'Unfeature' : 'Set featured'}</button>
            <button className={styles.catalogAction} type="button" onClick={() => void patchItem(item, { status: item.active ? 'hidden' : 'active', featured: item.active ? false : item.featured })} disabled={busyId === item.id}>{item.active ? <EyeOff size={14} aria-hidden="true" /> : <Eye size={14} aria-hidden="true" />}{item.active ? 'Hide' : 'Publish'}</button>
            <button className={styles.catalogAction} type="button" onClick={() => void patchItem(item, { archived: true, status: 'hidden', featured: false })} disabled={busyId === item.id}><Archive size={14} aria-hidden="true" /> Archive</button>
            {item.active ? <Link className={styles.catalogAction} href={`/live/stream?catalog=${encodeURIComponent(String(item.id))}`} target="_blank" rel="noreferrer"><ExternalLink size={14} aria-hidden="true" /> View Live Hub</Link> : null}
          </> : <button className={styles.catalogAction} type="button" onClick={() => void patchItem(item, { archived: false, status: 'active', featured: false })} disabled={busyId === item.id}><Archive size={14} aria-hidden="true" /> Restore</button>}
          <button className={`${styles.catalogAction} ${styles.catalogDanger}`} type="button" onClick={() => void remove(item)} disabled={busyId === item.id}><Trash2 size={14} aria-hidden="true" /> Delete</button>
        </div></div>
      </article>) : <div className={styles.catalogEmpty}><strong>No Live Hub videos yet.</strong><span>Add a Mux playback ID, external source, upload, or validated local video URL to create the first fallback.</span></div>}
    </div>
  </section>;
}
