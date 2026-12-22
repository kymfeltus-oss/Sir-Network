'use client';

import Link from 'next/link';
import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { BrandTitle, pollShares, type CommunityPollCopy } from './social/CommunityPoll';
import { impressionRef } from '@/lib/live/track-views';
import styles from './DiscoverPollCard.module.css';

export type DiscoverPoll = {
  id: number;
  title?: string;
  body?: string;
  owner_name?: string;
  owner_handle?: string;
  owner_avatar?: string;
  comments?: number;
  social?: { options?: string[]; votes?: number[]; my_vote?: number | null };
  discover: CommunityPollCopy;
};

export type ProfileSummary = { handle: string; name: string; avatar?: string };

/** Where a member's profile lives in Social (same rule as social/FeedParts profileHref for real handles). */
export function profileLink(handle: string) {
  return `/social/${encodeURIComponent(handle.replace(/^@/, ''))}`;
}

/**
 * A member's avatar, display name and @handle as one link to their profile (Social's avatar look: the picture, or
 * the first letter of the name). `role` follows the handle; `preview` drops the link.
 */
export function ProfileByline({ profile, role, preview = false, className = '' }: { profile: ProfileSummary; role?: string; preview?: boolean; className?: string }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [profile.avatar]);
  const content = <>
    <span className={styles.avatar} aria-hidden="true">{profile.avatar && !failed ? <img src={profile.avatar} alt="" width={36} height={36} decoding="async" onError={() => setFailed(true)} /> : (profile.name || profile.handle || '?').slice(0, 1).toUpperCase()}</span>
    <span className={styles.bylineText}>
      <strong>{profile.name || `@${profile.handle}`}</strong>
      <span>@{profile.handle}{role ? ` · ${role}` : ''}</span>
    </span>
  </>;
  return preview || !profile.handle
    ? <span className={`${styles.byline} ${className}`}>{content}</span>
    : <Link className={`${styles.byline} ${className}`} href={profileLink(profile.handle)} aria-label={`${profile.name || profile.handle} (@${profile.handle}) profile`}>{content}</Link>;
}

/**
 * The poll post as Discover shows it, in the lead spot of "The latest": its headline, question and answers, all
 * leading to the post in Social (/social/post/<id>), where members vote and comment. An answer opens the post with
 * that answer picked (?choice=N), ready to submit. `preview` (the admin form) renders the same card without links.
 */
export default function DiscoverPollCard({ poll, preview = false }: { poll: DiscoverPoll; preview?: boolean }) {
  const href = `/social/post/${poll.id}`;
  const options = poll.social?.options || [];
  const votes = options.map((_, index) => Number(poll.social?.votes?.[index] || 0));
  const total = votes.reduce((sum, count) => sum + count, 0);
  const shares = pollShares(votes);
  const myVote = poll.social?.my_vote ?? null;
  const voted = myVote !== null && myVote >= 0 && myVote < options.length;
  const comments = Number(poll.comments || 0);
  const to = (target: string, children: ReactNode, className: string, label?: string) => preview
    ? <span className={className}>{children}</span>
    : <Link className={className} href={target} aria-label={label}>{children}</Link>;

  return (
    <article ref={preview ? undefined : impressionRef(poll.id)} className={styles.card} aria-labelledby={`discover-poll-${poll.id}`}>
      <div className={styles.brand}>
        <img className={styles.logo} src="/assets/sir-network-gold-crown-logo.webp" alt="" width={1536} height={1024} />
        <span className={styles.kicker}>Community poll</span>
      </div>
      <h3 className={styles.headline} id={`discover-poll-${poll.id}`}>{to(href, <BrandTitle text={poll.discover.headline || poll.title || 'Community poll'} />, styles.headlineLink)}</h3>
      {poll.owner_handle ? <ProfileByline profile={{ handle: poll.owner_handle, name: poll.owner_name || '', avatar: poll.owner_avatar }} preview={preview} /> : null}
      {poll.body ? <p className={styles.dek}>{poll.body}</p> : null}
      {poll.title ? <p className={styles.question}>{poll.title}</p> : null}
      <ol className={styles.options}>
        {options.map((option, index) => (
          <li key={`${index}-${option}`} style={voted ? { '--share': `${shares[index]}%` } as CSSProperties : undefined}>
            {to(
              voted ? href : `${href}?choice=${index}`,
              <>
                <span className={styles.optionIndex} aria-hidden="true">{String(index + 1).padStart(2, '0')}</span>
                <span className={styles.optionText}>{option}{voted && myVote === index ? <span className={styles.mine}>Your vote</span> : null}</span>
                {voted ? <span className={styles.optionShare}>{shares[index]}%</span> : null}
              </>,
              `${styles.option} ${voted ? styles.optionResult : ''} ${voted && myVote === index ? styles.optionMine : ''}`,
              voted ? undefined : `Vote “${option}” on the poll post`
            )}
          </li>
        ))}
      </ol>
      <div className={styles.foot}>
        {to(href, voted ? 'See results' : 'Vote now', `sir-btn sir-btn-rose ${styles.cta}`)}
        <span className={styles.counts}>{total.toLocaleString()} {total === 1 ? 'vote' : 'votes'} · {comments.toLocaleString()} {comments === 1 ? 'comment' : 'comments'}</span>
      </div>
    </article>
  );
}
