'use client';

import Link from 'next/link';
import { ArrowDown, ArrowUp, Eye, EyeOff, Pencil, Plus, RotateCw, Save, Star, StarOff, Trash2, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState, type CSSProperties, type FormEvent } from 'react';
import DiscoverPollCard, { ProfileByline, type ProfileSummary } from '../DiscoverPollCard';
import CommunityPoll, { CommunityPollPrompt, pollShares } from '../social/CommunityPoll';
import styles from './Admin.module.css';

type AdminPoll = {
  id: number; active: boolean; selected: boolean; question: string; body: string; headline: string; prompt_title: string; prompt_body: string;
  options: string[]; votes: number[]; total: number; comments: number; author: ProfileSummary & { id: number }; created: number; updated: number;
};
type OptionDraft = { key: string; text: string; from: number | null };
type Draft = { author: string; headline: string; body: string; question: string; prompt_title: string; prompt_body: string; options: OptionDraft[]; active: boolean; selected: boolean };
type AuthorMatch = { state: 'idle' | 'checking' | 'missing' } | { state: 'found'; author: ProfileSummary };
type PreviewMode = 'discover' | 'vote' | 'results';

let optionKey = 0;
const newKey = () => `option-${++optionKey}`;

const voteLabel = (count: number) => `${count.toLocaleString()} ${count === 1 ? 'vote' : 'votes'}`;

const blankDraft = (): Draft => ({
  author: '', headline: '', body: '', question: '',
  prompt_title: 'Tell us why.', prompt_body: 'Drop a comment and tell us one thing you love or one thing you would change.',
  options: [{ key: newKey(), text: '', from: null }, { key: newKey(), text: '', from: null }],
  active: false, selected: false
});

const draftFrom = (poll: AdminPoll): Draft => ({
  author: `@${poll.author.handle}`, headline: poll.headline, body: poll.body, question: poll.question, prompt_title: poll.prompt_title, prompt_body: poll.prompt_body,
  options: poll.options.map((text, index) => ({ key: newKey(), text, from: index })),
  active: poll.active, selected: poll.selected
});

async function adminJson<T>(url: string, init?: RequestInit) {
  const response = await fetch(url, { credentials: 'include', cache: 'no-store', ...init, headers: { 'Content-Type': 'application/json', ...(init?.headers || {}) } });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(String(body.detail || body.error || `Request failed (${response.status}).`));
  return body as T;
}

/**
 * Discover polls in the admin workspace: write and preview a poll, activate or deactivate it, choose the one Discover
 * shows, and read its votes. Polls are ordinary social poll posts (lib/discover-poll.ts), so members vote and comment
 * on the post itself.
 */
