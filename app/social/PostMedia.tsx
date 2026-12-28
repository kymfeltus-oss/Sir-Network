'use client';

import { type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import CommunityPoll, { communityPollCopy } from './CommunityPoll';
import { MediaFallback, SafeImage, mediaUrl, postMedia, reducedMotion, type FeedItem, type FeedUser } from './SocialShared';
import { SocialIcon } from './SocialIcons';
import WelcomePost from './WelcomePost';
import css from './Feed.module.css';

// One sound choice for every video in Social: unmuting one keeps the next ones unmuted.
let muted = true;
const soundListeners = new Set<() => void>();
function setMuted(value: boolean) { muted = value; soundListeners.forEach(listener => listener()); }
function useMuted() {
  return useSyncExternalStore(listener => { soundListeners.add(listener); return () => { soundListeners.delete(listener); }; }, () => muted, () => true);
}

/** Single tap (after a short wait, so a double tap never triggers it) and double tap. Drags and buttons are ignored. */
function useTaps(onDouble: () => void, onSingle?: () => void) {
  const down = useRef({ x: 0, y: 0 });
  const last = useRef({ time: 0, x: 0, y: 0 });
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  return {
    onPointerDown: (event: ReactPointerEvent) => { down.current = { x: event.clientX, y: event.clientY }; },
    onPointerUp: (event: ReactPointerEvent) => {
      if ((event.pointerType === 'mouse' && event.button !== 0) || (event.target as HTMLElement).closest('button, a, input, audio')) return;
      if (Math.hypot(event.clientX - down.current.x, event.clientY - down.current.y) > 10) return;
      window.clearTimeout(timer.current);
      const close = Math.hypot(event.clientX - last.current.x, event.clientY - last.current.y) < 40;
      if (event.timeStamp - last.current.time < 300 && close) { last.current.time = 0; onDouble(); return; }
      last.current = { time: event.timeStamp, x: event.clientX, y: event.clientY };
      if (onSingle) timer.current = window.setTimeout(onSingle, 300);
    }
  };
}

/** Double tap only ever likes (never unlikes). Signed-out readers get no burst rather than a surprise redirect. */
function useLikeBurst(enabled: boolean, onLike: () => void) {
  const [burst, setBurst] = useState(0);
  useEffect(() => {
    if (!burst) return;
    const timer = window.setTimeout(() => setBurst(0), 850);
    return () => window.clearTimeout(timer);
  }, [burst]);
  const like = () => { if (!enabled) return; setBurst(value => value + 1); onLike(); };
  return { like, heart: burst ? <span className={css.burst} key={burst} aria-hidden="true"><SocialIcon name="heart" /></span> : null };
}

/** A looping video that plays while on screen. Tap: sound on or off. Double tap: like. */
export function VideoStage({ src, alt, canLike, onLike, className = '', children }: { src: string; alt: string; canLike: boolean; onLike: () => void; className?: string; children?: ReactNode }) {
  const video = useRef<HTMLVideoElement>(null);
  const [failed, setFailed] = useState(false);
  const [paused, setPaused] = useState(true);
  const [shape, setShape] = useState(0);
  const [fills, setFills] = useState(false);
  const isMuted = useMuted();
  const { like, heart } = useLikeBurst(canLike, onLike);

  const play = () => {
    const element = video.current;
    if (!element) return;
    element.play().catch(() => {
      // Browsers refuse sound before the visitor interacts with the page: fall back to silent playback.
      if (element.muted) return;
      setMuted(true);
      element.muted = true;
      element.play().catch(() => undefined);
    });
  };
  const taps = useTaps(like, () => { if (video.current?.paused) play(); else setMuted(!muted); });

  useEffect(() => { setFailed(false); }, [src]);
  useEffect(() => {
    const element = video.current;
    if (!element || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.intersectionRatio < 0.6) element.pause();
      else if (!reducedMotion()) play();
    }, { threshold: [0, 0.6] });
    observer.observe(element);
    return () => observer.disconnect();
  }, [src, failed]); // eslint-disable-line react-hooks/exhaustive-deps

  // Shows the whole video. It fills the space only when that trims a little off the sides, never the top or bottom.
  useEffect(() => {
    const element = video.current;
    if (!element || !shape) return;
    const fit = () => {
      const space = element.clientWidth / Math.max(1, element.clientHeight);
      setFills(space <= shape && space / shape >= 0.85);
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(element);
    return () => observer.disconnect();
  }, [shape, src, failed]);

  return <div className={`${css.stage} ${className}`} style={shape ? { '--shape': Math.min(1.91, Math.max(9 / 16, shape)) } as CSSProperties : undefined} {...taps}>
    {!src || failed ? <MediaFallback label="Video unavailable" /> : <>
      <video ref={video} className={fills ? '' : css.fitContain} src={src} aria-label={alt} muted={isMuted} loop playsInline preload="metadata" onLoadedMetadata={event => setShape(event.currentTarget.videoWidth / event.currentTarget.videoHeight || 0)} onPlay={() => setPaused(false)} onPause={() => setPaused(true)} onError={() => setFailed(true)} />
      {paused ? <button type="button" className={css.playButton} onClick={play} aria-label="Play video"><SocialIcon name="play" /></button> : <button type="button" className={css.pauseButton} onClick={() => video.current?.pause()}>Pause</button>}
      <button type="button" className={css.soundButton} onClick={() => setMuted(!isMuted)} aria-pressed={!isMuted} aria-label={isMuted ? 'Turn sound on' : 'Turn sound off'}><SocialIcon name={isMuted ? 'soundOff' : 'soundOn'} /></button>
    </>}
    {children}
    {heart}
  </div>;
}

