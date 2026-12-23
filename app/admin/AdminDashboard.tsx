'use client';

import Link from 'next/link';
import { ChartNoAxesCombined } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { SiteFooter, SiteHeader, SiteNav } from '../_sir/SiteShell';
import { canAdmin, useSirSession } from '../_sir/session';
import OwnerProductionSideMenu from '../../components/owner/OwnerProductionSideMenu';
import DiscoverPolls from './DiscoverPolls';
import LiveHubCatalog from './LiveHubCatalog';
import styles from './Admin.module.css';

type AdminRow = {
  id?: number;
  record_id?: number;
  message_id?: number;
  title?: string;
  kind?: string;
  action?: string;
  created?: number;
  [key: string]: unknown;
};

type AdminSnapshot = {
  users: number;
  channels: number;
  reports: AdminRow[];
  messageReports: AdminRow[];
  audit: AdminRow[];
};

function rowLabel(row: AdminRow, fallback: string) {
  if (row.title) return row.title;
  if (row.record_id) return `Record #${row.record_id}`;
  if (row.message_id) return `Message #${row.message_id}`;
  if (row.kind) return String(row.kind).replaceAll('_', ' ');
  if (row.action) return String(row.action).replaceAll('_', ' ');
  return fallback;
}

function dateLabel(value: unknown) {
  const seconds = Number(value || 0);
  return seconds > 0 ? new Date(seconds * 1000).toLocaleString() : 'Time unavailable';
}

export default function AdminDashboard() {
  const session = useSirSession();
  const [snapshot, setSnapshot] = useState<AdminSnapshot | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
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
        reports: Array.isArray(body.reports) ? body.reports : [],
        messageReports: Array.isArray(body.messageReports) ? body.messageReports : [],
        audit: Array.isArray(body.audit) ? body.audit : []
      });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Admin data could not be loaded.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (canAdmin(session.user)) void load();
  }, [load, session.user]);

  const shell = (content: React.ReactNode) => (
    <div className={styles.page}>
      <SiteHeader session={session} returnTo="/admin" />
      <main className={styles.main} id="main" tabIndex={-1}>
        <OwnerProductionSideMenu active="admin" />
        <div className={styles.content}>{content}<SiteFooter /></div>
      </main>
      <SiteNav active="admin" session={session} returnTo="/admin" />
    </div>
  );

  if (session.status === 'loading') return shell(<p className={styles.status} role="status">Checking administrator access…</p>);
  if (!session.user) return shell(<section className={styles.notice}><span className={styles.eyebrow}>ADMIN / SIGN IN</span><h1>Sign in to continue.</h1><p>Administrator tools are available only to authenticated admin accounts.</p><Link className="sir-btn sir-btn-lime" href="/account?mode=login&returnTo=%2Fadmin">Open account</Link></section>);
  if (!canAdmin(session.user)) return shell(<section className={styles.notice}><span className={styles.eyebrow}>ADMIN / ACCESS CONTROL</span><h1>Administrator access required.</h1><p>This account does not have the administrator flag required by the admin service.</p><Link className="sir-btn sir-btn-out" href="/">Back to SIR. NETWORK</Link></section>);

  return shell(
    <>
      <header className={styles.hero}>
        <div>
          <span className={styles.eyebrow}>SIR. NETWORK / ADMIN</span>
          <h1>Administrator workspace<span className="sir-dot">.</span></h1>
          <p>Review the persisted network counts, moderation queues, and audit activity available to your administrator account.</p>
        </div>
        <div className={styles.heroActions}><Link className="sir-btn sir-btn-lime" href="/analytics"><ChartNoAxesCombined size={18} aria-hidden="true" />View analytics</Link>
        <button className="sir-btn sir-btn-out" type="button" onClick={() => { setCatalogRefreshToken((value) => value + 1); void load(); }} disabled={loading}>{loading ? 'Refreshing…' : 'Refresh data'}</button></div>
      </header>
      {error ? <p className={styles.error} role="alert">{error}</p> : null}
      <section className={styles.metrics} aria-label="Network totals">
        <div className={styles.metric}><span>Users</span><strong>{snapshot?.users ?? '—'}</strong></div>
        <div className={styles.metric}><span>Channels</span><strong>{snapshot?.channels ?? '—'}</strong></div>
        <div className={styles.metric}><span>Reports</span><strong>{snapshot?.reports.length ?? '—'}</strong></div>
        <div className={styles.metric}><span>Audit entries</span><strong>{snapshot?.audit.length ?? '—'}</strong></div>
      </section>
      <LiveHubCatalog refreshToken={catalogRefreshToken} />
      <DiscoverPolls refreshToken={catalogRefreshToken} />
      <div className={styles.grid}>
        <section className={styles.panel} aria-labelledby="reports-title">
          <div><span className={styles.eyebrow}>MODERATION</span><h2 id="reports-title">Content reports</h2></div>
          {snapshot?.reports.length ? <ul className={styles.list}>{snapshot.reports.slice(0, 12).map((row, index) => <li key={String(row.id ?? `${row.record_id ?? 'record'}-${index}`)}><strong>{rowLabel(row, 'Reported record')}</strong><span>Report #{row.id ?? '—'} · {dateLabel(row.created)}</span></li>)}</ul> : <p className={styles.muted}>No content reports are currently returned.</p>}
        </section>
        <section className={styles.panel} aria-labelledby="message-reports-title">
          <div><span className={styles.eyebrow}>MESSAGES</span><h2 id="message-reports-title">Message reports</h2></div>
          {snapshot?.messageReports.length ? <ul className={styles.list}>{snapshot.messageReports.slice(0, 12).map((row, index) => <li key={String(row.id ?? `${row.message_id ?? 'message'}-${index}`)}><strong>{rowLabel(row, 'Reported message')}</strong><span>Report #{row.id ?? '—'} · {dateLabel(row.created)}</span></li>)}</ul> : <p className={styles.muted}>No message reports are currently returned.</p>}
        </section>
        <section className={`${styles.panel} ${styles.wide}`} aria-labelledby="audit-title">
          <div><span className={styles.eyebrow}>AUDIT</span><h2 id="audit-title">Recent activity</h2></div>
          {snapshot?.audit.length ? <ul className={styles.list}>{snapshot.audit.slice(0, 20).map((row, index) => <li key={String(row.id ?? `audit-${index}`)}><strong>{rowLabel(row, 'Audit event')}</strong><span>Entry #{row.id ?? '—'} · {dateLabel(row.created)}</span></li>)}</ul> : <p className={styles.muted}>No audit entries are currently returned.</p>}
        </section>
      </div>
    </>
  );
}
