'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useSirSession } from '../_sir/session';
import LegalLinks from '../_sir/LegalLinks';
import { SiteFooter, SiteHeader, SiteNav } from '../_sir/SiteShell';
import styles from './SocialProfileSetup.module.css';

type SetupStep = 'profile_picture' | 'bio' | 'privacy' | 'interests' | 'people' | 'complete';
type SetupUser = { id: number; name: string; handle: string; avatar_url: string; bio: string; website_url: string; pronouns: string; is_private: boolean; interests: string[] };
type SetupState = { step: SetupStep; completed: boolean; minor: boolean; user: SetupUser };
type SuggestedPerson = { id: number; name: string; handle: string; avatar_url: string; bio: string; following: boolean; requested: boolean; is_private: boolean; followers: number };

const CROP_SIZE = 280;
const INTERESTS = ['Music', 'Tech', 'Faith', 'Business', 'Fashion', 'Fitness', 'Film', 'Food', 'Culture', 'Travel', 'Wellness', 'Sports'];
const STEP_ORDER: SetupStep[] = ['profile_picture', 'bio', 'privacy', 'interests', 'people'];

function messageFrom(body: unknown, fallback: string) {
  const value = body as { detail?: string; error?: string; message?: string } | null;
  return value?.detail || value?.error || value?.message || fallback;
}

function initials(name: string) {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map(part => part[0]).join('').toUpperCase() || 'S';
}

function clamp(value: number, minimum: number, maximum: number) {
  return Math.min(maximum, Math.max(minimum, value));
}

