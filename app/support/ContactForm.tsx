'use client';

import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { useSirSession } from '../_sir/session';
import { DETAILS_MAX, HEADLINE_MAX, LEAD_CATEGORIES, type ContactKind } from '@/lib/contact-types';
import { withoutLocation } from '@/lib/media-privacy';
import { SOCIAL_UPLOAD_TYPES, uploadProblem } from '@/lib/social-upload';
import styles from './ContactForm.module.css';

const EMPTY = { category: 'scandal', headline: '', details: '', link: '', name: '', email: '', handle: '', company: '' };
const PHOTO_EDGE = 2560;

/** Requests from this form never carry the sign-in cookie of someone who asked to stay anonymous. */
async function request<T>(url: string, method: string, body: object, anonymous: boolean) {
  const response = await fetch(url, { method, credentials: anonymous ? 'omit' : 'include', referrerPolicy: 'no-referrer', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(String(data.detail || `Request failed (${response.status}).`));
  return data as T;
}

/** A fresh copy of a photo. Redrawing it drops the location, date and device details phones save inside the file. */
async function withoutPhotoDetails(file: File) {
  const picture = await createImageBitmap(file).catch(() => { throw new Error('That photo could not be read. Try another one.'); });
  const scale = Math.min(1, PHOTO_EDGE / Math.max(picture.width, picture.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(picture.width * scale);
  canvas.height = Math.round(picture.height * scale);
  canvas.getContext('2d')?.drawImage(picture, 0, 0, canvas.width, canvas.height);
  picture.close();
  const copy = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.9));
  if (!copy) throw new Error('That photo could not be prepared. Try another one.');
  return copy;
}

export default function ContactForm() {
  const session = useSirSession();
  const [kind, setKind] = useState<ContactKind>('contact');
  const [hidden, setHidden] = useState(false);
  const [form, setForm] = useState(EMPTY);
  const [file, setFile] = useState<File | null>(null);
  const [progress, setProgress] = useState('');
  const [error, setError] = useState('');
  const [sent, setSent] = useState<'' | 'named' | 'anonymous'>('');
  const picker = useRef<HTMLInputElement>(null);
  const status = useRef<HTMLDivElement>(null);
  const lead = kind === 'lead';
  const anonymous = lead && hidden;

  useEffect(() => {
    if (session.user) setForm(current => ({ ...current, name: current.name || session.user?.name || '', handle: current.handle || session.user?.handle || '' }));
  }, [session.user]);
  useEffect(() => { if (sent || error) status.current?.focus(); }, [sent, error]);

  const set = (key: keyof typeof EMPTY) => (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => setForm(current => ({ ...current, [key]: event.target.value }));
  const choose = (event: ChangeEvent<HTMLInputElement>) => {
    const next = event.target.files?.[0] || null;
    const problem = next ? uploadProblem(next.type, next.size) : '';
    setError(problem);
    setFile(problem ? null : next);
    if (problem) event.target.value = '';
  };
  const removeFile = () => { setFile(null); if (picker.current) picker.current.value = ''; };

  const sendFile = async (chosen: File) => {
    setProgress('Preparing the file…');
    const photo = chosen.type.startsWith('image/');
    const body = await withoutLocation(photo ? await withoutPhotoDetails(chosen) : chosen);
    const type = photo ? 'image/jpeg' : chosen.type;
    const { id, pathname } = await request<{ id: string; pathname: string }>('/api/contact/upload', 'PUT', { type, bytes: body.size }, anonymous);
    const { upload } = await import('@vercel/blob/client');
    try {
      await upload(pathname, body, {
        access: 'private', handleUploadUrl: '/api/contact/upload', contentType: type, multipart: body.size > 10 * 1024 * 1024,
        onUploadProgress: ({ percentage }) => setProgress(`Uploading ${Math.round(percentage)}%…`)
      });
    } catch (cause) {
      console.error('[contact] upload failed:', cause);
      throw new Error('The file did not finish uploading. Check your connection and try again.');
    }
    return id;
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (progress) return;
    setError(''); setProgress('Sending…');
    try {
      const attachment = file ? await sendFile(file) : undefined;
      setProgress('Sending…');
      const { category, headline, details, link, company, name, email, handle } = form;
      await request('/api/contact', 'POST', { kind, headline, details, link, company, file: attachment, ...(lead ? { category, anonymous } : {}), ...(anonymous ? {} : { name, email, handle }) }, anonymous);
      setSent(anonymous ? 'anonymous' : 'named');
      setForm(current => ({ ...EMPTY, name: current.name, email: current.email, handle: current.handle }));
      removeFile();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Your message could not be sent. Try again.'); }
    finally { setProgress(''); }
  };

  const choice = (value: ContactKind, title: string, about: string) => <button type="button" aria-pressed={kind === value} onClick={() => { setKind(value); setError(''); setSent(''); }}><strong>{title}</strong><span>{about}</span></button>;

  return <div className={styles.box} id="contact-form">
    <div className={styles.choices} role="group" aria-label="What is this about?">
      {choice('contact', 'General Contact / Support', 'Help with your account, a purchase or the site')}
      {choice('lead', 'Street Committee Leads', 'Report a story or scandal')}
    </div>
    {sent ? <div className={styles.sent} role="status" tabIndex={-1} ref={status}>
      <h2>{sent === 'anonymous' ? 'Tip received' : 'Message sent'}</h2>
      <p>{sent === 'anonymous' ? "Thank you. Nothing that names you was saved with it, so we can't write back." : 'Thank you. If we need more, we will write to the email address you gave.'}</p>
      <button type="button" className={styles.secondary} onClick={() => setSent('')}>Send another</button>
    </div> : <form onSubmit={submit}>
      {lead ? <div className={styles.anonymous}>
        <label><input type="checkbox" role="switch" checked={hidden} onChange={event => setHidden(event.target.checked)} /><span><strong>Submit Anonymously</strong><small>We don&apos;t save your name, email, username, account or IP address, only the day it arrived.</small></span></label>
        {hidden ? <p>Leave out anything in your story that could identify you. Like any website, our hosting company may keep short-lived technical logs of visits.</p> : null}
      </div> : null}
      {anonymous ? null : <div className={styles.pair}>
        <label>Your name<input value={form.name} onChange={set('name')} maxLength={120} autoComplete="name" required /></label>
        <label>Email<input type="email" value={form.email} onChange={set('email')} maxLength={254} autoComplete="email" required /></label>
        <label>SIR. username (optional)<input value={form.handle} onChange={set('handle')} maxLength={64} autoCapitalize="none" autoComplete="off" /></label>
      </div>}
      <label>Category{lead
        ? <select value={form.category} onChange={set('category')}>{Object.entries(LEAD_CATEGORIES).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>
        : <select value="support" disabled><option value="support">General Support</option></select>}</label>
      <label>{lead ? 'Headline' : 'Subject'}<input value={form.headline} onChange={set('headline')} maxLength={HEADLINE_MAX} required /></label>
      <label>{lead ? 'Story details' : 'Message'}<textarea value={form.details} onChange={set('details')} maxLength={DETAILS_MAX} rows={6} required /></label>
      <label>{lead ? 'Link or source (optional)' : 'Link (optional)'}<input value={form.link} onChange={set('link')} maxLength={1000} inputMode="url" placeholder="https://" autoCapitalize="none" /></label>
      <div className={styles.file}>
        <label>Photo or video (optional)<input type="file" ref={picker} accept={Object.keys(SOCIAL_UPLOAD_TYPES).join(',')} onChange={choose} /></label>
        {file ? <button type="button" className={styles.secondary} onClick={removeFile}>Remove file</button> : null}
        <small>Photos up to 25 MB, videos up to 250 MB. We remove the location saved inside photos and videos.{anonymous ? ' What a video shows or says can still tell people where and when it was filmed.' : ''}</small>
      </div>
      <div className={styles.trap} aria-hidden="true"><label>Company<input value={form.company} onChange={set('company')} tabIndex={-1} autoComplete="off" /></label></div>
      {error ? <div className={styles.error} role="alert" tabIndex={-1} ref={status}>{error}</div> : null}
      <button type="submit" className={styles.primary} disabled={Boolean(progress)}>{progress || (lead ? 'Send tip' : 'Send message')}</button>
    </form>}
  </div>;
}
