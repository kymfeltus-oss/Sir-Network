'use client';

import { CirclePlay, Crown, Layers, Radio, Search, Settings, UsersRound, Wallet, type LucideIcon } from 'lucide-react';
import Link from 'next/link';
import { useEffect, type ReactNode } from 'react';
import ProfileCircle from '../_sir/ProfileCircle';
import { canAdmin, isPlatformAdministrator, useSirSession } from '../_sir/session';
import AdminSideMenu from './AdminSideMenu';
import styles from './AdminShell.module.css';

/** Pages for administrators only. The rest are also open to producers and are authorized on the server before they
    render (app/owner/layout.tsx, app/analytics/page.tsx, app/platform/security/page.tsx), so they are shown as is. */
const ADMIN_ONLY = { videos: '/admin', overview: '/admin/overview' };
const PRODUCTION = { analytics: '/analytics', cockpit: '/owner/cockpit', broadcast: '/owner/control', graphics: '/owner/graphics', countdown: '/owner/countdown', background: '/owner/background', platform: '/platform/security' };
export type AdminSection = keyof typeof ADMIN_ONLY | keyof typeof PRODUCTION;
const RETURN_TO: Record<AdminSection, string> = { ...ADMIN_ONLY, ...PRODUCTION };
type NavItem = { href: string; label: string; icon: LucideIcon };

const SITE_LINKS: NavItem[] = [
  { href: '/', label: 'Discover', icon: CirclePlay },
  { href: '/live', label: 'Live', icon: Radio },
  { href: '/social?view=feed', label: 'SIR Social', icon: UsersRound },
  { href: '/society', label: 'SIR Society', icon: Layers },
  { href: '/wallet', label: 'Wallet', icon: Wallet },
];

const SECTION_WAIT_MS = 10_000;

/** Menu links can lead into a section of a page that appears only once its data has loaded. This brings it into view
    then, unless the visitor has already started to scroll or type. */
function useSectionLink() {
  useEffect(() => {
    const id = decodeURIComponent(window.location.hash.slice(1));
    if (!id) return;
    // Again each time the page changes height: sections above it are still loading, and push it down as they fill in.
    const show = () => document.getElementById(id)?.scrollIntoView({ block: 'start' });
    const observer = new ResizeObserver(show);
    const timer = window.setTimeout(() => stop(), SECTION_WAIT_MS);
    const events = ['wheel', 'touchstart', 'keydown', 'mousedown'] as const;
    const stop = () => {
      observer.disconnect();
      window.clearTimeout(timer);
      events.forEach(name => window.removeEventListener(name, stop));
    };
    observer.observe(document.getElementById('main') ?? document.body);
    events.forEach(name => window.addEventListener(name, stop, { passive: true }));
    return stop;
  }, []);
}

/** The header and left menu of every admin and production page. An /admin page mounts only for an administrator (the
    API enforces it). */
export default function AdminShell({ active, children }: { active: AdminSection; children: ReactNode }) {
  const session = useSirSession();
  useSectionLink();
  const isAdmin = canAdmin(session.user);
  const signIn = `/account?mode=login&returnTo=${encodeURIComponent(RETURN_TO[active])}`;

  let content = children;
  if (!(active in ADMIN_ONLY)) content = children;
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
      <AdminSideMenu active={active} signedIn={Boolean(session.user)} platform={isPlatformAdministrator(session.user)} />
      <main className={styles.main} id="main" tabIndex={-1}>{content}</main>
    </div>
  </div>;
}
