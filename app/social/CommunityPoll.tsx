'use client';

import { useEffect, useState, type CSSProperties, type FormEvent } from 'react';
import styles from './CommunityPoll.module.css';

export type CommunityPollCopy = { headline: string; prompt_title: string; prompt_body: string };

/** The copy a Discover poll carries in extra.discover (lib/discover-poll.ts), or null for an ordinary poll. */
export function communityPollCopy(extra: unknown): CommunityPollCopy | null {
  const value = extra && typeof extra === 'object' ? (extra as Record<string, unknown>).discover : null;
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const copy = value as Record<string, unknown>;
  const text = (field: unknown) => (typeof field === 'string' ? field.trim() : '');
  return { headline: text(copy.headline), prompt_title: text(copy.prompt_title), prompt_body: text(copy.prompt_body) };
}

/** Whole percentages that always add up to 100 (largest remainder), so the bars never read 99% or 101% in total. */
export function pollShares(votes: number[]) {
  const total = votes.reduce((sum, count) => sum + count, 0);
  if (!total) return votes.map(() => 0);
  const exact = votes.map(count => (count * 100) / total);
  const shares = exact.map(Math.floor);
  let left = 100 - shares.reduce((sum, share) => sum + share, 0);
  for (const index of exact.map((value, at) => [value - shares[at], at]).sort((a, b) => b[0] - a[0]).map(([, at]) => at)) {
    if (left <= 0) break;
    shares[index] += 1;
    left -= 1;
  }
  return shares;
}

/** A title ending in "." gets the network's rose full stop, like the section titles. */
export function BrandTitle({ text }: { text: string }) {
  return text.endsWith('.') ? <>{text.slice(0, -1)}<span className="sir-dot">.</span></> : <>{text}</>;
}

type Props = {
  postId: number;
  copy: CommunityPollCopy;
  question: string;
  body: string;
  options: string[];
  votes: number[];
  myVote: number | null;
  signedIn: boolean;
  signInHref: string;
  /** Records the vote (the post's own onVote). Left out in the admin preview, which never sends anything. */
  onVote?: (choice: number) => void | Promise<void>;
  /** Admin preview: which state to show. */
  preview?: 'vote' | 'results';
};

const choiceKey = (postId: number) => `sir-poll-choice-${postId}`;
/** How often the results refresh while they are on screen. */
const LIVE_REFRESH_MS = 30_000;

/**
 * The voting body of a Discover poll post: pick one answer, submit it once, then see the live split. The post card
 * around it (PostCard) supplies the author, actions and the comment thread; votes go through the existing
 * POST /api/social/polls/{id}/vote, which keeps one vote per member.
 */