function quoteSize(text: string) { return text.length <= 70 ? css.quoteXL : text.length <= 160 ? css.quoteL : css.quoteM; }

/** The post's visual: video, photo, swipeable carousel, Discover poll or typographic quote card. */
export default function PostMedia({ item, me, signInHref, onLike, onVote, eager = false }: { item: FeedItem; me: FeedUser | null; signInHref: string; onLike: () => void; onVote: (choice: number) => void | Promise<void>; eager?: boolean }) {
  const { format, ids } = postMedia(item);
  const handle = item.owner_handle || 'member';
  const title = String(item.title || '');
  const body = String(item.body || '');
  const options = item.social?.options || [];
  const [slide, setSlide] = useState(0);
  const [square, setSquare] = useState(false);
  const carousel = useRef<HTMLDivElement>(null);
  const { like, heart } = useLikeBurst(Boolean(me), onLike);
  const taps = useTaps(like);

  // A Discover poll (lib/discover-poll.ts) shows its branded voting body in place of the media.
  const pollCopy = format === 'poll' && options.length ? communityPollCopy(item.extra) : null;
  if (pollCopy) return <CommunityPoll postId={item.id} copy={pollCopy} question={title} body={body} options={options} votes={options.map((_, index) => Number(item.social?.votes?.[index] || 0))} myVote={item.social?.my_vote ?? null} signedIn={Boolean(me)} signInHref={signInHref} onVote={onVote} />;

  if (item.welcome) return <WelcomePost item={item} taps={taps}>{heart}</WelcomePost>;

  if (ids.length && (format === 'video' || format === 'reel')) return <VideoStage className={`${css.frame} ${css.frameVideo}`} src={mediaUrl(ids[0])} alt={title || `Video from @${handle}`} canLike={Boolean(me)} onLike={onLike} />;

  if (ids.length && format !== 'audio') {
    const go = (index: number) => carousel.current?.scrollTo({ left: index * carousel.current.clientWidth, behavior: reducedMotion() ? 'auto' : 'smooth' });
    // The first photo picks the frame: 1:1 for square and landscape shots, 4:5 for portraits.
    const measure = (image: HTMLImageElement) => setSquare(image.naturalWidth >= image.naturalHeight * 0.95);
    return <>
      <div className={`${css.frame} ${square ? css.frameSquare : ''}`} {...taps}>
        {ids.length > 1 ? <>
          <div className={css.carousel} ref={carousel} onScroll={event => setSlide(Math.round(event.currentTarget.scrollLeft / Math.max(1, event.currentTarget.clientWidth)))} tabIndex={0} role="group" aria-label={`${ids.length} photos, swipe for more`}>
            {ids.map((media, index) => <SafeImage key={media} className={css.slide} src={mediaUrl(media)} alt={`${title || `Post from @${handle}`} (${index + 1} of ${ids.length})`} loading={eager && !index ? undefined : 'lazy'} draggable={false} onLoad={index ? undefined : measure} />)}
          </div>
          <span className={css.slideCount} aria-hidden="true">{slide + 1}/{ids.length}</span>
          {slide > 0 ? <button type="button" className={`${css.slideNav} ${css.slidePrevious}`} onClick={() => go(slide - 1)} aria-label="Previous photo"><SocialIcon name="left" /></button> : null}
          {slide < ids.length - 1 ? <button type="button" className={`${css.slideNav} ${css.slideNext}`} onClick={() => go(slide + 1)} aria-label="Next photo"><SocialIcon name="right" /></button> : null}
        </> : <SafeImage src={mediaUrl(ids[0])} alt={title || body.slice(0, 120) || `Post from @${handle}`} loading={eager ? undefined : 'lazy'} draggable={false} onLoad={measure} />}
        {heart}
      </div>
      {ids.length > 1 ? <div className={css.dots} aria-hidden="true">{ids.map((media, index) => <span key={media} className={index === slide ? css.dotActive : ''} />)}</div> : null}
    </>;
  }

  // A post with only a title (most polls) sets the title as the quote.
  const label = body ? title : '';
  const text = body || title;
  const quote = text.length > 280 ? `${text.slice(0, 240).trimEnd()}…` : text;
  return <div className={`${css.frame} ${css.frameSquare} ${css.quote} ${[css.quoteCitron, css.quoteRose, css.quoteGold][item.id % 3]}`} {...taps}>
    <span className={css.quoteMark} aria-hidden="true">“</span>
    {label ? <span className={css.quoteTitle}>{label}</span> : null}
    {quote ? <p className={`${css.quoteBody} ${quoteSize(`${label} ${quote}`)}`}>{quote}</p> : null}
    <span className={css.quoteHandle}>@{handle}</span>
    {format === 'audio' && ids[0] ? <audio className={css.quoteAudio} src={mediaUrl(ids[0])} controls preload="metadata" /> : null}
    {heart}
  </div>;
}
