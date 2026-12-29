'use client';

import { ChevronDown, Info, Link2, Play, Plus, RotateCw, Save, Upload, X } from 'lucide-react';
import { useEffect, useId, useState, type ChangeEvent, type FormEvent } from 'react';
import { adminCatalogMediaUrl, catalogMediaIdFromUrl } from '@/lib/live/catalog-media-url';
import { INVALID_YOUTUBE_URL_MESSAGE, YOUTUBE_THUMBNAIL_DETAILS, looksLikeYoutubeLink, parseYoutubeThumbnailUrl, youtubeIdFromPlaybackUrl, youtubeThumbnailUrl, youtubeVideoId, youtubeWatchUrl, type YoutubeThumbnailChoice, type YoutubeThumbnailQuality } from '@/lib/live/youtube';
import { registerVideo, uploadVideo } from '@/app/owner/publish/camera/liveRecording/publish';
import { withoutLocation } from '@/lib/media-privacy';
import { recordingIdFromUrl } from '@/lib/live/recording-url';
import { adminFetch, dateInputValue, errorText, jsonRequest, type CatalogVideo, type PreviewSource } from './catalogClient';
import styles from './LiveHub.module.css';

type CatalogForm = {
  title: string;
  category: string;
  description: string;
  sourceValue: string;
  sourceType: '' | CatalogVideo['sourceType'];
  durationLabel: string;
  thumbnailUrl: string;
  publishedAt: string;
  active: boolean;
  featured: boolean;
  sortOrder: string;
};

type UploadKind = 'video' | 'thumbnail';
/** auto: follows the YouTube link. saved: the record's own YouTube thumbnail, kept until the link changes or the admin regenerates it. manual: typed or uploaded by the admin, never replaced automatically. */
type ThumbnailMode = 'auto' | 'saved' | 'manual';

/** Saved records are shown as a link the form accepts again: a watch link for YouTube, the playback address otherwise. */
function sourceValueFor(item: CatalogVideo) {
  const id = item.sourceType === 'youtube' ? youtubeIdFromPlaybackUrl(item.playbackUrl) : null;
  return id ? youtubeWatchUrl(id) : item.playbackUrl;
}

function formFor(item: CatalogVideo | null): CatalogForm {
  if (!item) return { title: '', category: 'Culture', description: '', sourceValue: '', sourceType: '', durationLabel: '', thumbnailUrl: '', publishedAt: dateInputValue(new Date()), active: true, featured: false, sortOrder: '0' };
  return { title: item.title, category: item.category, description: item.description, sourceValue: sourceValueFor(item), sourceType: item.sourceType, durationLabel: item.durationLabel, thumbnailUrl: item.thumbnailUrl, publishedAt: item.publishedAt ? dateInputValue(new Date(item.publishedAt * 1000)) : '', active: item.active, featured: item.featured, sortOrder: String(item.sortOrder) };
}