export default function CommunityPoll({ postId, copy, question, body, options, votes, myVote, signedIn, signInHref, onVote, preview }: Props) {
  const [choice, setChoice] = useState<number | null>(null);
  const [submitting, setSubmitting] = useState(false);
  // Newer totals fetched while the results are open; dropped whenever the post itself brings new numbers.
  const [liveVotes, setLiveVotes] = useState<number[] | null>(null);
  const votesKey = votes.join(',');
  const shown = (liveVotes || votes).map(count => Number(count || 0));
  const total = shown.reduce((sum, count) => sum + count, 0);
  const shares = pollShares(shown);
  const showResults = preview ? preview === 'results' : myVote !== null;
  const legendId = `community-poll-${postId}-question`;

  // An answer picked on Discover (?choice=N) or before signing in is waiting here, ready to submit.
  useEffect(() => {
    if (preview) return;
    const fromLink = Number(new URLSearchParams(window.location.search).get('choice'));
    let saved = Number.NaN;
    try { saved = Number(window.sessionStorage.getItem(choiceKey(postId)) ?? Number.NaN); } catch { /* storage unavailable */ }
    const picked = Number.isInteger(fromLink) && new URLSearchParams(window.location.search).has('choice') ? fromLink : saved;
    if (Number.isInteger(picked) && picked >= 0 && picked < options.length) setChoice(picked);
  }, [postId, options.length, preview]);

  useEffect(() => {
    if (myVote === null) return;
    try { window.sessionStorage.removeItem(choiceKey(postId)); } catch { /* storage unavailable */ }
  }, [myVote, postId]);

  useEffect(() => { setLiveVotes(null); }, [votesKey]);

  // Live results: once this member has voted, re-read the totals every 30 s while the page is visible.
  useEffect(() => {
    if (preview || myVote === null) return;
    let cancelled = false;
    const refresh = async () => {
      if (document.visibilityState !== 'visible') return;
      try {
        const response = await fetch(`/api/social/polls/${postId}`, { credentials: 'include', cache: 'no-store' });
        const body = response.ok ? await response.json() : null;
        const fresh = body?.poll?.votes;
        if (!cancelled && Array.isArray(fresh) && fresh.length === options.length) setLiveVotes(fresh.map(Number));
      } catch { /* keep the numbers already shown */ }
    };
    const timer = window.setInterval(() => void refresh(), LIVE_REFRESH_MS);
    const onVisible = () => { if (document.visibilityState === 'visible') void refresh(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => { cancelled = true; window.clearInterval(timer); document.removeEventListener('visibilitychange', onVisible); };
  }, [preview, myVote, postId, options.length]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (preview || submitting || !onVote) return;
    if (!signedIn) {
      if (choice !== null) {
        try { window.sessionStorage.setItem(choiceKey(postId), String(choice)); } catch { /* storage unavailable */ }
      }
      window.location.href = signInHref;
      return;
    }
    if (choice === null) return;
    setSubmitting(true);
    try { await onVote(choice); } finally { setSubmitting(false); }
  };

  return (
    <div className={styles.poll}>
      <div className={styles.brand}>
        <img className={styles.logo} src="/assets/sir-network-gold-crown-logo.webp" alt="SIR. NETWORK" width={1536} height={1024} />
        <span className={styles.kicker}>Community poll</span>
      </div>
      {copy.headline ? <h2 className={styles.headline}>{copy.headline}</h2> : null}
      {body ? <p className={styles.dek}>{body}</p> : null}

      {showResults ? (
        <div className={styles.results}>
          <p className={styles.question} id={legendId}>{question}</p>
          <ol className={styles.resultList} aria-labelledby={legendId}>
            {options.map((option, index) => (
              <li key={`${index}-${option}`} className={`${styles.result} ${myVote === index ? styles.resultMine : ''}`} style={{ '--share': `${shares[index]}%` } as CSSProperties}>
                <span className={styles.resultText}>
                  {option}
                  {myVote === index ? <span className={styles.mine}>Your vote</span> : null}
                </span>
                <span className={styles.resultShare}>{shares[index]}%</span>
              </li>
            ))}
          </ol>
          <p className={styles.total}><strong>{total.toLocaleString()}</strong> {total === 1 ? 'vote' : 'votes'}<span aria-hidden="true"> · </span>Live results</p>
        </div>
      ) : (
        <form className={styles.vote} onSubmit={submit}>
          <fieldset className={styles.options}>
            <legend className={styles.question}>{question}</legend>
            {options.map((option, index) => (
              <label key={`${index}-${option}`} className={`${styles.option} ${choice === index ? styles.optionChosen : ''}`}>
                <input className={styles.radio} type="radio" name={`community-poll-${postId}`} value={index} checked={choice === index} onChange={() => setChoice(index)} />
                <span className={styles.optionIndex} aria-hidden="true">{String(index + 1).padStart(2, '0')}</span>
                <span className={styles.optionText}>{option}</span>
                <span className={styles.optionMark} aria-hidden="true" />
              </label>
            ))}
          </fieldset>
          <div className={styles.submitRow}>
            <button className={`sir-btn sir-btn-rose ${styles.submit}`} type="submit" disabled={submitting || Boolean(preview) || (signedIn && choice === null)}>
              {submitting ? 'Submitting…' : signedIn || preview ? 'Submit vote' : 'Sign in to vote'}
            </button>
            <span className={styles.note}>{total ? `${total.toLocaleString()} ${total === 1 ? 'vote' : 'votes'} so far · ` : ''}One vote per member</span>
          </div>
        </form>
      )}
    </div>
  );
}

/** "Tell us why." under the poll, just above the post's comments. */
export function CommunityPollPrompt({ copy }: { copy: CommunityPollCopy }) {
  if (!copy.prompt_title && !copy.prompt_body) return null;
  return (
    <div className={styles.prompt}>
      {copy.prompt_title ? <strong><BrandTitle text={copy.prompt_title} /></strong> : null}
      {copy.prompt_body ? <span>{copy.prompt_body}</span> : null}
    </div>
  );
}
