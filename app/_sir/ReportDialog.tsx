'use client';

import { useRef, useState, type FormEvent } from 'react';
import { useDialog } from '../social/SocialShared';
import styles from './ReportDialog.module.css';

const REASONS = ['Harassment or bullying', 'Hate speech', 'Violence or threats', 'Nudity or sexual content', 'Child safety', 'Self-harm', 'Scam or spam', 'Pretending to be someone else', 'Something else'];

/** What a report button opens: `what` names the thing ("post", "comment"), `send` delivers the reason. */
export default function ReportDialog({ what, send, onClose }: { what: string; send: (reason: string) => Promise<unknown>; onClose: () => void }) {
  const dialog = useRef<HTMLDivElement>(null);
  const [reason, setReason] = useState('');
  const [details, setDetails] = useState('');
  const [state, setState] = useState<'open' | 'sending' | 'sent'>('open');
  const [error, setError] = useState('');
  useDialog(dialog, onClose);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!reason) { setError('Choose a reason.'); return; }
    setState('sending'); setError('');
    try { await send(details.trim() ? `${reason}: ${details.trim()}` : reason); setState('sent'); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'The report could not be sent.'); setState('open'); }
  };

  return <div className={styles.overlay} onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <div className={styles.dialog} role="dialog" aria-modal="true" aria-labelledby="report-title" tabIndex={-1} ref={dialog}>
      {state === 'sent' ? <>
        <h2 id="report-title">Report sent</h2>
        <p role="status">Thank you. Our team will review this {what}. We don&apos;t tell the person who reported them.</p>
        <div className={styles.buttons}><button type="button" className={styles.primary} onClick={onClose}>Done</button></div>
      </> : <form onSubmit={submit}>
        <h2 id="report-title">Report this {what}</h2>
        <fieldset><legend>What&apos;s wrong with it?</legend>
          {REASONS.map(entry => <label key={entry}><input type="radio" name="report-reason" value={entry} checked={reason === entry} onChange={() => { setReason(entry); setError(''); }} />{entry}</label>)}
        </fieldset>
        <label className={styles.details}>Anything else we should know? (optional)<textarea value={details} onChange={event => setDetails(event.target.value)} maxLength={400} rows={2} /></label>
        {error ? <p className={styles.error} role="alert">{error}</p> : null}
        <div className={styles.buttons}><button type="button" onClick={onClose}>Cancel</button><button type="submit" className={styles.primary} disabled={state === 'sending'}>{state === 'sending' ? 'Sending…' : 'Send report'}</button></div>
      </form>}
    </div>
  </div>;
}
