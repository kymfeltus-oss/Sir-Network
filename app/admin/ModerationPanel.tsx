'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import styles from './Admin.module.css';

type Account = { id: number; handle: string; name: string };
type Report = { type: keyof typeof TYPES; id: number; reason: string; created: number; status: string; text: string; removed: boolean; postId: number | null; reporter: string | null; author: Account & { suspended: boolean; staff: boolean } };
type Queue = { reports: Report[]; suspended: Account[] };

const TYPES = { post: 'Post', comment: 'Comment', live_chat: 'Live chat message', message: 'Direct message', society_comment: 'Society comment', society_thread: 'Society discussion', society_reply: 'Society reply' };
const nounFor = (type: Report['type']) => TYPES[type].toLowerCase().replace('society', 'Society');

async function call(url: string, body?: object) {
  const response = await fetch(url, body ? { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : { credentials: 'include', cache: 'no-store' });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(String(data.detail || data.error || `Request failed (${response.status}).`));
  return data;
}

/** Every report from members, with what this account can do about it. Only the Platform Administrator can suspend. */
export default function ModerationPanel({ canSuspend, refreshToken, onChange }: { canSuspend: boolean; refreshToken: number; onChange: () => void }) {
  const [queue, setQueue] = useState<Queue | null>(null);
  const [showSettled, setShowSettled] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try { setQueue(await call('/api/admin/moderation')); setError(''); } catch (cause) { setError(cause instanceof Error ? cause.message : 'Reports could not be loaded.'); }
  }, []);
  useEffect(() => { void load(); }, [load, refreshToken, canSuspend]);

  const act = async (work: () => Promise<unknown>, done: string) => {
    setBusy(true); setError(''); setMessage('');
    try { await work(); setMessage(done); await load(); onChange(); } catch (cause) { setError(cause instanceof Error ? cause.message : 'That did not work.'); } finally { setBusy(false); }
  };
  const settle = (report: Report, decision: 'remove' | 'dismiss') => {
    if (decision === 'remove' && !window.confirm(`Remove this ${nounFor(report.type)} by @${report.author.handle}? Members will no longer see it, and every open report about it is settled. It can't be put back from here.`)) return;
    void act(() => call(`/api/admin/report/${report.id}`, { report_type: report.type, decision }), decision === 'remove' ? `${TYPES[report.type]} removed.` : 'Report dismissed.');
  };
  const suspend = (account: Account, suspended: boolean) => {
    if (suspended && !window.confirm(`Suspend @${account.handle}? They are signed out everywhere, can't sign in, and their posts, comments and chat are hidden until you lift it. A paid membership keeps billing unless it is cancelled.`)) return;
    void act(() => call(`/api/admin/users/${account.id}/suspend`, { suspended }), suspended ? `@${account.handle} is suspended.` : `@${account.handle}'s suspension is lifted.`);
  };

  const open = queue?.reports.filter(report => report.status === 'open') ?? [];
  const settled = queue?.reports.filter(report => report.status !== 'open') ?? [];
  const card = (report: Report) => <li key={`${report.type}-${report.id}`}>
    <strong>{TYPES[report.type]} from @{report.author.handle}{report.author.suspended ? ' (suspended)' : ''}</strong>
    <p className={styles.reported}>{report.text || 'No text. Open the post to see its photo or video.'}</p>
    <span>Reason: {report.reason}</span>
    <span>{report.reporter ? `Reported by @${report.reporter}` : 'Reported by a deleted account'} on {new Date(report.created * 1000).toLocaleString()}</span>
    {report.status === 'open' ? null : <span>{report.status === 'dismiss' ? 'Dismissed' : 'Removed'}</span>}
    <div className={styles.catalogButtons}>
      {report.status === 'open' ? <>
        {report.removed ? null : <button className={`${styles.catalogAction} ${styles.catalogDanger}`} type="button" disabled={busy} onClick={() => settle(report, 'remove')}>Remove {nounFor(report.type)}</button>}
        <button className={styles.catalogAction} type="button" disabled={busy} onClick={() => settle(report, 'dismiss')}>Dismiss report</button>
      </> : null}
      {report.author.staff || !canSuspend ? null : <button className={`${styles.catalogAction} ${report.author.suspended ? '' : styles.catalogDanger}`} type="button" disabled={busy} onClick={() => suspend(report.author, !report.author.suspended)}>{report.author.suspended ? 'Lift suspension' : 'Suspend user'}</button>}
      {report.postId && !report.removed && !report.author.suspended ? <Link className={styles.catalogAction} href={`/social/post/${report.postId}`} target="_blank">Open post</Link> : null}
    </div>
  </li>;

  return <section className={`${styles.panel} ${styles.wide} ${styles.moderation}`} aria-labelledby="reports-title">
    <div><span className={styles.eyebrow}>MODERATION</span><h2 id="reports-title">Reports</h2></div>
    {error ? <p className={styles.error} role="alert">{error}</p> : null}
    <p className={styles.catalogSuccess} role="status" hidden={!message}>{message}</p>
    {!queue ? (error ? null : <p className={styles.muted}>Loading reports…</p>) : open.length ? <ul className={styles.list}>{open.map(card)}</ul> : <p className={styles.muted}>No open reports.</p>}
    {settled.length ? <button className={styles.catalogAction} type="button" aria-expanded={showSettled} onClick={() => setShowSettled(value => !value)}>{showSettled ? 'Hide' : 'Show'} settled reports ({settled.length})</button> : null}
    {showSettled ? <ul className={styles.list}>{settled.map(card)}</ul> : null}
    {queue?.suspended.length ? <><h3>Suspended accounts</h3><ul className={styles.list}>{queue.suspended.map(account => <li key={account.id}><strong>@{account.handle}</strong><div className={styles.catalogButtons}><button className={styles.catalogAction} type="button" disabled={busy} onClick={() => suspend(account, false)}>Lift suspension</button></div></li>)}</ul></> : null}
  </section>;
}
