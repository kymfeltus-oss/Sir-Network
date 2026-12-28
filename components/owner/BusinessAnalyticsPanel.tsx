'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Download } from 'lucide-react';
import { ANALYTICS_RANGES, buildAnalyticsReport, reportWindow, type AnalyticsRange, type BusinessAnalytics } from '@/lib/owner/analytics-report';
import PlatformLock, { type PlatformStatus } from './PlatformLock';
import pageStyles from './BusinessAnalyticsPage.module.css';
import panelStyles from './BusinessAnalyticsPanel.module.css';

const shortDate = (seconds: number, year: boolean) => new Date(seconds * 1000).toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...(year ? { year: 'numeric' as const } : {}) });

/** "Nov 22 – Dec 22, 2026", with both years when they differ. */
function pageWindow(data: BusinessAnalytics) {
  if (data.from == null) return reportWindow(data);
  const sameYear = new Date(data.from * 1000).getFullYear() === new Date(data.to * 1000).getFullYear();
  return `${shortDate(data.from, !sameYear)} – ${shortDate(data.to, true)}`;
}

/** A report table cell as a number, for the length of its bar. */
const cellNumber = (cell: string) => Number(cell.replace(/,/g, '')) || 0;

/**
 * Audience totals, and for the Platform Administrator revenue and the PDF as well. Loads once per period chosen; it never polls.
 * `page` is the full-page layout of /analytics; without it this is the panel in the Production Cockpit. Same data, figures and PDF.
 */
export default function BusinessAnalyticsPanel({ page = false }: { page?: boolean }) {
  const styles = page ? pageStyles : panelStyles;
  const [range, setRange] = useState<AnalyticsRange>('30d');
  const [data, setData] = useState<BusinessAnalytics & { platform: PlatformStatus } | null>(null);
  const [error, setError] = useState('');
  const [preparing, setPreparing] = useState(false);
  const [pdfError, setPdfError] = useState('');
  const request = useRef<AbortController | null>(null);

  const load = useCallback(async (next: AnalyticsRange) => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setError('');
    try {
      const response = await fetch(`/api/owner/analytics?range=${next}`, { cache: 'no-store', credentials: 'include', signal: controller.signal });
      if (!response.ok) throw new Error('Analytics could not be loaded.');
      const body = await response.json() as BusinessAnalytics & { platform: PlatformStatus };
      if (!controller.signal.aborted) setData(body);
    } catch {
      if (!controller.signal.aborted) setError('Analytics could not be loaded.');
    }
  }, []);

  useEffect(() => {
    void load(range);
    return () => request.current?.abort();
  }, [load, range]);

  // Numbers from the previous period are never shown, or exported, under the newly chosen one.
  const current = data?.range === range ? data : null;
  const full = Boolean(data?.money);
  const sections = useMemo(() => current ? buildAnalyticsReport(current) : [], [current]);

  const download = async () => {
    if (!current) return;
    setPreparing(true);
    setPdfError('');
    try {
      // The server hands over the figures for a file, and logs it.
      const response = await fetch('/api/platform/exports', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind: 'analytics', range: current.range }) });
      if (!response.ok) throw new Error('The export was refused.');
      const report = await response.json() as BusinessAnalytics;
      const { createAnalyticsPdf } = await import('@/lib/owner/analytics-pdf');
      const bytes = await createAnalyticsPdf(report);
      const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'application/pdf' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = `SIR-Network-Report-${current.range}-${new Date(current.to * 1000).toISOString().slice(0, 10)}.pdf`;
      document.body.append(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch {
      setPdfError('The PDF could not be created. Try again.');
    } finally {
      setPreparing(false);
    }
  };

  return <section className={styles.panel} aria-labelledby="business-analytics-title">
    <header className={styles.heading}>
      <div>
        {page
          ? <h1 id="business-analytics-title">{full ? <>Sponsor, Advertiser &amp; Investor Analytics</> : 'Audience Analytics'}<i>.</i></h1>
          : <h2 id="business-analytics-title">{full ? 'Sponsor, Advertiser and Investor Analytics' : 'Audience Analytics'}</h2>}
        <p role="status">{current ? page ? pageWindow(current) : reportWindow(current) : error ? '' : 'Loading…'}</p>
      </div>
      <div className={styles.controls}>
        <div className={styles.ranges} role="group" aria-label="Reporting period">
          {ANALYTICS_RANGES.map(item => <button key={item.key} type="button" aria-pressed={item.key === range} onClick={() => setRange(item.key)}>{item.label}</button>)}
        </div>
        {full ? <button className={styles.download} type="button" disabled={!current || preparing} onClick={() => void download()}>
          <Download size={16} aria-hidden="true" />{preparing ? 'Preparing PDF…' : 'Download Letterhead PDF'}
        </button> : null}
      </div>
    </header>
    <PlatformLock className={styles.footnote} status={data?.platform} what="Revenue and the PDF report" next={page ? '/analytics' : '/owner/cockpit'} />
    {pdfError ? <p className={styles.error} role="alert">{pdfError}</p> : null}
    {error && !current ? <p className={styles.error} role="alert">{error} <button type="button" onClick={() => void load(range)}>Try again</button></p> : null}
    {sections.map(section => <section key={section.id} className={styles.section} aria-labelledby={`analytics-${section.id}`}>
      <div className={styles.sectionHeading}>{page
        ? <><h2 id={`analytics-${section.id}`}>{section.title.replace(' and ', ' & ')}</h2><p>{section.summary.replace(', ', ' · ').replace('monthly recurring revenue', 'MRR')}</p></>
        : <><h3 id={`analytics-${section.id}`}>{section.title}</h3><p>{section.summary}</p></>}</div>
      <dl className={styles.metrics} data-section={section.id}>
        {section.metrics.map(metric => <div key={metric.label} data-kind={metric.kind}>
          <dt>{metric.label}</dt><dd className={styles.value}>{metric.value}</dd><dd className={styles.note}>{metric.note}</dd>
        </div>)}
      </dl>
      <div className={styles.tables}>
        {section.tables.map(table => {
          const barColumn = page ? table.columns.indexOf('Impressions') : -1;
          const barMax = barColumn < 0 ? 0 : Math.max(1, ...table.rows.map(row => cellNumber(row[barColumn])));
          return <div key={table.title} className={styles.tableWrap}>
          <table>
            <caption>{table.title}</caption>
            <thead><tr>{table.columns.map((column, index) => <th key={column} scope="col" data-bar={index === barColumn || undefined}>{column}</th>)}</tr></thead>
            <tbody>
              {table.rows.map(row => <tr key={row[0]} data-total={row[0] === 'Total' || undefined}>{row.map((cell, index) => index === 0 ? <th key={index} scope="row">{cell}</th> :
                index === barColumn ? <td key={index} data-bar><span>{cell}<i aria-hidden="true"><b style={{ width: `${cellNumber(cell) / barMax * 100}%` }} /></i></span></td> : <td key={index}>{cell}</td>)}</tr>)}
              {table.rows.length ? null : <tr><td className={styles.empty} colSpan={table.columns.length}>{table.empty}</td></tr>}
            </tbody>
          </table>
        </div>;
        })}
      </div>
      {section.notes.map(note => <p key={note} className={styles.footnote}>{note}</p>)}
    </section>)}
  </section>;
}
