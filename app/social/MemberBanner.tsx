'use client';

import { type CSSProperties, type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { initialsOf, placePicture, shownMode, type Frame, type LookBackground, type LookMode, type LookPicture, type ProfileLook } from '@/lib/profile-look';
import CinematicHeader, { nameLines, type CinematicHeaderProps } from './CinematicHeader';
import css from './MemberBanner.module.css';

/* A member's banner in the mode they chose. Portrait: their photo across the banner. Cover: a wide image with their
   picture in a circle. Signature: a background with their initials. It fills CinematicHeader and knows nothing about
   executive identities. */

export function Background({ name, initials }: { name: LookBackground; initials: string }) {
  const id = useId();
  return <span className={`${css.background} ${css[name]}`} aria-hidden="true">
    {name === 'monogram' ? <svg className={css.pattern}><defs><pattern id={id} width="74" height="62" patternUnits="userSpaceOnUse" patternTransform="rotate(-18)"><text x="8" y="26">{initials}</text><text x="45" y="57">{initials}</text></pattern></defs><rect width="100%" height="100%" fill={`url(#${id})`} /></svg> : null}
  </span>;
}

/** Width and height of a photo whose size was not recorded; 'broken' when it does not load. */
function usePictureSize(picture: LookPicture | null) {
  const [found, setFound] = useState<{ url: string; size: { width: number; height: number } | 'broken' } | null>(null);
  // Any of its files tells whether it loads, so with the size already known the smallest one does.
  const url = (picture?.width && picture.sizes[0]?.url) || picture?.url || '';
  useEffect(() => {
    if (!url) return;
    let current = true;
    const image = new Image();
    image.onload = () => { if (current) setFound({ url, size: image.naturalWidth ? { width: image.naturalWidth, height: image.naturalHeight } : 'broken' }); };
    image.onerror = () => { if (current) setFound({ url, size: 'broken' }); };
    image.src = url;
    return () => { current = false; };
  }, [url]);
  const loaded = found?.url === url ? found.size : null;
  if (loaded === 'broken') return loaded;
  return picture?.width ? { width: picture.width, height: picture.height } : loaded;
}

/** The look with broken photos left out and missing sizes filled in. `ready` is false while a size is still unknown. */
export function useMeasuredLook(look: ProfileLook) {
  const picture = usePictureSize(look.picture), cover = usePictureSize(look.cover_picture);
  const measured = (photo: LookPicture | null, size: typeof picture) => photo && size !== 'broken' ? { ...photo, ...(size || {}) } : null;
  return { look: { ...look, picture: measured(look.picture, picture), cover_picture: measured(look.cover_picture, cover) }, ready: (!look.picture || picture !== null) && (!look.cover_picture || cover !== null) };
}

function Photo({ picture, frame, mode }: { picture: LookPicture; frame: Frame & { whole?: boolean }; mode: 'portrait' | 'cover' }) {
  const stage = useRef<HTMLSpanElement>(null);
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  useEffect(() => {
    const element = stage.current!;
    const watch = new ResizeObserver(() => setSize({ width: element.clientWidth, height: element.clientHeight }));
    watch.observe(element);
    return () => watch.disconnect();
  }, []);
  const place = size && size.width && picture.width ? placePicture(size, picture, frame, mode) : null;
  const px = (box: { left: number; top: number; width: number; height: number }): CSSProperties => ({ left: box.left, top: box.top, width: box.width, height: box.height });
  const narrow = Boolean(place && size && place.box.width < size.width - 1), short = Boolean(place && size && place.box.height < size.height - 1);
  const smallest = picture.sizes[0]?.url || picture.url;
  return <span className={`${css.photo} ${frame.whole ? css.clear : ''}`} ref={stage}>
    {place ? <>
      {/* The rest of the banner is filled with the same photo, out of focus. A whole logo or artwork keeps the plain background. */}
      {(narrow || short) && !frame.whole ? <img className={css.soft} src={smallest} alt="" draggable={false} /> : null}
      <span className={`${css.box} ${frame.whole ? '' : `${narrow ? mode === 'portrait' ? css.fadeLeft : css.fadeSides : ''} ${short ? css.fadeEnd : ''}`}`} style={px(place.box)}>
        <img src={picture.url} srcSet={picture.sizes.length ? picture.sizes.map(entry => `${entry.url} ${entry.width}w`).join(', ') : undefined} sizes={picture.sizes.length ? `${Math.ceil(place.image.width)}px` : undefined}
          alt="" fetchPriority="high" draggable={false} style={px(place.image)} />
      </span>
    </> : null}
  </span>;
}

/** Everything behind the text. */
export function Backdrop({ look, mode, name }: { look: ProfileLook; mode: LookMode; name: string }) {
  const initials = initialsOf(look, name);
  const picture = mode === 'portrait' ? look.picture : mode === 'cover' ? look.cover_picture : null;
  return <>
    <Background name={look.background} initials={initials} />
    {picture ? <Photo picture={picture} frame={mode === 'portrait' ? look.portrait : look.cover} mode={mode === 'portrait' ? 'portrait' : 'cover'} /> : null}
    {mode === 'signature' ? <span className={`${css.initials} ${css[look.background]}`} data-count={Array.from(initials).length} data-behind={nameLines(name).some(line => line.length > 17) || undefined}>{initials}</span> : null}
  </>;
}

function Circle({ look, square, name, handle, story }: { look: ProfileLook; square?: string; name: string; handle: string; story: { unseen: boolean; onOpen: () => void } | null }) {
  const picture = look.picture;
  // A small picture gets a smaller circle: it is never stretched.
  const inside = picture ? <img src={square || picture.url} alt="" draggable={false} /> : <span className={`${css.circleInitials} ${css[look.background]}`}>{initialsOf(look, name)}</span>;
  // A photo with recorded sizes comes with its own 512 pixel square; the size recorded is that of the full photo.
  const side = picture?.width ? Math.min(512, picture.width, picture.height) : undefined;
  const style = { '--side': side ? `${side}px` : '999px' } as CSSProperties;
  return story
    ? <button type="button" className={`${css.circle} ${css.story} ${story.unseen ? '' : css.seen}`} style={style} onClick={story.onOpen} aria-label={`View @${handle}'s story`}>{inside}</button>
    : <span className={css.circle} style={style} role="img" aria-label={`@${handle}'s profile picture`}>{inside}</span>;
}

type BannerProps = Omit<CinematicHeaderProps, 'portrait' | 'backdrop' | 'band' | 'circle' | 'eyebrow'> & {
  look: ProfileLook;
  /** The square cut from a picture that is not saved yet. */
  circlePicture?: string;
  /** The story of this member, if there is one to watch. */
  story: { unseen: boolean; onOpen: () => void } | null;
  /** The way into the story where the banner has no circle. */
  storyButton: ReactNode;
};

export default function MemberBanner({ look: chosen, circlePicture, story, storyButton, ...header }: BannerProps) {
  const { look, ready } = useMeasuredLook(chosen);
  const mode = shownMode(look);
  // Until the size of an older photo is known, only the background shows, so nothing jumps.
  return <CinematicHeader {...header} band={ready && mode === 'cover'} tall={Boolean(look.cover_picture && look.cover.whole)}
    backdrop={ready ? <Backdrop look={look} mode={mode} name={header.name} /> : <Background name={look.background} initials="" />}
    circle={ready && mode === 'cover' ? <Circle look={look} square={circlePicture} name={header.name} handle={header.handle} story={story} /> : null}
    eyebrow={story && mode !== 'cover' ? storyButton : null} />;
}
