'use client';

import Link from 'next/link';
import { ChartNoAxesCombined } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { SiteFooter } from '../_sir/SiteShell';
import DiscoverPolls from './DiscoverPolls';
import ModerationPanel from './ModerationPanel';
import StreetCommitteeDesk from '@/components/owner/StreetCommitteeDesk';
import StreamDestinations from '@/components/owner/StreamDestinations';
import PlatformLock, { type PlatformStatus } from '@/components/owner/PlatformLock';
import styles from './Admin.module.css';

type AuditEntry = { id: number; who: string; did: string; created: number };
type AuditView = 'audit' | 'memberActivity';

type AdminSnapshot = {
  users: number;
  channels: number;
  openReports: number;
  platform: PlatformStatus;
  /** Sent only to the Platform Administrator, after a two-step code. */
  audit?: AuditEntry[];
  memberActivity?: AuditEntry[];
};

const AUDIT_VIEWS: Array<[AuditView, string]> = [['audit', 'Admin actions'], ['memberActivity', 'Member activity']];

function dateLabel(value: unknown) {
  const seconds = Number(value || 0);
  return seconds > 0 ? new Date(seconds * 1000).toLocaleString() : 'Time unavailable';
}

/** The admin overview (/admin/overview): network totals, Discover polls, reports and the audit log. */
export default function AdminDashboard() {
  const [snapshot, setSnapshot] = useState<AdminSnapshot | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [auditView, setAuditView] = useState<AuditView>('audit');
  const entries = snapshot?.[auditView] ?? [];
  const [catalogRefreshToken, setCatalogRefreshToken] = useState(0);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const response = await fetch('/api/admin', { credentials: 'include', cache: 'no-store' });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(String(body.detail || `Admin data failed (${response.status}).`));
      setSnapshot({
        users: Number(body.users || 0),
        channels: Number(body.channels || 0),
        openReports: Number(body.openReports || 0),
        platform: body.platform || 'none',
        audit: body.audit,
        memberActivity: body.memberActivity
      });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Admin data could not be loaded.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  return (
    <>
      <header className={styles.hero}>
        <div>
          <span className={styles.eyebrow}>SIR. NETWORK / ADMIN</span>
          <h1>Administrator workspace<span className="sir-dot">.</span></h1>
          <p>Review network counts, Discover polls and reports from members.</p>
        </div>
        <div className={styles.heroActions}><Link className="sir-btn sir-btn-lime" href="/analytics"><ChartNoAxesCombined size={18} aria-hidden="true" />View analytics</Link>
        <button className="sir-btn sir-btn-out" type="button" onClick={() => { setCatalogRefreshToken((value) => value + 1); void load(); }} disabled={loading}>{loading ? 'Refreshing…' : 'Refresh data'}</button></div>
      </header>
      {error ? <p className={styles.error} role="alert">{error}</p> : null}
      <section className={styles.metrics} aria-label="Network totals">
        <div className={styles.metric}><span>Users</span><strong>{snapshot?.users ?? '—'}</strong></div>
        <div className={styles.metric}><span>Channels</span><strong>{snapshot?.channels ?? '—'}</strong></div>
        <div className={styles.metric}><span>Open reports</span><strong>{snapshot?.openReports ?? '—'}</strong></div>
        {snapshot?.audit ? <div className={styles.metric}><span>Admin actions</span><strong>{snapshot.audit.length}</strong></div> : null}
      </section>
      <PlatformLock className={styles.toolLinks} status={snapshot?.platform} what="The audit log, suspensions and the Street Committee Desk" next="/admin/overview" />
      <p className={styles.toolLinks}>More production tools: <Link href="/owner/countdown">Countdown</Link></p>
      <div id="discover-polls"><DiscoverPolls refreshToken={catalogRefreshToken} /></div>
      <div className={styles.grid} id="reports">
        <ModerationPanel canSuspend={snapshot?.platform === 'verified'} refreshToken={catalogRefreshToken} onChange={() => void load()} />
        {snapshot?.audit ? <section className={`${styles.panel} ${styles.wide}`} aria-labelledby="audit-title">
          <div><span className={styles.eyebrow}>AUDIT</span><h2 id="audit-title">Recent activity</h2></div>
          <div className={styles.auditViews} role="group" aria-label="Show">{AUDIT_VIEWS.map(([key, label]) => <button key={key} className={styles.catalogAction} type="button" aria-pressed={auditView === key} onClick={() => setAuditView(key)}>{label}</button>)}</div>
          {entries.length ? <ul className={styles.list}>{entries.slice(0, 20).map(row => <li key={row.id}><strong>{row.did}</strong><span>By {row.who} · {dateLabel(row.created)} · Entry #{row.id}</span></li>)}</ul> : <p className={styles.muted}>{auditView === 'audit' ? 'No admin actions yet.' : 'No member activity yet.'}</p>}
        </section> : null}
      </div>
      {snapshot?.platform === 'verified' ? <StreetCommitteeDesk /> : null}
      <StreamDestinations />
      <SiteFooter />
    </>
  );
}
