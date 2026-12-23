'use client';

import { CirclePlay, Crown, Layers, Radio, Search, Settings, UsersRound, Wallet, type LucideIcon } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';
import ProfileCircle from '../_sir/ProfileCircle';
import { canAdmin, useSirSession } from '../_sir/session';
import AdminSideMenu from './AdminSideMenu';
import styles from './AdminShell.module.css';

export type AdminSection = 'videos' | 'overview' | 'analytics';
const RETURN_TO: Record<AdminSection, string> = { videos: '/admin', overview: '/admin/overview', analytics: '/analytics' };
type NavItem = { href: string; label: string; icon: LucideIcon };

const SITE_LINKS: NavItem[] = [
  { href: '/', label: 'Discover', icon: CirclePlay },
  { href: '/live', label: 'Live', icon: Radio },
  { href: '/social?view=feed', label: 'SIR Social', icon: UsersRound },
  { href: '/society', label: 'SIR Society', icon: Layers },
  { href: '/wallet', label: 'Wallet', icon: Wallet },
];

/** The admin workspace's own header and sidebar. An /admin page mounts only for an administrator (the API enforces it).
    Analytics is also open to producers and has already been authorized on the server (app/analytics/page.tsx), so it is shown as is. */
export default function AdminShell({ active, children }: { active: AdminSection; children: ReactNode }) {
  const session = useSirSession();
  const isAdmin = canAdmin(session.user);
  const signIn = `/account?mode=login&returnTo=${encodeURIComponent(RETURN_TO[active])}`;

  let content = children;
  if (active === 'analytics') content = children;
  else if (session.status === 'loading') content = <p className={styles.status} role="status">Checking administrator access…</p>;
  else if (!session.user) content = <section className={styles.notice}><h1>Sign in to continue.</h1><p>Administrator tools are available only to authenticated admin accounts.</p><Link className="sir-btn sir-btn-lime" href={signIn}>Open account</Link></section>;
  else if (!isAdmin) content = <section className={styles.notice}><h1>Administrator access required.</h1><p>This account does not have the administrator flag required by the admin service.</p><Link className="sir-btn sir-btn-out" href="/">Back to SIR. NETWORK</Link></section>;

  return <div className={styles.page} data-section={active}>
    <a className={styles.skip} href="#main">Skip to content</a>
    <header className={styles.top}>
      <Link className={styles.logo} href="/" aria-label="SIR. NETWORK home"><Crown aria-hidden="true" /><span>SIR<i>.</i><small>NETWORK</small></span></Link>
      <nav className={styles.siteNav} aria-label="Main navigation">
        {SITE_LINKS.map(({ href, label, icon: Icon }) => <Link key={href} href={href}><Icon aria-hidden="true" />{label}</Link>)}
        {isAdmin ? <Link href="/admin" aria-current={active === 'videos' ? 'page' : 'true'}><Settings aria-hidden="true" />Admin</Link> : null}
      </nav>
      <div className={styles.tools}>
        <Link className={styles.search} href="/social?view=people" aria-label="Search" title="Search"><Search aria-hidden="true" /></Link>
        <ProfileCircle session={session} href={session.user ? '/social/profile' : signIn} />
      </div>
    </header>
    <div className={styles.body}>
      <AdminSideMenu active={active} signedIn={Boolean(session.user)} />
      <main className={styles.main} id="main" tabIndex={-1}>{content}</main>
    </div>
  </div>;
}
