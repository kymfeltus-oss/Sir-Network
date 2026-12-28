'use client';

import { type CSSProperties, type ReactNode, useEffect, useState } from 'react';
import Link from 'next/link';
import { Anton, Figtree } from 'next/font/google';
import { SocialIcon } from './SocialIcons';
import css from './CinematicHeader.module.css';

/* The cinematic top of a profile: portrait, gradient, editorial name, biography, counts and buttons. It works for any
   account and knows nothing about executive identities. What only some profiles have (an emblem, a badge, a signature)
   is handed in by the caller through the slots; without them the header closes up. */

const display = Anton({ weight: '400', subsets: ['latin'], display: 'swap', variable: '--font-display' });
const text = Figtree({ subsets: ['latin'], display: 'swap', variable: '--font-editorial' });
/** The two typefaces, for the parts of the page around the header. */
export const cinematicFonts = `${display.variable} ${text.variable}`;

const compact = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 });

export type CinematicHeaderProps = {
  name: string;
  handle: string;
  tagline?: string;
  portrait?: string | null;
  /** Drawn behind the text in place of the portrait. */
  backdrop?: ReactNode;
  /** The picture area is a band across the top, with `circle` on its edge and the text below. */
  band?: boolean;
  /** A taller band, so that an image shown whole stays clear of the tools and the circle. */
  tall?: boolean;
  circle?: ReactNode;
  /** Likes are left out when the visitor may not see them. */
  metrics: { posts?: number; followers: number; following: number; likes?: number | null };
  /** Above the name. */
  eyebrow?: ReactNode;
  /** After the handle. */
  badge?: ReactNode;
  /** Between the handle and the biography. */
  signature?: ReactNode;
  /** Under the biography. */
  detail?: ReactNode;
  /** Back, share and the menu. */
  tools?: ReactNode;
  actions: ReactNode;
};

/** At most three lines, one word each. */
export function nameLines(name: string) {
  const words = name.trim().split(/\s+/);
  return words.length > 3 ? [...words.slice(0, 2), words.slice(2).join(' ')] : words;
}

export default function CinematicHeader({ name, handle, tagline, portrait, backdrop, band = false, tall = false, circle, metrics, eyebrow, badge, signature, detail, tools, actions }: CinematicHeaderProps) {
  const [broken, setBroken] = useState(false);
  useEffect(() => setBroken(false), [portrait]);
  const picture = broken ? null : portrait;
  // The longest line sets how large the name can be.
  const lines = nameLines(name.trim() || handle);
  const longest = Math.max(...lines.map(line => line.length));
  const stats = [['Posts', metrics.posts], ['Followers', metrics.followers], ['Following', metrics.following], ['Likes', metrics.likes]] as const;
  const shown = stats.filter((entry): entry is typeof entry & readonly [string, number] => typeof entry[1] === 'number');
  return <header className={`${css.header} ${band ? css.band : ''} ${band && tall ? css.tall : ''}`}>
    <div className={css.stage}>
      <div className={css.portrait} aria-hidden="true">{backdrop ?? (picture ? <img src={picture} alt="" fetchPriority="high" draggable={false} onError={() => setBroken(true)} ref={image => { if (image?.complete && !image.naturalWidth) setBroken(true); }} /> : null)}</div>
      <div className={css.shade} aria-hidden="true" />
      {tools ? <div className={css.tools}>{tools}</div> : null}
      {circle ? <div className={css.circle}>{circle}</div> : null}
      {eyebrow ? <div className={css.eyebrow}>{eyebrow}</div> : null}
      <h1 className={css.name} style={{ '--longest': Math.max(longest, 7) } as CSSProperties} aria-label={name}>{lines.map((line, index) => <span key={index} aria-hidden="true">{line}{index === lines.length - 1 ? <i /> : null}</span>)}</h1>
      <p className={css.handle}><span>@{handle}</span>{badge}</p>
      {signature ? <div className={css.signature}>{signature}</div> : null}
      <div className={css.foot}>
        {tagline ? <p className={`${css.tagline} ${tagline.length > 90 || tagline.includes('\n') ? css.long : ''}`}>{tagline}</p> : null}
        {detail}
        <dl className={`${css.stats} ${shown.length > 3 ? css.four : ''}`}>{shown.map(([label, value]) => <div key={label}><dt>{label}</dt><dd title={value.toLocaleString()}>{compact.format(value)}</dd></div>)}</dl>
      </div>
    </div>
    <div className={css.actions}>{actions}</div>
  </header>;
}

/** The buttons a visitor sees. `extra` sits at the end, as a square button. */
export function VisitorActions({ following, requested, isPrivate, busy, onFollow, onMessage, extra }: { following: boolean; requested: boolean; isPrivate: boolean; busy: boolean; onFollow: () => void; onMessage: () => void; extra?: ReactNode }) {
  const followed = following || requested;
  return <>
    <button type="button" className={`${css.button} ${followed ? '' : css.primary}`} onClick={onFollow} disabled={busy} aria-pressed={followed}>{followed ? null : <SocialIcon name="plus" />}{following ? 'Following' : requested ? 'Requested' : isPrivate ? 'Request' : 'Follow'}</button>
    <button type="button" className={css.button} onClick={onMessage}>Message</button>
    {extra}
  </>;
}

/** The row over the portrait: back, the network's wordmark, share and the "More" menu. */
export function ProfileTools({ name, menu, onBack, onNotice }: { name: string; menu: ReactNode; onBack: () => void; onNotice: (text: string) => void }) {
  const share = async () => {
    const url = window.location.origin + window.location.pathname;
    try {
      if (navigator.share) { await navigator.share({ title: name, url }); return; }
      await navigator.clipboard.writeText(url); onNotice('Link copied.');
    } catch (cause) { if (!(cause instanceof DOMException && cause.name === 'AbortError')) onNotice('The link could not be shared.'); }
  };
  return <>
    <button type="button" className={`${css.tool} ${css.back}`} onClick={onBack} aria-label="Back"><SocialIcon name="left" /></button>
    <Link className={css.wordmark} href="/" aria-label="SIR. NETWORK home"><b>SIR<i /></b><span>NETWORK</span></Link>
    <button type="button" className={css.tool} onClick={() => void share()} aria-label="Share this profile"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.700" aria-hidden="true"><circle cx="5.500" cy="12" r="2.700" /><circle cx="18" cy="5.300" r="2.700" /><circle cx="18" cy="18.700" r="2.700" /><path d="m8 10.700 7.600-4.100M8 13.300l7.600 4.100" /></svg></button>
    <details className={css.menu}>
      <summary className={css.tool} aria-label="More"><svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="12" cy="4.800" r="1.900" /><circle cx="12" cy="12" r="1.900" /><circle cx="12" cy="19.200" r="1.900" /></svg></summary>
      <div onClick={event => { if ((event.target as HTMLElement).closest('a, button')) event.currentTarget.closest('details')?.removeAttribute('open'); }}>{menu}</div>
    </details>
  </>;
}