export default function SocialProfileSetupWizard({ returnTo }: { returnTo: string }) {
  const router = useRouter();
  const session = useSirSession();
  const [state, setState] = useState<SetupState | null>(null);
  const [step, setStep] = useState<SetupStep>('profile_picture');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [bio, setBio] = useState('');
  const [pronouns, setPronouns] = useState('');
  const [website, setWebsite] = useState('');
  const [isPrivate, setIsPrivate] = useState(false);
  const [interests, setInterests] = useState<string[]>([]);
  const [people, setPeople] = useState<SuggestedPerson[]>([]);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [imageUrl, setImageUrl] = useState('');
  const [imageSize, setImageSize] = useState<{ width: number; height: number } | null>(null);
  const [zoom, setZoom] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [shareAvatar, setShareAvatar] = useState(false);
  const drag = useRef<{ pointerId: number; x: number; y: number; offsetX: number; offsetY: number } | null>(null);

  useEffect(() => {
    let cancelled = false;
    void fetch('/api/auth/onboarding', { credentials: 'include', cache: 'no-store' })
      .then(async response => {
        const body = await response.json().catch(() => null);
        if (!response.ok) throw new Error(messageFrom(body, `Profile setup could not load (${response.status}).`));
        return body as SetupState;
      })
      .then(body => {
        if (cancelled) return;
        setState(body);
        setStep(body.step);
        setBio(body.user.bio || '');
        setPronouns(body.user.pronouns || '');
        setWebsite(body.user.website_url || '');
        setIsPrivate(Boolean(body.user.is_private));
        setInterests(body.user.interests || []);
      })
      .catch(cause => { if (!cancelled) setError(cause instanceof Error ? cause.message : 'Profile setup could not load.'); });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (state?.completed || step === 'complete') router.replace(returnTo);
  }, [returnTo, router, state?.completed, step]);

  useEffect(() => () => { if (imageUrl.startsWith('blob:')) URL.revokeObjectURL(imageUrl); }, [imageUrl]);

  useEffect(() => {
    if (step !== 'people') return;
    let cancelled = false;
    const query = encodeURIComponent(interests.join(','));
    void fetch(`/api/users/suggested?interests=${query}`, { credentials: 'include', cache: 'no-store' })
      .then(async response => {
        const body = await response.json().catch(() => []);
        if (!response.ok) throw new Error(messageFrom(body, 'Starter accounts could not load.'));
        return body as SuggestedPerson[];
      })
      .then(body => { if (!cancelled) setPeople(Array.isArray(body) ? body : []); })
      .catch(cause => { if (!cancelled) setError(cause instanceof Error ? cause.message : 'Starter accounts could not load.'); });
    return () => { cancelled = true; };
  }, [interests, step]);

  const stepIndex = Math.max(0, STEP_ORDER.indexOf(step));
  const baseScale = imageSize ? Math.max(CROP_SIZE / imageSize.width, CROP_SIZE / imageSize.height) : 1;
  const displayWidth = imageSize ? imageSize.width * baseScale : CROP_SIZE;
  const displayHeight = imageSize ? imageSize.height * baseScale : CROP_SIZE;

  const previewStyle = useMemo(() => ({
    width: displayWidth,
    height: displayHeight,
    transform: `translate(-50%, -50%) translate(${offset.x}px, ${offset.y}px) scale(${zoom})`
  }), [displayHeight, displayWidth, offset.x, offset.y, zoom]);

  async function readResponse(response: Response, fallback: string) {
    const body = await response.json().catch(() => null);
    if (!response.ok) throw new Error(messageFrom(body, `${fallback} (${response.status}).`));
    return body as SetupState;
  }

  async function saveStep(nextStep: SetupStep, payload: Record<string, unknown> = {}) {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const response = await fetch('/api/auth/onboarding', { method: 'PATCH', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ step: nextStep, ...payload }) });
      const body = await readResponse(response, 'Profile setup could not be saved');
      setState(body);
      setStep(body.step);
      setMessage('Saved.');
      return body;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Profile setup could not be saved.');
      return null;
    } finally {
      setBusy(false);
    }
  }

  function chooseFile(file: File | null) {
    setError('');
    if (!file) return;
    if (!/^image\/(png|jpe?g|webp)$/.test(file.type) || file.size > 2_500_000) {
      setError('Choose a PNG, JPG, or WEBP image up to 2.5 MB.');
      return;
    }
    if (imageUrl.startsWith('blob:')) URL.revokeObjectURL(imageUrl);
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => setImageSize({ width: image.naturalWidth, height: image.naturalHeight });
    image.src = url;
    setSelectedFile(file);
    setImageUrl(url);
    setZoom(1);
    setOffset({ x: 0, y: 0 });
  }

  function boundedOffset(x: number, y: number, nextZoom = zoom) {
    const width = displayWidth * nextZoom;
    const height = displayHeight * nextZoom;
    return { x: clamp(x, -Math.max(0, (width - CROP_SIZE) / 2), Math.max(0, (width - CROP_SIZE) / 2)), y: clamp(y, -Math.max(0, (height - CROP_SIZE) / 2), Math.max(0, (height - CROP_SIZE) / 2)) };
  }

  function startDrag(event: React.PointerEvent<HTMLDivElement>) {
    if (!imageUrl) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, offsetX: offset.x, offsetY: offset.y };
  }

  function moveDrag(event: React.PointerEvent<HTMLDivElement>) {
    if (!drag.current || drag.current.pointerId !== event.pointerId) return;
    setOffset(boundedOffset(drag.current.offsetX + event.clientX - drag.current.x, drag.current.offsetY + event.clientY - drag.current.y));
  }

  function endDrag(event: React.PointerEvent<HTMLDivElement>) {
    if (drag.current?.pointerId === event.pointerId) drag.current = null;
  }

  async function croppedAvatar() {
    if (!imageUrl || !imageSize || !selectedFile) return null;
    const image = new Image();
    image.src = imageUrl;
    await new Promise<void>((resolve, reject) => { image.onload = () => resolve(); image.onerror = () => reject(new Error('The selected image could not be read.')); });
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 512;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Image crop is unavailable in this browser.');
    const sourceSize = Math.min(imageSize.width, imageSize.height) / zoom;
    const centerX = imageSize.width / 2 - offset.x / (baseScale * zoom);
    const centerY = imageSize.height / 2 - offset.y / (baseScale * zoom);
    const sx = clamp(centerX - sourceSize / 2, 0, imageSize.width - sourceSize);
    const sy = clamp(centerY - sourceSize / 2, 0, imageSize.height - sourceSize);
    context.drawImage(image, sx, sy, sourceSize, sourceSize, 0, 0, 512, 512);
    return await new Promise<Blob>((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('The cropped image could not be created.')), 'image/webp', .9));
  }

  async function saveProfilePicture() {
    if (!selectedFile) return saveStep('profile_picture');
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const blob = await croppedAvatar();
      if (!blob) throw new Error('Choose a profile picture first.');
      const form = new FormData();
      form.set('file', new File([blob], 'profile-avatar.webp', { type: 'image/webp' }));
      const upload = await fetch('/api/users/me/avatar', { method: 'POST', credentials: 'include', body: form });
      const uploadBody = await upload.json().catch(() => null) as { avatar_url?: string; media_id?: string } | null;
      if (!upload.ok) throw new Error(messageFrom(uploadBody, `Profile picture upload failed (${upload.status}).`));
      if (shareAvatar && uploadBody?.media_id) {
        const post = await fetch('/api/social/posts', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title: 'My new profile picture', body: 'I just joined SIR. NETWORK.', format: 'photo', media: [uploadBody.media_id], visibility: 'public', state: 'published' }) });
        if (!post.ok) throw new Error(messageFrom(await post.json().catch(() => null), `Profile picture post failed (${post.status}).`));
      }
      const response = await fetch('/api/auth/onboarding', { method: 'PATCH', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ step: 'profile_picture' }) });
      const body = await readResponse(response, 'Profile setup could not be saved');
      setState(body);
      setStep(body.step);
      setMessage(shareAvatar ? 'Profile picture saved and shared.' : 'Profile picture saved.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Profile picture could not be saved.');
    } finally {
      setBusy(false);
    }
  }

  async function togglePerson(person: SuggestedPerson) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const active = !(person.following || person.requested);
      const response = await fetch(`/api/social/accounts/${person.id}/follow`, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ active }) });
      const body = await response.json().catch(() => null) as { following?: boolean; requested?: boolean; detail?: string } | null;
      if (!response.ok) throw new Error(messageFrom(body, `Follow update failed (${response.status}).`));
      setPeople(current => current.map(item => item.id === person.id ? { ...item, following: body?.following === true, requested: body?.requested === true } : item));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Follow update failed.');
    } finally {
      setBusy(false);
    }
  }

  if (!state) {
    return <div className={styles.page}><SiteHeader session={session} returnTo={returnTo} /><main className={styles.main} id="main"><section className={styles.panel}><span className={styles.eyebrow}>PROFILE SETUP</span><h1>Loading your next step<span className="sir-dot">.</span></h1><p>Preparing your profile choices.</p>{error ? <p className={styles.error} role="alert">{error}</p> : null}</section></main><SiteNav active="you" session={session} returnTo={returnTo} /></div>;
  }

  const headerCopy = step === 'profile_picture' ? ['Add a profile picture.', 'Crop it, zoom it, and decide whether it should be your first post.']
    : step === 'bio' ? ['Tell people who you are.', 'A few details make your profile feel like yours.']
    : step === 'privacy' ? ['Choose your audience.', 'You can change this later in profile settings.']
    : step === 'interests' ? ['Shape your feed.', 'Pick at least three interests so we can tune Discover.']
    : ['Find your people.', 'Follow a starter account or continue straight to your home feed.'];

  return (
    <div className={styles.page}>
      <SiteHeader session={session} returnTo={returnTo} />
      <main className={styles.main} id="main" tabIndex={-1}>
        <div className={styles.shell}>
          <div className={styles.topline}><span> SIR. NETWORK / PROFILE SETUP</span><Link href={returnTo}>Skip to SIR. NETWORK</Link></div>
          <section className={styles.layout} aria-labelledby="setup-title">
            <aside className={styles.intro}><span className={styles.eyebrow}>ONE ACCOUNT / YOUR SPACE</span><h1 id="setup-title">Make it<br />yours<span className="sir-dot">.</span></h1><p>Welcome, {state.user.name}. Your choices are saved as you go.</p><div className={styles.identity}><span className={styles.avatar}>{state.user.avatar_url ? <img src={state.user.avatar_url} alt="" /> : initials(state.user.name)}</span><span><strong>{state.user.name}</strong><small>@{state.user.handle}</small></span></div></aside>
            <section className={styles.panel} aria-live="polite">
              <ol className={styles.stepper} aria-label="Profile setup progress">{STEP_ORDER.map((item, index) => <li key={item} className={index <= stepIndex ? styles.stepActive : styles.step}><span>{index + 1}</span><small>{item === 'profile_picture' ? 'Photo' : item === 'bio' ? 'About' : item === 'privacy' ? 'Privacy' : item === 'interests' ? 'Topics' : 'People'}</small></li>)}</ol>
              <span className={styles.eyebrow}>PROFILE SETUP / STEP {stepIndex + 1} OF {STEP_ORDER.length}</span>
              <h2>{headerCopy[0]}<span className="sir-dot">.</span></h2><p className={styles.copy}>{headerCopy[1]}</p>
              {message ? <p className={styles.success} role="status">{message}</p> : null}
              {error ? <p className={styles.error} role="alert">{error}</p> : null}

              {step === 'profile_picture' ? <div className={styles.content}><div className={styles.cropStage} onPointerDown={startDrag} onPointerMove={moveDrag} onPointerUp={endDrag} onPointerCancel={endDrag} role="application" aria-label="Profile picture crop area">{imageUrl ? <img className={styles.cropImage} src={imageUrl} alt="Crop preview" style={previewStyle} draggable={false} /> : <div className={styles.cropEmpty}>Choose an image<br /><small>PNG, JPG, or WEBP · 2.5 MB max</small></div>}<span className={styles.cropMask} aria-hidden="true" /></div><label className={styles.fileButton}>Choose image<input type="file" accept="image/png,image/jpeg,image/webp" onChange={event => chooseFile(event.target.files?.[0] || null)} /></label>{imageUrl ? <label className={styles.range}>Zoom <input type="range" min="1" max="2.5" step=".05" value={zoom} onChange={event => { const next = Number(event.target.value); setZoom(next); setOffset(boundedOffset(offset.x, offset.y, next)); }} /><span>{zoom.toFixed(1)}×</span></label> : null}<label className={styles.check}><input type="checkbox" checked={shareAvatar} onChange={event => setShareAvatar(event.target.checked)} /><span>Share this as my first feed post.</span></label><div className={styles.actions}><button className={styles.primary} type="button" onClick={() => void saveProfilePicture()} disabled={busy}>{busy ? 'Saving…' : 'Save and continue'}</button><button className={styles.secondary} type="button" onClick={() => void saveStep('profile_picture')} disabled={busy}>Skip</button></div><p className={styles.hint}>Drag the image inside the circle to reposition it.</p></div> : null}

              {step === 'bio' ? <div className={styles.content}><label>Bio<textarea value={bio} onChange={event => setBio(event.target.value.slice(0, 150))} maxLength={150} placeholder="What should people know about you?" /><span className={styles.counter}>{bio.length}/150</span></label><label>Pronouns <span className={styles.optional}>optional</span><select value={pronouns} onChange={event => setPronouns(event.target.value)}><option value="">Prefer not to say</option><option>she/her</option><option>he/him</option><option>they/them</option><option>she/they</option><option>he/they</option></select></label><label>Website or social link <span className={styles.optional}>optional</span><input type="url" value={website} onChange={event => setWebsite(event.target.value)} placeholder="https://" /></label><div className={styles.actions}><button className={styles.primary} type="button" onClick={() => void saveStep('bio', { bio, pronouns, website_url: website })} disabled={busy}>Continue</button></div></div> : null}

              {step === 'privacy' ? <div className={styles.content}><div className={styles.radioCards} role="radiogroup" aria-label="Account privacy"><button type="button" className={`${styles.radioCard} ${!isPrivate ? styles.radioActive : ''}`} onClick={() => setIsPrivate(false)} aria-pressed={!isPrivate} disabled={state.minor}><span className={styles.radioDot} /><strong>Public Account</strong><small>Anyone can see your posts, reels, and followers.</small></button><button type="button" className={`${styles.radioCard} ${isPrivate ? styles.radioActive : ''}`} onClick={() => setIsPrivate(true)} aria-pressed={isPrivate}><span className={styles.radioDot} /><strong>Private Account</strong><small>Only approved followers can see your content.</small></button></div>{state.minor ? <p className={styles.hint}>Private is required for accounts under 18.</p> : null}<div className={styles.actions}><button className={styles.primary} type="button" onClick={() => void saveStep('privacy', { is_private: isPrivate })} disabled={busy}>Continue</button></div></div> : null}

              {step === 'interests' ? <div className={styles.content}><div className={styles.interestGrid}>{INTERESTS.map(item => <button key={item} type="button" className={`${styles.interest} ${interests.includes(item) ? styles.interestActive : ''}`} onClick={() => setInterests(current => current.includes(item) ? current.filter(value => value !== item) : [...current, item])} aria-pressed={interests.includes(item)}>{item}</button>)}</div><p className={interests.length >= 3 ? styles.success : styles.hint}>{interests.length} selected · choose at least 3</p><div className={styles.actions}><button className={styles.primary} type="button" onClick={() => void saveStep('interests', { interests })} disabled={busy || interests.length < 3}>Continue</button></div></div> : null}

              {step === 'people' ? <div className={styles.content}><div className={styles.people}>{people.map(person => { const followed = person.following || person.requested; return <article className={styles.person} key={person.id}><span className={styles.personAvatar}>{person.avatar_url ? <img src={person.avatar_url} alt="" /> : initials(person.name)}</span><span className={styles.personCopy}><strong>{person.name}</strong><small>@{person.handle} · {person.followers.toLocaleString()} followers</small><p>{person.bio || 'A new voice on SIR. NETWORK.'}</p></span><button className={`${styles.follow} ${followed ? styles.followed : ''}`} type="button" onClick={() => void togglePerson(person)} disabled={busy} aria-pressed={followed}>{person.following ? 'Following' : person.requested ? 'Requested' : 'Follow'}</button></article>; })}</div>{!people.length ? <p className={styles.hint}>No starter accounts matched yet. You can continue and discover people from your feed.</p> : null}<div className={styles.actions}><button className={styles.primary} type="button" onClick={() => void saveStep('complete')} disabled={busy}>Enter SIR. NETWORK</button></div><p className={styles.hint}>Following an account is optional. You can update your choices anytime.</p></div> : null}
            </section>
          </section>
        </div>
        <LegalLinks newTab />
        <SiteFooter />
      </main>
      <SiteNav active="you" session={session} returnTo={returnTo} />
    </div>
  );
}