/** "saved" only if the thumbnail is this video's own YouTube one; anything else is custom and never replaced automatically. */
function thumbnailModeFor(item: CatalogVideo | null): ThumbnailMode {
  if (!item?.thumbnailUrl) return 'auto';
  const id = item.sourceType === 'youtube' ? youtubeIdFromPlaybackUrl(item.playbackUrl) : null;
  return id && parseYoutubeThumbnailUrl(item.thumbnailUrl)?.id === id ? 'saved' : 'manual';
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

/** The best thumbnail YouTube actually has, checked by the server so the browser never requests a size that is missing. */
async function fetchThumbnailChoice(id: string): Promise<YoutubeThumbnailChoice> {
  try {
    const body = await adminFetch<Partial<YoutubeThumbnailChoice>>(`/api/admin/live-catalog/youtube-thumbnail?id=${encodeURIComponent(id)}`, 'Thumbnail lookup failed');
    if (body.id === id && body.url && body.quality) return body as YoutubeThumbnailChoice;
  } catch { /* fall back below */ }
  return { id, quality: 'hqdefault', url: youtubeThumbnailUrl(id, 'hqdefault'), verified: false, found: true };
}

/** "sddefault.jpg (Standard definition, 640×480)" for a YouTube thumbnail size. */
function describeQuality(quality: string) {
  const details = YOUTUBE_THUMBNAIL_DETAILS[quality as YoutubeThumbnailQuality];
  return details ? `${quality}.jpg (${details.label}, ${details.size})` : `${quality}.jpg`;
}

function autoThumbnailMessage(choice: YoutubeThumbnailChoice) {
  if (!choice.found) return 'YouTube has no thumbnail for this video ID. Check that the link is right.';
  if (!choice.verified) return 'Using hqdefault.jpg: YouTube could not be reached to check for larger sizes.';
  return `From YouTube: ${describeQuality(choice.quality)}.`;
}

/** The length of a video file as 42:15 or 1:02:09, read by the browser. Empty when it can't be read. */
function readDuration(file: File) {
  return new Promise<string>((resolve) => {
    const url = URL.createObjectURL(file);
    const video = document.createElement('video');
    const finish = (value: string) => { URL.revokeObjectURL(url); resolve(value); };
    video.preload = 'metadata';
    video.onerror = () => finish('');
    video.onloadedmetadata = () => {
      const total = Math.round(video.duration);
      if (!Number.isFinite(total) || total < 1) return finish('');
      const pad = (value: number) => String(value).padStart(2, '0');
      const hours = Math.floor(total / 3600);
      const minutes = Math.floor(total / 60) % 60;
      finish(hours ? `${hours}:${pad(minutes)}:${pad(total % 60)}` : `${minutes}:${pad(total % 60)}`);
    };
    video.src = url;
  });
}

function Tip({ text }: { text: string }) {
  const id = useId();
  return <span className={styles.tip}><button type="button" aria-label="More information" aria-describedby={id}><Info aria-hidden="true" /></button><span role="tooltip" id={id}>{text}</span></span>;
}

/** Adds a video, or edits `item`. The parent remounts it (by key) for another video or a fresh form. */
export default function VideoPanel({ item, categories, onSaved, onClear, onClose, onPreview }: {
  item: CatalogVideo | null;
  categories: string[];
  onSaved: (video: CatalogVideo, added: boolean) => void;
  onClear: () => void;
  onClose: () => void;
  onPreview: (source: PreviewSource) => void;
}) {
  const [form, setForm] = useState<CatalogForm>(() => formFor(item));
  const [tab, setTab] = useState<'file' | 'url'>(item && (catalogMediaIdFromUrl(item.playbackUrl) || recordingIdFromUrl(item.playbackUrl)) ? 'file' : 'url');
  const [uploadPercent, setUploadPercent] = useState<number | null>(null);
  const [newCategory, setNewCategory] = useState(false);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState<UploadKind | null>(null);
  const [uploadName, setUploadName] = useState('');
  const [previewing, setPreviewing] = useState(false);
  const [error, setError] = useState('');
  const [thumbnailMode, setThumbnailMode] = useState<ThumbnailMode>(() => thumbnailModeFor(item));
  const [thumbnailChoice, setThumbnailChoice] = useState<YoutubeThumbnailChoice | null>(null);
  const [thumbnailResolving, setThumbnailResolving] = useState(false);
  const [brokenThumbnail, setBrokenThumbnail] = useState('');

  const youtubeId = formYoutubeId(form.sourceValue, form.sourceType);
  const youtubeSourceInvalid = invalidYoutubeSource(form.sourceValue, form.sourceType);
  const autoChoice = thumbnailMode === 'auto' && youtubeId && thumbnailChoice?.id === youtubeId ? thumbnailChoice : null;
  const uploadedSource = Boolean(catalogMediaIdFromUrl(form.sourceValue) || recordingIdFromUrl(form.sourceValue));
  const busy = saving || uploading !== null;

  // In auto mode a YouTube link fills the thumbnail with the best size YouTube has (maxresdefault, then sddefault, then hqdefault) as soon as it is pasted.
  useEffect(() => {
    if (thumbnailMode !== 'auto') return;
    if (!youtubeId) {
      // The source no longer names a YouTube video: drop the thumbnail picked for the old one.
      if (thumbnailChoice) { setThumbnailChoice(null); setForm((current) => ({ ...current, thumbnailUrl: '' })); }
      return;
    }
    if (thumbnailChoice?.id === youtubeId) return;
    let cancelled = false;
    setThumbnailResolving(true);
    void fetchThumbnailChoice(youtubeId).then((choice) => {
      if (cancelled) return;
      setThumbnailChoice(choice);
      setForm((current) => ({ ...current, thumbnailUrl: choice.url }));
    }).finally(() => { if (!cancelled) setThumbnailResolving(false); });
    return () => { cancelled = true; setThumbnailResolving(false); };
  }, [youtubeId, thumbnailMode, thumbnailChoice]);

  const setField = <K extends keyof CatalogForm>(field: K, value: CatalogForm[K]) => setForm((current) => ({ ...current, [field]: value }));

  /** Changing the source to a different video: a thumbnail saved with the record (or a blank one) follows the new link; a custom one stays. */
  const changeSource = (changes: Partial<Pick<CatalogForm, 'sourceValue' | 'sourceType'>>) => {
    const next = { ...form, ...changes };
    const videoChanged = formYoutubeId(next.sourceValue, next.sourceType) !== youtubeId;
    const followLink = videoChanged && (thumbnailMode === 'saved' || (thumbnailMode === 'manual' && !form.thumbnailUrl.trim()));
    if (followLink) { setThumbnailMode('auto'); setThumbnailChoice(null); }
    setForm((current) => ({ ...current, ...changes, ...(followLink ? { thumbnailUrl: '' } : {}) }));
  };

  const setCustomThumbnail = (url: string) => { setThumbnailMode('manual'); setThumbnailChoice(null); setField('thumbnailUrl', url); };

  const thumbnailStatus = () => {
    if (uploading === 'thumbnail') return 'Uploading thumbnail…';
    if (thumbnailResolving) return 'Checking which thumbnail sizes YouTube has…';
    if (autoChoice) return autoThumbnailMessage(autoChoice);
    if (thumbnailMode === 'manual' && !form.thumbnailUrl.trim() && youtubeId) return 'The best YouTube thumbnail is filled in when you save.';
    return 'Use a high-quality 16:9 image (JPG, PNG, WebP). YouTube links fill this in.';
  };

  const onFile = (kind: UploadKind) => async (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.target;
    const file = input.files?.[0];
    if (!file) return;
    setUploading(kind); setError('');
    const body = new FormData(); body.set('file', file); body.set('kind', kind);
    try {
      const duration = kind === 'video' ? readDuration(file) : null;
      // Videos go straight to video storage, whatever their size; the small upload below is for when none is connected.
      const storage = kind === 'video' ? await adminFetch<{ ready?: boolean }>('/api/owner/recordings', 'Video storage could not be checked') : null;
      if (storage?.ready) {
        if (file.type !== 'video/mp4' && file.type !== 'video/webm') throw new Error('Video uploads must be MP4 or WebM.');
        const id = crypto.randomUUID();
        setUploadPercent(0);
        const { url } = await registerVideo(id, await uploadVideo(id, await withoutLocation(file), setUploadPercent));
        const length = await duration;
        changeSource({ sourceValue: url, sourceType: 'mp4' });
        setUploadName(file.name);
        if (length) setField('durationLabel', length);
        return;
      }
      const response = await fetch('/api/admin/live-catalog/upload', { method: 'POST', credentials: 'include', body });
      const uploaded = await response.json().catch(() => ({})) as { url?: string; detail?: string; error?: string };
      if (response.status === 413) throw new Error(uploaded.detail || uploaded.error || 'That file is too large for this site to accept. Use a smaller file, or put the video on YouTube and paste its link.');
      if (!response.ok || !uploaded.url) throw new Error(uploaded.detail || uploaded.error || `File upload failed (${response.status}).`);
      if (kind === 'video') {
        const length = await duration;
        changeSource({ sourceValue: uploaded.url, sourceType: 'mp4' });
        setUploadName(file.name);
        if (length) setField('durationLabel', length);
      } else setCustomThumbnail(uploaded.url);
    } catch (cause) {
      setError(errorText(cause, 'File upload failed.'));
    } finally { input.value = ''; setUploading(null); setUploadPercent(null); }
  };

  const preview = async () => {
    if (youtubeSourceInvalid) { setError(INVALID_YOUTUBE_URL_MESSAGE); return; }
    setPreviewing(true); setError('');
    try {
      const body = await adminFetch<{ previewUrl?: string; sourceType?: CatalogVideo['sourceType'] }>('/api/admin/live-catalog/preview', 'Source could not be checked', jsonRequest('POST', { source: form.sourceValue, sourceType: form.sourceType || undefined }));
      if (!body.previewUrl || !body.sourceType) throw new Error('Preview response was incomplete.');
      onPreview({ url: body.previewUrl, sourceType: body.sourceType, title: form.title || 'Source preview' });
    } catch (cause) {
      setError(errorText(cause, 'Source could not be checked.'));
    } finally { setPreviewing(false); }
  };

  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!form.sourceValue.trim()) { setError(tab === 'file' ? 'Choose a video file first.' : 'Paste a video link first.'); return; }
    if (youtubeSourceInvalid) { setError(INVALID_YOUTUBE_URL_MESSAGE); return; }
    setSaving(true); setError('');
    try {
      const payload = {
        title: form.title,
        category: form.category,
        description: form.description,
        source: form.sourceValue,
        sourceType: form.sourceType || undefined,
        durationLabel: form.durationLabel,
        // While the best size is still being looked up, send it blank so the server picks it, rather than a stale one.
        thumbnailUrl: thumbnailMode === 'auto' && youtubeId && !autoChoice ? '' : form.thumbnailUrl,
        publishedAt: form.publishedAt || undefined,
        status: form.active ? 'active' : 'hidden',
        featured: form.featured,
        sortOrder: Number(form.sortOrder || 0),
      };
      const body = await adminFetch<{ item?: CatalogVideo }>(item ? `/api/admin/live-catalog/${item.id}` : '/api/admin/live-catalog', 'Catalog video could not be saved', jsonRequest(item ? 'PATCH' : 'POST', payload));
      if (!body.item) throw new Error('Catalog video response was incomplete.');
      onSaved(body.item, !item);
    } catch (cause) {
      setError(errorText(cause, 'Catalog video could not be saved.'));
      setSaving(false);
    }
  };

  const thumbnailShown = form.thumbnailUrl && brokenThumbnail !== form.thumbnailUrl && !(autoChoice && !autoChoice.found);
  const star = <b aria-hidden="true">*</b>;

  return <section className={styles.panel} aria-labelledby="video-panel-title">
    <header className={styles.panelHead}><h2 id="video-panel-title">{item ? 'Edit Live Hub video' : 'Add a Live Hub video'}</h2><button type="button" onClick={onClose} aria-label="Close panel" title="Close"><X aria-hidden="true" /></button></header>
    <form className={styles.form} onSubmit={save}>
      <div className={styles.tabs} role="group" aria-label="Video source">
        <button type="button" aria-pressed={tab === 'file'} onClick={() => setTab('file')}><Upload aria-hidden="true" />Upload file</button>
        <button type="button" aria-pressed={tab === 'url'} onClick={() => setTab('url')}><Link2 aria-hidden="true" />YouTube or URL</button>
      </div>

      {tab === 'file' ? <div className={styles.field}><span>Video file</span>
        <label className={styles.filePick} data-busy={uploading === 'video'}><Upload aria-hidden="true" /><span>{uploading === 'video' ? `Uploading video${uploadPercent === null ? '' : ` ${uploadPercent}%`}…` : uploadName || (uploadedSource ? 'Uploaded video saved. Choose another to replace it.' : 'Choose an MP4 or WebM file')}</span><input type="file" accept="video/mp4,video/webm" aria-label="Video file" onChange={onFile('video')} disabled={busy} /></label>
        <small>Full-length videos are fine. Keep this page open until the upload finishes.</small>
      </div> : <label className={styles.field}><span>Source URL</span>
        <span className={styles.withIcon}><Link2 aria-hidden="true" /><input value={form.sourceValue} onChange={(event) => changeSource({ sourceValue: event.target.value, ...(uploadedSource ? { sourceType: '' as const } : {}) })} placeholder="Paste a YouTube link or other video URL (e.g. https://youtu.be/...)" required aria-invalid={youtubeSourceInvalid || undefined} aria-describedby={youtubeSourceInvalid ? 'catalog-source-error' : undefined} /></span>
        {youtubeSourceInvalid ? <small className={styles.fieldError} id="catalog-source-error" role="alert">{INVALID_YOUTUBE_URL_MESSAGE}</small> : null}
      </label>}

      <div className={styles.thumbnail}>
        <div className={styles.thumbnailPreview}>{thumbnailShown
          ? <img key={form.thumbnailUrl} src={adminCatalogMediaUrl(form.thumbnailUrl)} alt="Thumbnail preview" onError={() => setBrokenThumbnail(form.thumbnailUrl)} />
          : <span>{thumbnailResolving ? 'Finding thumbnail…' : form.thumbnailUrl ? 'Image could not be loaded' : 'No thumbnail yet'}</span>}</div>
        <div className={styles.thumbnailText}><strong>Thumbnail</strong><small role="status">{thumbnailStatus()}</small>
          <label className={styles.linkButton}><Upload aria-hidden="true" />Upload thumbnail<input type="file" accept="image/png,image/jpeg,image/webp" onChange={onFile('thumbnail')} disabled={busy} /></label>
          {youtubeId && thumbnailMode !== 'auto' ? <button className={styles.linkButton} type="button" onClick={() => { setThumbnailChoice(null); setThumbnailMode('auto'); }}><RotateCw aria-hidden="true" />Use YouTube thumbnail</button> : null}
        </div>
      </div>

      <div className={styles.rowTwo}>
        <label className={styles.field}><span>Video title {star}</span><input value={form.title} onChange={(event) => setField('title', event.target.value)} maxLength={160} required /></label>
        <div className={styles.field}><label htmlFor="video-category">Category / tag {star}</label>{newCategory
          ? <span className={styles.newCategory}><input id="video-category" value={form.category} onChange={(event) => setField('category', event.target.value)} maxLength={80} required autoFocus placeholder="New category" /><button type="button" aria-label="Choose an existing category" title="Choose an existing category" onClick={() => { setNewCategory(false); setField('category', item?.category || 'Culture'); }}><X aria-hidden="true" /></button></span>
          : <span className={styles.select}><select id="video-category" value={form.category} onChange={(event) => { if (event.target.value === '') { setNewCategory(true); setField('category', ''); } else setField('category', event.target.value); }}>{categories.map(category => <option key={category} value={category}>{category}</option>)}<option value="">New category…</option></select><ChevronDown aria-hidden="true" /></span>}</div>
      </div>
      <div className={styles.rowThree}>
        {/* Older records may have no duration, so editing one doesn't demand it. */}
        <label className={styles.field}><span>Duration {!item || item.durationLabel ? star : null}</span><input value={form.durationLabel} onChange={(event) => setField('durationLabel', event.target.value)} maxLength={24} required={!item || Boolean(item.durationLabel)} placeholder="42:15" /></label>
        <label className={styles.field}><span>Publish date {star}</span><input type="date" value={form.publishedAt} onChange={(event) => setField('publishedAt', event.target.value)} required /></label>
        <label className={styles.field}><span>Sort order</span><input type="number" min="0" max="100000" value={form.sortOrder} onChange={(event) => setField('sortOrder', event.target.value)} /></label>
      </div>
      <label className={styles.field}><span>Description</span><textarea value={form.description} onChange={(event) => setField('description', event.target.value)} maxLength={2000} rows={2} /></label>

      <div className={styles.toggles}>
        <div><label><input type="checkbox" role="switch" checked={form.active} disabled={item?.archived} onChange={(event) => setForm((current) => ({ ...current, active: event.target.checked, featured: event.target.checked && current.featured }))} /><span>Active in catalog</span></label><Tip text={item?.archived ? 'This video is archived. Restore it from the library to publish it.' : 'On: viewers can find it in the Live Hub. Off: it is saved as hidden.'} /></div>
        <div><label><input type="checkbox" role="switch" checked={form.featured} disabled={!form.active} onChange={(event) => setField('featured', event.target.checked)} /><span>Featured on Live Room</span></label><Tip text="Plays in the Live Room when no broadcast is on. Only one video is featured at a time, and it must be active." /></div>
      </div>

      {error ? <p className={styles.formError} role="alert">{error}</p> : null}
      <div className={styles.formActions}>
        <button className={styles.lime} type="submit" disabled={busy}>{item ? <Save aria-hidden="true" /> : <Plus aria-hidden="true" />}{saving ? 'Saving…' : item ? 'Save changes' : 'Add video'}</button>
        <button className={styles.outline} type="button" onClick={() => void preview()} disabled={busy || previewing || !form.sourceValue.trim()}><Play aria-hidden="true" />{previewing ? 'Checking…' : 'Preview source'}</button>
        <button className={styles.outline} type="button" onClick={onClear} disabled={busy}><X aria-hidden="true" />{item ? 'Cancel' : 'Clear'}</button>
      </div>
      <details className={styles.more}><summary>Advanced source options</summary><div>
        <label className={styles.field}><span>Source type</span><span className={styles.select}><select value={form.sourceType} onChange={(event) => changeSource({ sourceType: event.target.value as CatalogForm['sourceType'] })}><option value="">Auto detect</option><option value="youtube">YouTube URL, ID or embed code</option><option value="mux">Mux playback ID or URL</option><option value="mp4">Direct MP4 / video URL</option><option value="hls">Direct HLS (.m3u8)</option></select><ChevronDown aria-hidden="true" /></span></label>
        <label className={styles.field}><span>Thumbnail URL</span><input value={form.thumbnailUrl} onChange={(event) => setCustomThumbnail(event.target.value)} placeholder="Filled in from a YouTube link" /></label>
      </div></details>
    </form>
  </section>;
}
