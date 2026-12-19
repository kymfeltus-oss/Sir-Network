'use client';

import { Edit3, Eye, EyeOff, Plus, Save, Star, Trash2, X } from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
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
  active: boolean;
  featured: boolean;
  sortOrder: string;
};

const blankForm: CatalogForm = {
  title: '', category: 'Culture', description: '', sourceValue: '', sourceType: '', durationLabel: '', thumbnailUrl: '', active: true, featured: false, sortOrder: '0',
};

function sourceFor(video: CatalogVideo) {
  return `${video.sourceType.toUpperCase()} · ${video.muxPlaybackId || video.playbackUrl || 'Source unavailable'}`;
}

async function responseMessage(response: Response, fallback: string) {
  const body = await response.json().catch(() => ({})) as { detail?: string; error?: string };
  return body.detail || body.error || `${fallback} (${response.status}).`;
}

export default function LiveHubCatalog() {
  const [items, setItems] = useState<CatalogVideo[]>([]);
  const [form, setForm] = useState<CatalogForm>(blankForm);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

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

  const setField = <K extends keyof CatalogForm>(field: K, value: CatalogForm[K]) => setForm((current) => ({ ...current, [field]: value }));

  const reset = () => { setForm(blankForm); setEditingId(null); };

  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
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
      setItems((current) => editingId ? current.map((item) => item.id === body.item!.id ? body.item! : body.item!.featured ? { ...item, featured: false } : item) : [body.item!, ...current.map((item) => body.item!.featured ? { ...item, featured: false } : item)]);
      setMessage(editingId ? 'Catalog video updated.' : 'Catalog video added.');
      reset();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Catalog video could not be saved.');
    } finally { setSaving(false); }
  };

  const edit = (item: CatalogVideo) => {
    setEditingId(item.id);
    setForm({ title: item.title, category: item.category, description: item.description, sourceValue: item.muxPlaybackId || item.playbackUrl, sourceType: item.sourceType, durationLabel: item.durationLabel, thumbnailUrl: item.thumbnailUrl, active: item.active, featured: item.featured, sortOrder: String(item.sortOrder) });
    setMessage('Editing catalog video.'); setError('');
  };

  const patchItem = async (item: CatalogVideo, changes: Partial<CatalogVideo>) => {
    setMessage(''); setError('');
    try {
      const response = await fetch(`/api/admin/live-catalog/${item.id}`, { method: 'PATCH', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(changes) });
      if (!response.ok) throw new Error(await responseMessage(response, 'Catalog video could not be updated'));
      const body = await response.json() as { item?: CatalogVideo };
      if (!body.item) throw new Error('Catalog video response was incomplete.');
      setItems((current) => current.map((row) => row.id === body.item!.id ? body.item! : body.item!.featured ? { ...row, featured: false } : row));
      setMessage('Catalog video updated.');
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Catalog video could not be updated.'); }
  };

  const remove = async (item: CatalogVideo) => {
    if (!window.confirm(`Remove “${item.title}” from the Live Hub catalog?`)) return;
    try {
      const response = await fetch(`/api/admin/live-catalog/${item.id}`, { method: 'DELETE', credentials: 'include' });
      if (!response.ok) throw new Error(await responseMessage(response, 'Catalog video could not be removed'));
      setItems((current) => current.filter((row) => row.id !== item.id));
      if (editingId === item.id) reset();
      setMessage('Catalog video removed.');
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Catalog video could not be removed.'); }
  };

  return <section className={styles.catalog} aria-labelledby="live-hub-catalog-title">
    <div className={styles.catalogHeader}>
      <div><span className={styles.eyebrow}>LIVE HUB / VIDEO CATALOG</span><h2 id="live-hub-catalog-title">Fallback programming.</h2><p className={styles.muted}>Manage the videos shown when the live broadcast is in standby. One active video can be featured on the Live Screen.</p></div>
      <span className={styles.catalogCount}>{items.length} {items.length === 1 ? 'video' : 'videos'}</span>
    </div>
    {message ? <p className={styles.catalogSuccess} role="status">{message}</p> : null}
    {error ? <p className={styles.error} role="alert">{error}</p> : null}
    <form className={styles.catalogForm} onSubmit={save}>
      <div className={styles.catalogFormHeading}><span className={styles.eyebrow}>{editingId ? 'EDIT VIDEO' : 'ADD VIDEO'}</span><strong>{editingId ? 'Update catalog metadata' : 'Add a Live Hub video'}</strong></div>
      <label className={styles.catalogField}>Title<input className={styles.catalogInput} value={form.title} onChange={(event) => setField('title', event.target.value)} maxLength={160} required placeholder="Sunday service replay" /></label>
      <label className={styles.catalogField}>Category / tag<input className={styles.catalogInput} value={form.category} onChange={(event) => setField('category', event.target.value)} maxLength={80} required placeholder="Gospel, Church News, Culture" /></label>
      <div className={`${styles.catalogField} ${styles.catalogWide}`}><span>Source input</span><div className={styles.catalogSource}><select className={styles.catalogInput} value={form.sourceType} onChange={(event) => setField('sourceType', event.target.value as CatalogForm['sourceType'])} aria-label="Source type"><option value="">Auto detect</option><option value="mux">Mux Playback ID</option><option value="youtube">YouTube URL / iframe</option><option value="mp4">Direct MP4 / video URL</option><option value="hls">Direct HLS (.m3u8)</option></select><input className={styles.catalogInput} value={form.sourceValue} onChange={(event) => setField('sourceValue', event.target.value)} placeholder="Mux ID, YouTube URL or iframe, https://...mp4/.m3u8, or /assets/video.mp4" required /></div><small className={styles.catalogHint}>YouTube links and iframe snippets are normalized server-side; media is embedded from the original provider.</small></div>
      <label className={styles.catalogField}>Thumbnail URL<input className={styles.catalogInput} value={form.thumbnailUrl} onChange={(event) => setField('thumbnailUrl', event.target.value)} placeholder="https://... or /assets/..." /></label>
      <label className={styles.catalogField}>Duration<input className={styles.catalogInput} value={form.durationLabel} onChange={(event) => setField('durationLabel', event.target.value)} maxLength={24} placeholder="42:15" /></label>
      <label className={styles.catalogField}>Sort order<input className={styles.catalogInput} type="number" min="0" max="100000" value={form.sortOrder} onChange={(event) => setField('sortOrder', event.target.value)} /></label>
      <label className={`${styles.catalogField} ${styles.catalogWide}`}>Description<textarea className={styles.catalogTextarea} value={form.description} onChange={(event) => setField('description', event.target.value)} maxLength={2000} rows={3} placeholder="Short context for admins and viewers." /></label>
      <div className={`${styles.catalogToggles} ${styles.catalogWide}`}>
        <label className={styles.catalogToggle}><input type="checkbox" checked={form.active} onChange={(event) => setField('active', event.target.checked)} /><span>Active in catalog</span></label>
        <label className={styles.catalogToggle}><input type="checkbox" checked={form.featured} onChange={(event) => setField('featured', event.target.checked)} /><span>Featured on Live Screen</span></label>
      </div>
      <div className={`${styles.catalogActions} ${styles.catalogWide}`}><button className="sir-btn sir-btn-lime" type="submit" disabled={saving}>{saving ? 'Saving…' : editingId ? <><Save size={15} aria-hidden="true" /> Save changes</> : <><Plus size={15} aria-hidden="true" /> Add video</>}</button>{editingId ? <button className="sir-btn sir-btn-out" type="button" onClick={reset}><X size={15} aria-hidden="true" /> Cancel</button> : null}</div>
    </form>
    <div className={styles.catalogList} aria-live="polite">
      {loading ? <p className={styles.muted}>Loading Live Hub catalog…</p> : items.length ? items.map((item) => <article className={styles.catalogItem} key={item.id}>
        <div className={styles.catalogThumb}>{item.thumbnailUrl ? <img src={item.thumbnailUrl} alt="" /> : <span>{item.category.slice(0, 1).toUpperCase()}</span>}</div>
        <div className={styles.catalogDetails}><div className={styles.catalogItemTop}><div><strong>{item.title}</strong><span>{item.category} · {sourceFor(item)}{item.durationLabel ? ` · ${item.durationLabel}` : ''}</span></div><div className={styles.catalogBadges}><span className={`${styles.catalogBadge} ${styles.catalogSourceBadge}`}>{item.sourceType.toUpperCase()}</span><span className={`${styles.catalogBadge} ${item.archived ? styles.catalogBadgeHidden : item.active ? styles.catalogBadgeActive : styles.catalogBadgeHidden}`}>{item.archived ? 'ARCHIVED' : item.featured ? 'LIVE FALLBACK' : item.active ? 'CATALOG' : 'HIDDEN'}</span></div></div>{item.description ? <p>{item.description}</p> : null}<div className={styles.catalogButtons}><button className={styles.catalogAction} type="button" onClick={() => edit(item)}><Edit3 size={14} aria-hidden="true" /> Edit</button><button className={styles.catalogAction} type="button" onClick={() => void patchItem(item, { featured: true, status: 'active' })}><Star size={14} aria-hidden="true" /> Set featured</button><button className={styles.catalogAction} type="button" onClick={() => void patchItem(item, { status: item.active ? 'hidden' : 'active', featured: item.active ? false : item.featured })}>{item.active ? <EyeOff size={14} aria-hidden="true" /> : <Eye size={14} aria-hidden="true" />}{item.active ? 'Hide' : 'Publish'}</button><button className={`${styles.catalogAction} ${styles.catalogDanger}`} type="button" onClick={() => void remove(item)}><Trash2 size={14} aria-hidden="true" /> Delete</button></div></div>
      </article>) : <div className={styles.catalogEmpty}><strong>No Live Hub videos yet.</strong><span>Add a Mux playback ID or a validated HTTPS/local video URL to create the first fallback.</span></div>}
    </div>
  </section>;
}
