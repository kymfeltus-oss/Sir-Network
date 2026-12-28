'use client';

import { type ChangeEvent, type CSSProperties, type ReactNode, useEffect, useRef, useState } from 'react';
import { BACKGROUNDS, LOOK_MODES, MAX_ZOOM, cleanInitials, initialsOf, shownMode, type Frame, type LookChoices, type LookMode, type LookPicture, type ProfileLook } from '@/lib/profile-look';
import { Background, Backdrop, useMeasuredLook } from './MemberBanner';
import { PICTURE_TYPES, centered, loadPicture, previewUrl, squarePicture, uploadPicture, type CircleCut, type LoadedPicture } from './profilePicture';
import { post } from './socialApi';
import css from './ProfileLookEditor.module.css';

/* Choosing how the banner looks. Everything stays in this draft, shown live in the banner, until the profile is saved. */

type NewPicture = { source: LoadedPicture; cut: CircleCut; square: Blob; squareUrl: string };
export type LookDraft = {
  choices: LookChoices;
  /** undefined: unchanged. null: removed. */
  picture?: NewPicture | null;
  /** A new photo, the profile picture ('picture') or the cover they already have. Visitors see it only with `show`, which
      always takes a press of its own. */
  cover?: { image: LoadedPicture | 'picture' | { saved: LookPicture }; show: boolean } | null;
};

const fresh = (source: LoadedPicture): LookPicture => ({ url: source.url, width: source.width, height: source.height, sizes: [] });

/** The look as visitors will see it once the draft is saved, and as `hidden_cover` a cover only the member will see. */
export function draftedLook(saved: ProfileLook, draft: LookDraft): ProfileLook {
  const picture = draft.picture === undefined ? saved.picture : draft.picture ? fresh(draft.picture.source) : null;
  if (draft.cover === undefined) return { ...draft.choices, picture, cover_picture: saved.cover_picture, hidden_cover: saved.hidden_cover };
  if (!draft.cover) return { ...draft.choices, picture, cover_picture: null };
  const { image, show } = draft.cover;
  const cover = image === 'picture' ? (draft.picture === null ? saved.picture : picture) : 'saved' in image ? image.saved : fresh(image);
  return { ...draft.choices, picture, cover_picture: show ? cover : null, ...(cover && !show ? { hidden_cover: cover } : {}) };
}

/** Sends the draft: new photos first, then the choices. */
export async function saveLook(draft: LookDraft) {
  if (draft.picture) await uploadPicture('avatar', draft.picture.source, draft.picture.square);
  let cover = {};
  if (draft.cover === null) cover = { cover: null };
  else if (draft.cover) {
    const { image, show } = draft.cover;
    if (image === 'picture') cover = { cover: 'picture', show_cover: show };
    else if ('saved' in image) cover = { show_cover: show ? image.saved.url : false };
    else await uploadPicture('cover', image, undefined, show);
  }
  return post<{ avatar: string; look: ProfileLook }>('/api/social/profile/look', { choices: draft.choices, ...(draft.picture === null ? { picture: null } : {}), ...cover }, 'PUT');
}

const modes: Record<LookMode, [string, string]> = {
  portrait: ['Portrait', 'Your photo across the whole banner.'],
  cover: ['Cover', 'A wide image, with your picture in a circle. Good for pets, logos, art and places.'],
  signature: ['Signature', 'Your initials on a premium background. No photo needed.']
};

function Range({ label, value, min = 0, max = 100, step = 1, onChange }: { label: string; value: number; min?: number; max?: number; step?: number; onChange: (value: number) => void }) {
  return <label className={css.range}><span>{label}</span><input type="range" min={min} max={max} step={step} value={value} onChange={event => onChange(Number(event.target.value))} /></label>;
}
function FrameControls({ frame, onChange }: { frame: Frame; onChange: (frame: Partial<Frame>) => void }) {
  return <div className={css.ranges}>
    <Range label="Zoom" min={1} max={MAX_ZOOM} step={.02} value={frame.zoom} onChange={zoom => onChange({ zoom })} />
    <Range label="Left or right" value={frame.x} onChange={x => onChange({ x })} />
    <Range label="Up or down" value={frame.y} onChange={y => onChange({ y })} />
  </div>;
}
/** The banner's picture area at the size of a phone or a computer, drawn small. */
function Shape({ label, width, height, scale, unit, children }: { label: string; width: number; height: number; scale: number; unit: number; children: ReactNode }) {
  return <figure><div className={css.shape} style={{ width: width * scale, height: height * scale }} aria-hidden="true"><div style={{ width, height, transform: `scale(${scale})`, '--u': `${unit}px` } as CSSProperties}>{children}</div></div><figcaption>{label}</figcaption></figure>;
}

