'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import styles from './EntryShell.module.css';

const socialViews = new Set([
  'feed', 'people', 'activity', 'messages', 'stories', 'highlights', 'reels',
  'circles', 'drafts', 'schedule', 'polls', 'creator'
]);

function routeForHash(hash: string) {
  const value = hash.replace(/^#/, '').toLowerCase();
  if (value === 'live' || value === 'live/join') return value === 'live/join' ? '/live/join' : '/live';
  if (value === 'studio' || value === 'admin/production') return '/owner/cockpit';
  if (value === 'login' || value === 'account') return '/account?mode=login';
  if (value === 'register') return '/account?mode=register';
  if (value === 'you') return '/account?mode=login';
  if (value.startsWith('social')) {
    const view = value.split(/[\/?~]/)[1] || 'feed';
    return `/social?view=${encodeURIComponent(socialViews.has(view) ? view : 'feed')}`;
  }
  return '/social?view=feed';
}

export default function RootEntry() {
  const router = useRouter();

  useEffect(() => {
    router.replace(routeForHash(window.location.hash));
  }, [router]);

  return (
    <main className={styles.shell}>
      <span className={styles.eyebrow}>SIR. NETWORK / REAL ENTRY</span>
      <h1>SIR<span>.</span><br />NETWORK</h1>
      <p>Culture, conversations, creators, and live programming through the active SIR. NETWORK product.</p>
      <nav className={styles.actions} aria-label="SIR Network destinations">
        <a className={styles.primary} href="/social">Open Social</a>
        <a className={styles.secondary} href="/live">Open Live</a>
        <a className={styles.secondary} href="/account?mode=login">Sign in</a>
      </nav>
      <p className={styles.note}>Social and Live use the current server-backed routes. Account access uses the SIR session API.</p>
    </main>
  );
}