export default function DiscoverPolls({ refreshToken = 0 }: { refreshToken?: number }) {
  const [items, setItems] = useState<AdminPoll[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [editing, setEditing] = useState<number | 'new' | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [previewMode, setPreviewMode] = useState<PreviewMode>('discover');
  const [authorMatch, setAuthorMatch] = useState<AuthorMatch>({ state: 'idle' });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const body = await adminJson<{ items: AdminPoll[] }>('/api/admin/polls');
      setItems(Array.isArray(body.items) ? body.items : []);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Polls could not be loaded.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load, refreshToken]);

  const editingPoll = typeof editing === 'number' ? items.find(item => item.id === editing) || null : null;

  // Who the poll will be posted as: the existing account the Author field names (looked up on the server).
  const authorQuery = draft?.author.trim() || '';
  useEffect(() => {
    if (!authorQuery) { setAuthorMatch({ state: 'idle' }); return; }
    let cancelled = false;
    setAuthorMatch({ state: 'checking' });
    const timer = window.setTimeout(() => {
      fetch(`/api/admin/polls/author?q=${encodeURIComponent(authorQuery)}`, { credentials: 'include', cache: 'no-store' })
        .then(async response => ({ ok: response.ok, body: await response.json().catch(() => ({})) }))
        .then(({ ok, body }) => { if (!cancelled) setAuthorMatch(ok && body.author ? { state: 'found', author: body.author } : { state: 'missing' }); })
        .catch(() => { if (!cancelled) setAuthorMatch({ state: 'missing' }); });
    }, 350);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [authorQuery]);
  const author = authorMatch.state === 'found' ? authorMatch.author : null;

  const startNew = () => { setEditing('new'); setDraft(blankDraft()); setPreviewMode('discover'); setMessage(''); setError(''); };
  const startEdit = (poll: AdminPoll) => { setEditing(poll.id); setDraft(draftFrom(poll)); setPreviewMode('discover'); setMessage(''); setError(''); };
  const close = () => { setEditing(null); setDraft(null); };

  const setField = <K extends keyof Draft>(key: K, value: Draft[K]) => setDraft(current => current ? { ...current, [key]: value } : current);
  const setOption = (index: number, text: string) => setDraft(current => current ? { ...current, options: current.options.map((option, at) => at === index ? { ...option, text } : option) } : current);
  const moveOption = (index: number, delta: number) => setDraft(current => {
    if (!current) return current;
    const target = index + delta;
    if (target < 0 || target >= current.options.length) return current;
    const options = [...current.options];
    [options[index], options[target]] = [options[target], options[index]];
    return { ...current, options };
  });
  const removeOption = (index: number) => setDraft(current => current && current.options.length > 2 ? { ...current, options: current.options.filter((_, at) => at !== index) } : current);
  const addOption = () => setDraft(current => current && current.options.length < 4 ? { ...current, options: [...current.options, { key: newKey(), text: '', from: null }] } : current);

  // What the preview shows: the draft's text with the votes each option will keep.
  const previewVotes = useMemo(() => draft?.options.map(option => option.from !== null && editingPoll ? Number(editingPoll.votes[option.from] || 0) : 0) || [], [draft, editingPoll]);
  const removedVotes = useMemo(() => {
    if (!draft || !editingPoll) return 0;
    const kept = new Set(draft.options.map(option => option.from).filter((from): from is number => from !== null));
    return editingPoll.votes.reduce((sum, count, index) => sum + (kept.has(index) ? 0 : Number(count || 0)), 0);
  }, [draft, editingPoll]);

  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (!draft || saving) return;
    if (removedVotes && !window.confirm(`Removing an answer deletes its ${removedVotes} ${removedVotes === 1 ? 'vote' : 'votes'}. Save anyway?`)) return;
    setSaving(true); setError(''); setMessage('');
    const payload = {
      author: draft.author, headline: draft.headline, body: draft.body, question: draft.question, prompt_title: draft.prompt_title, prompt_body: draft.prompt_body,
      options: draft.options.map(option => ({ text: option.text, from: option.from })), active: draft.active, selected: draft.selected
    };
    try {
      if (editing === 'new') await adminJson('/api/admin/polls', { method: 'POST', body: JSON.stringify(payload) });
      else await adminJson(`/api/admin/polls/${editing}`, { method: 'PATCH', body: JSON.stringify(payload) });
      setMessage(editing === 'new' ? 'Poll created.' : 'Poll saved.');
      close();
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The poll could not be saved.');
    } finally {
      setSaving(false);
    }
  };

  const quick = async (poll: AdminPoll, change: { active?: boolean; selected?: boolean }, done: string) => {
    setBusyId(poll.id); setError(''); setMessage('');
    try {
      await adminJson(`/api/admin/polls/${poll.id}`, { method: 'PATCH', body: JSON.stringify(change) });
      setMessage(done);
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The poll could not be updated.');
    } finally {
      setBusyId(null);
    }
  };

  const previewPoll = draft ? {
    id: editingPoll?.id || 0,
    title: draft.question || 'Your question',
    body: draft.body,
    owner_name: author?.name, owner_handle: author?.handle, owner_avatar: author?.avatar,
    comments: editingPoll?.comments || 0,
    social: { options: draft.options.map((option, index) => option.text || `Answer ${index + 1}`), votes: previewVotes, my_vote: previewMode === 'results' ? 0 : null },
    discover: { headline: draft.headline || 'Headline', prompt_title: draft.prompt_title, prompt_body: draft.prompt_body }
  } : null;

  return <section className={styles.catalog} aria-labelledby="discover-polls-title">
    <div className={styles.catalogHeader}>
      <div><span className={styles.eyebrow}>DISCOVER / COMMUNITY POLLS</span><h2 id="discover-polls-title">Polls.</h2><p className={styles.muted}>Poll posts from a member’s own profile. Members vote and comment on the post in Social. The poll shown on Discover leads “The latest” and links to that post.</p></div>
      <div className={styles.catalogHeaderActions}>
        <span className={styles.catalogCount}>{items.length} {items.length === 1 ? 'poll' : 'polls'}</span>
        <button className={styles.catalogAction} type="button" onClick={() => void load()} disabled={loading}><RotateCw size={14} aria-hidden="true" /> Refresh</button>
        {editing === null ? <button className="sir-btn sir-btn-lime sir-btn-small" type="button" onClick={startNew}><Plus size={15} aria-hidden="true" /> New poll</button> : null}
      </div>
    </div>
    {message ? <p className={styles.catalogSuccess} role="status">{message}</p> : null}
    {error ? <p className={styles.error} role="alert">{error}</p> : null}

    {draft ? <>
      <form className={styles.catalogForm} onSubmit={save}>
        <div className={styles.catalogFormHeading}><span className={styles.eyebrow}>{editing === 'new' ? 'NEW POLL' : 'EDIT POLL'}</span><strong>{editing === 'new' ? 'Write a community poll' : draft.headline || 'Edit poll'}</strong></div>
        <div className={`${styles.catalogField} ${styles.catalogWide}`}>
          <label className={styles.pollAuthorLabel} htmlFor="discover-poll-author">Author (an existing account’s email or @handle)</label>
          <div className={styles.pollAuthor}>
            <input id="discover-poll-author" className={styles.catalogInput} value={draft.author} onChange={event => setField('author', event.target.value)} maxLength={254} required autoComplete="off" spellCheck={false} placeholder="@handle or email" aria-describedby="discover-poll-author-match" />
            <span id="discover-poll-author-match" className={styles.pollAuthorMatch} role="status">
              {author ? <ProfileByline profile={author} role="posts this poll" preview /> : <small className={authorMatch.state === 'missing' ? styles.catalogFieldError : styles.catalogHint}>{authorMatch.state === 'checking' ? 'Finding the account…' : authorMatch.state === 'missing' ? 'No existing account matches.' : 'The poll is posted from this member’s profile.'}</small>}
            </span>
          </div>
        </div>
        <label className={styles.catalogField}>Headline<input className={styles.catalogInput} value={draft.headline} onChange={event => setField('headline', event.target.value)} maxLength={80} required placeholder="WELCOME TO SIR. NETWORK" /></label>
        <label className={styles.catalogField}>Question<input className={styles.catalogInput} value={draft.question} onChange={event => setField('question', event.target.value)} maxLength={160} required placeholder="What’s your first impression?" /></label>
        <label className={`${styles.catalogField} ${styles.catalogWide}`}>Supporting copy<textarea className={styles.catalogTextarea} value={draft.body} onChange={event => setField('body', event.target.value)} maxLength={500} rows={2} /></label>
        <fieldset className={`${styles.catalogField} ${styles.catalogWide} ${styles.pollOptionsField}`}>
          <legend>Answers (2 to 4, in the order members see them)</legend>
          {draft.options.map((option, index) => <div className={styles.pollOptionRow} key={option.key}>
            <span className={styles.pollOptionIndex} aria-hidden="true">{String(index + 1).padStart(2, '0')}</span>
            <input className={styles.catalogInput} value={option.text} onChange={event => setOption(index, event.target.value)} maxLength={120} required aria-label={`Answer ${index + 1}`} />
            <span className={styles.pollOptionVotes}>{option.from !== null && editingPoll ? voteLabel(Number(editingPoll.votes[option.from] || 0)) : 'new'}</span>
            <span className={styles.catalogButtons}>
              <button className={styles.catalogAction} type="button" onClick={() => moveOption(index, -1)} disabled={index === 0} aria-label={`Move answer ${index + 1} up`}><ArrowUp size={14} aria-hidden="true" /></button>
              <button className={styles.catalogAction} type="button" onClick={() => moveOption(index, 1)} disabled={index === draft.options.length - 1} aria-label={`Move answer ${index + 1} down`}><ArrowDown size={14} aria-hidden="true" /></button>
              <button className={`${styles.catalogAction} ${styles.catalogDanger}`} type="button" onClick={() => removeOption(index)} disabled={draft.options.length <= 2} aria-label={`Remove answer ${index + 1}`}><Trash2 size={14} aria-hidden="true" /></button>
            </span>
          </div>)}
          {draft.options.length < 4 ? <button className={styles.catalogAction} type="button" onClick={addOption}><Plus size={14} aria-hidden="true" /> Add answer</button> : null}
          {removedVotes ? <small className={styles.catalogFieldError}>Saving deletes the {removedVotes} {removedVotes === 1 ? 'vote' : 'votes'} on the removed {removedVotes === 1 ? 'answer' : 'answers'}.</small> : <small className={styles.catalogHint}>Votes stay with their answer when you reword or reorder it.</small>}
        </fieldset>
        <label className={styles.catalogField}>Comment prompt<input className={styles.catalogInput} value={draft.prompt_title} onChange={event => setField('prompt_title', event.target.value)} maxLength={80} placeholder="Tell us why." /></label>
        <label className={styles.catalogField}>Comment prompt text<input className={styles.catalogInput} value={draft.prompt_body} onChange={event => setField('prompt_body', event.target.value)} maxLength={300} /></label>
        <div className={`${styles.catalogToggles} ${styles.catalogWide}`}>
          <label className={styles.catalogToggle}><input type="checkbox" checked={draft.active} onChange={event => setField('active', event.target.checked)} /><span>Active (published in Social, open for votes)</span></label>
          <label className={styles.catalogToggle}><input type="checkbox" checked={draft.selected} onChange={event => setField('selected', event.target.checked)} /><span>Show on Discover</span></label>
        </div>
        {draft.selected && !draft.active ? <small className={`${styles.catalogHint} ${styles.catalogWide}`}>Discover shows the poll once it is active.</small> : null}
        <div className={`${styles.catalogActions} ${styles.catalogWide}`}>
          <button className="sir-btn sir-btn-lime" type="submit" disabled={saving || !author}>{saving ? 'Saving…' : <><Save size={15} aria-hidden="true" /> {editing === 'new' ? 'Create poll' : 'Save changes'}</>}</button>
          <button className="sir-btn sir-btn-out" type="button" onClick={close} disabled={saving}><X size={15} aria-hidden="true" /> Cancel</button>
        </div>
      </form>

      {previewPoll ? <section className={styles.catalogPreview} aria-label="Poll preview">
        <div className={styles.catalogPreviewHeader}>
          <div><span className={styles.eyebrow}>PREVIEW</span><strong>Not published until you save{draft.active ? '' : ' with Active on'}.</strong></div>
          <div className={styles.pollPreviewTabs} role="group" aria-label="Preview">
            {([['discover', 'Discover card'], ['vote', 'Post: voting'], ['results', 'Post: results']] as const).map(([mode, label]) => <button key={mode} type="button" className={styles.catalogAction} aria-pressed={previewMode === mode} onClick={() => setPreviewMode(mode)}>{label}</button>)}
          </div>
        </div>
        {previewMode === 'discover'
          ? <div className={styles.pollPreviewDiscover}><DiscoverPollCard poll={previewPoll} preview /></div>
          : <div className={styles.pollPreviewPost}>
            {author ? <div className={styles.pollPreviewPostHead}><ProfileByline profile={author} preview /></div> : null}
            <CommunityPoll key={previewMode} postId={previewPoll.id} copy={previewPoll.discover} question={previewPoll.title} body={previewPoll.body} options={previewPoll.social.options} votes={previewPoll.social.votes} myVote={previewMode === 'results' ? 0 : null} signedIn signInHref="#" preview={previewMode} />
            <div className={styles.pollPreviewPostFooter}><CommunityPollPrompt copy={previewPoll.discover} /></div>
          </div>}
        {previewMode === 'results' ? <small className={styles.catalogHint}>“Your vote” is shown on the first answer as an example.</small> : null}
      </section> : null}
    </> : null}

    <div className={styles.catalogList} aria-live="polite">
      {loading ? <p className={styles.muted}>Loading polls…</p> : items.length ? items.map(poll => {
        const shares = pollShares(poll.votes.map(Number));
        return <article className={styles.pollItem} key={poll.id}>
          <div className={styles.catalogItemTop}>
            <div><strong>{poll.headline}</strong><span>{poll.question}</span></div>
            <div className={styles.catalogBadges}>
              <span className={`${styles.catalogBadge} ${poll.active ? styles.catalogBadgeActive : styles.catalogBadgeHidden}`}>{poll.active ? 'Active' : 'Inactive'}</span>
              {poll.selected ? <span className={`${styles.catalogBadge} ${styles.catalogBadgeFeatured}`}>{poll.active ? 'On Discover' : 'Selected, inactive'}</span> : null}
            </div>
          </div>
          <ol className={styles.pollResults} aria-label={`Votes for ${poll.headline}`}>
            {poll.options.map((option, index) => <li key={`${index}-${option}`} style={{ '--share': `${shares[index]}%` } as CSSProperties}>
              <span>{option}</span><span><strong>{shares[index]}%</strong> · {Number(poll.votes[index] || 0).toLocaleString()}</span>
            </li>)}
          </ol>
          <p className={styles.muted}>{poll.total.toLocaleString()} {poll.total === 1 ? 'vote' : 'votes'} · {poll.comments.toLocaleString()} {poll.comments === 1 ? 'comment' : 'comments'} · by {poll.author.name || `@${poll.author.handle}`} (@{poll.author.handle})</p>
          <div className={styles.catalogButtons}>
            <button className={styles.catalogAction} type="button" onClick={() => startEdit(poll)} disabled={busyId === poll.id}><Pencil size={14} aria-hidden="true" /> Edit</button>
            <button className={styles.catalogAction} type="button" onClick={() => void quick(poll, { active: !poll.active }, poll.active ? 'Poll deactivated.' : 'Poll activated.')} disabled={busyId === poll.id}>{poll.active ? <><EyeOff size={14} aria-hidden="true" /> Deactivate</> : <><Eye size={14} aria-hidden="true" /> Activate</>}</button>
            <button className={styles.catalogAction} type="button" onClick={() => void quick(poll, { selected: !poll.selected }, poll.selected ? 'Removed from Discover.' : 'Selected for Discover.')} disabled={busyId === poll.id}>{poll.selected ? <><StarOff size={14} aria-hidden="true" /> Remove from Discover</> : <><Star size={14} aria-hidden="true" /> Show on Discover</>}</button>
            {poll.active ? <Link className={styles.catalogAction} href={`/social/post/${poll.id}`}>Open post</Link> : null}
          </div>
        </article>;
      }) : <div className={styles.catalogEmpty}><strong>No polls yet.</strong><span>Create one, preview it, then make it active and show it on Discover.</span></div>}
    </div>
  </section>;
}