export default function ProfileLookEditor({ saved, draft, name, busy, executive, onChange, onError }: { saved: ProfileLook; draft: LookDraft; name: string; busy: boolean; executive: boolean; onChange: (change: (draft: LookDraft) => LookDraft) => void; onError: (text: string) => void }) {
  const [preparing, setPreparing] = useState(false);
  const { look } = useMeasuredLook(draftedLook(saved, draft));
  const mode = shownMode(look), choices = draft.choices, chosen = choices.mode ?? mode;
  const choose = (change: Partial<LookChoices>) => onChange(current => ({ ...current, choices: { ...current.choices, ...change } }));
  const initials = initialsOf(choices, name);
  /** Another cover starts hidden, so that putting it in place of a shown one never publishes it by itself. */
  const newCover = (image: LoadedPicture | 'picture') => onChange(current => ({ ...current, cover: { image, show: false }, choices: { ...current.choices, cover: { x: 50, y: 50, zoom: 1, whole: false } } }));

  const pick = (kind: 'picture' | 'cover') => async (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.target, file = input.files?.[0];
    if (!file) return;
    setPreparing(true);
    try {
      const source = await loadPicture(file);
      if (kind === 'cover') newCover(source);
      else {
        const square = await squarePicture(source), squareUrl = await previewUrl(square);
        onChange(current => ({ ...current, picture: { source, cut: centered, square, squareUrl }, choices: { ...current.choices, portrait: { x: 50, y: 30, zoom: 1 } } }));
      }
    } catch (cause) { onError(cause instanceof Error ? cause.message : 'This picture could not be used.'); } finally { setPreparing(false); input.value = ''; }
  };

  // The square is cut again a moment after the circle's controls stop moving.
  const added = draft.picture || null, cut = added?.cut, source = added?.source, made = useRef(cut);
  useEffect(() => {
    if (!cut || !source || cut === centered || made.current === cut) return;
    const timer = setTimeout(() => {
      made.current = cut;
      squarePicture(source, cut).then(async square => ({ square, squareUrl: await previewUrl(square) })).then(done => onChange(current => current.picture && current.picture.cut === cut ? { ...current, picture: { ...current.picture, ...done } } : current)).catch(() => onError('The picture could not be cut. Try again.'));
    }, 120);
    return () => clearTimeout(timer);
  }, [cut, source]); // eslint-disable-line react-hooks/exhaustive-deps
  const setCut = (change: Partial<CircleCut>) => onChange(current => current.picture ? { ...current, picture: { ...current.picture, cut: { ...current.picture.cut, ...change } } } : current);

  const circle = draft.picture === undefined ? saved.picture?.url : draft.picture?.squareUrl;
  // A cover that is new, hidden, from before covers were shown, or saved in the Account Center: theirs alone until they show it.
  const hidden = draftedLook(saved, draft).hidden_cover, isNew = Boolean(draft.cover) && !(typeof draft.cover!.image === 'object' && 'saved' in draft.cover!.image);
  const showCover = (show: boolean) => onChange(current => {
    const kept = saved.cover_picture || saved.hidden_cover, image = current.cover?.image ?? (kept ? { saved: kept } : null);
    return image ? { ...current, cover: { image, show }, choices: show ? { ...current.choices, mode: 'cover' } : current.choices } : current;
  });
  const photo = mode === 'portrait' ? look.picture : mode === 'cover' ? look.cover_picture : null;
  const frame = mode === 'portrait' ? choices.portrait : choices.cover;
  const setFrame = (change: Partial<LookChoices['cover']>) => choose(mode === 'portrait' ? { portrait: { ...choices.portrait, ...change } } : { cover: { ...choices.cover, ...change } });
  const height = mode === 'cover' ? [choices.cover.whole ? 248 : 187, 343] : [341, 518];

  return <div className={css.editor}>
    {executive ? <p className={css.note}>Your published executive profile keeps its own portrait and style. The banner choices here are for the profile members have. Your profile picture is used everywhere.</p> : null}
    <fieldset><legend>Pictures</legend>
      <div className={css.pictures}>
        <div className={css.row}>
          <span className={css.thumb}>{circle ? <img src={circle} alt="Your profile picture" /> : <span>{initials}</span>}</span>
          <div><b>Profile picture</b><div className={css.buttons}>
            <label className={css.button}>{circle ? 'Replace' : 'Choose'}<input type="file" accept={PICTURE_TYPES} aria-label="Choose a profile picture" onChange={pick('picture')} disabled={busy || preparing} /></label>
            {circle ? <button type="button" className={css.button} aria-label="Remove profile picture" onClick={() => onChange(current => ({ ...current, picture: null }))} disabled={busy}>Remove</button> : null}
          </div></div>
        </div>
        {added ? <div className={css.adjust}>
          <label className={css.check}><input type="checkbox" checked={added.cut.whole} onChange={event => setCut({ whole: event.target.checked })} /> Fit the whole picture in the circle (good for logos)</label>
          {added.cut.whole ? null : <FrameControls frame={added.cut} onChange={setCut} />}
        </div> : null}
        <div className={css.row}>
          <span className={`${css.thumb} ${css.wide}`}>{look.cover_picture ? <img src={look.cover_picture.sizes[0]?.url || look.cover_picture.url} alt="Your cover image" /> : <Background name={choices.background} initials={initials} />}</span>
          <div><b>Cover image</b><div className={css.buttons}>
            <label className={css.button}>{look.cover_picture ? 'Replace' : 'Choose'}<input type="file" accept={PICTURE_TYPES} aria-label="Choose a cover image" onChange={pick('cover')} disabled={busy || preparing} /></label>
            {look.picture && draft.cover?.image !== 'picture' ? <button type="button" className={css.button} onClick={() => newCover('picture')} disabled={busy}>Use my profile picture</button> : null}
            {look.cover_picture ? <button type="button" className={css.button} aria-label="Hide cover image from my profile" onClick={() => showCover(false)} disabled={busy}>Hide from my profile</button> : null}
            {look.cover_picture ? <button type="button" className={css.button} aria-label="Remove cover image" onClick={() => onChange(current => ({ ...current, cover: null }))} disabled={busy}>Remove</button> : null}
          </div></div>
        </div>
        {hidden ? <div className={css.row}>
          <span className={`${css.thumb} ${css.wide}`}><img src={hidden.sizes[0]?.url || hidden.url} alt="Your cover, which only you can see" /></span>
          <div><b>{isNew ? 'New cover, not shown' : 'Saved cover, not shown'}</b><p className={css.saved}>Only you can see this one.{isNew && saved.cover_picture ? ' If you save now, it replaces the cover on your profile and no cover shows.' : ''}</p><div className={css.buttons}>
            <button type="button" className={css.button} onClick={() => showCover(true)} disabled={busy}>Show on my profile</button>
            {isNew ? <button type="button" className={css.button} aria-label="Discard new cover" onClick={() => onChange(current => ({ ...current, cover: undefined, choices: { ...current.choices, cover: saved.cover } }))} disabled={busy}>Discard</button>
              : <button type="button" className={css.button} aria-label="Remove saved cover" onClick={() => onChange(current => ({ ...current, cover: null }))} disabled={busy}>Remove</button>}
          </div></div>
        </div> : null}
      </div>
      <p className={css.hint} role="status">{preparing ? 'Preparing the picture…' : 'PNG, JPG or WebP, up to 25 MB. Your profile picture and cover never change each other. Once saved, everyone can see your profile picture, and a cover only if you show it, even on a private account.'}</p>
    </fieldset>

    <fieldset><legend>Banner style</legend>
      <div className={css.modes}>{LOOK_MODES.map(key => <label key={key} className={chosen === key ? css.on : ''}><input type="radio" name="look-mode" checked={chosen === key} onChange={() => choose({ mode: key })} /><b>{modes[key][0]}</b><small>{modes[key][1]}</small></label>)}</div>
      {chosen !== mode ? <p className={css.hint} role="status">{chosen === 'portrait' && look.picture ? 'Your picture is too small to fill the banner, so it shows in a circle. Upload a larger one to use Portrait.' : chosen === 'portrait' ? 'Add a profile picture to use Portrait.' : hidden ? 'Show your cover on your profile, or add a profile picture, to use Cover.' : 'Add a cover image or a profile picture to use Cover.'}</p> : null}
    </fieldset>

    {photo ? <fieldset><legend>{mode === 'portrait' ? 'Position your photo' : 'Position your cover'}</legend>
      <div className={css.shapes}>
        <Shape label="Phone" width={390} height={height[0]} scale={.4} unit={390 / 898}><Backdrop look={look} mode={mode} name={name} /></Shape>
        <Shape label="Computer" width={1048} height={height[1]} scale={.2} unit={.66}><Backdrop look={look} mode={mode} name={name} /></Shape>
      </div>
      {mode === 'cover' ? <label className={css.check}><input type="checkbox" checked={choices.cover.whole} onChange={event => setFrame({ whole: event.target.checked })} /> Show the whole image, without cropping</label> : null}
      {mode === 'cover' && choices.cover.whole ? null : <FrameControls frame={frame} onChange={setFrame} />}
    </fieldset> : null}

    <fieldset><legend>Background</legend>
      <div className={css.swatches}>{BACKGROUNDS.map(key => <label key={key} className={choices.background === key ? css.on : ''}><input type="radio" name="look-background" checked={choices.background === key} onChange={() => choose({ background: key })} /><span className={css.swatch}><Background name={key} initials={initials} /></span>{key[0].toUpperCase() + key.slice(1)}</label>)}</div>
      <label className={css.initials}>Initials<input value={choices.initials} placeholder={initialsOf({ initials: '' }, name)} maxLength={6} onChange={event => choose({ initials: cleanInitials(event.target.value) })} autoComplete="off" /></label>
    </fieldset>
  </div>;
}
