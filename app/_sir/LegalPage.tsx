'use client';

import type { ReactNode } from 'react';
import LegalLinks from './LegalLinks';
import { useSirSession } from './session';
import { SiteFooter, SiteHeader, SiteNav } from './SiteShell';
import styles from './LegalPage.module.css';

/** The frame of the Privacy, Terms, Support and account deletion pages. */
export default function LegalPage({ path, eyebrow, title, intro, updated, children }: { path: string; eyebrow: string; title: string; intro: ReactNode; updated?: string; children: ReactNode }) {
  const session = useSirSession();
  return <div className={styles.page}>
    <SiteHeader session={session} returnTo={path} />
    <main className={styles.wrap} id="main" tabIndex={-1}>
      <header className={styles.head}>
        <span className={styles.eyebrow}>{eyebrow}</span>
        <h1>{title}<span className="sir-dot">.</span></h1>
        <p>{intro}</p>
        {updated ? <small>Last updated {updated}</small> : null}
      </header>
      <article className={styles.body}>{children}</article>
      <LegalLinks current={path} />
      <SiteFooter />
    </main>
    <SiteNav active={null} session={session} returnTo={path} />
  </div>;
}
