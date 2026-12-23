'use client';

import { ChartNoAxesColumn, ChevronDown, CirclePlay, Crosshair, Crown, House, Image as ImageIcon, Layers, Link2, LogOut, Menu, Radio, Search, Settings, UsersRound, Video, Wallet, type LucideIcon } from 'lucide-react';
import Link from 'next/link';
import { useState, type ReactNode } from 'react';
import LogoutButton from '../_sir/LogoutButton';
import ProfileCircle from '../_sir/ProfileCircle';
import { canAdmin, useSirSession } from '../_sir/session';
import { goalFont, liveFont } from '../live/overlay/liveFont';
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

/** Connections opens the restream destinations on the broadcast page; Streams opens the live room. */
const TOOL_LINKS: NavItem[] = [
  { href: '/analytics', label: 'Analytics', icon: ChartNoAxesColumn },
  { href: '/owner/cockpit', label: 'Cockpit', icon: Crosshair },
  { href: '/owner/graphics', label: 'Graphics', icon: ImageIcon },
  { href: '/owner/control', label: 'Broadcast', icon: Radio },
  { href: '/owner/control#restream-destinations', label: 'Connections', icon: Link2 },
  { href: '/owner/background', label: 'Backgrounds', icon: Layers },
  { href: '/owner/publish/camera', label: 'Cameras', icon: Video },
  { href: '/live', label: 'Streams', icon: Radio },
];

/** The admin workspace's own header and sidebar. An /admin page mounts only for an administrator (the API enforces it).
    Analytics is also open to producers and has already been authorized on the server (app/analytics/page.tsx), so it is shown as is. */
export default function AdminShell({ active, children }: { active: AdminSection; children: ReactNode }) {
  const session = useSirSession();
  const [menuOpen, setMenuOpen] = useState(false);
  const [adminOpen, setAdminOpen] = useState(true);
  const isAdmin = canAdmin(session.user);
  const signIn = `/account?mode=login&returnTo=${encodeURIComponent(RETURN_TO[active])}`;

  let content = children;
  if (active === 'analytics') content = children;
  else if (session.status === 'loading') content = <p className={styles.status} role="status">Checking administrator access…</p>;
  else if (!session.user) content = <section className={styles.notice}><h1>Sign in to continue.</h1><p>Administrator tools are available only to authenticated admin accounts.</p><Link className="sir-btn sir-btn-lime" href={signIn}>Open account</Link></section>;
  else if (!isAdmin) content = <section className={styles.notice}><h1>Administrator access required.</h1><p>This account does not have the administrator flag required by the admin service.</p><Link className="sir-btn sir-btn-out" href="/">Back to SIR. NETWORK</Link></section>;

  return <div className={`${styles.page} ${liveFont.variable} ${goalFont.variable}`} data-section={active}>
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
      <aside className={styles.side}>
        <button className={styles.menuToggle} type="button" aria-expanded={menuOpen} aria-controls="admin-menu" onClick={() => setMenuOpen(open => !open)}><Menu aria-hidden="true" />Admin menu<ChevronDown className={styles.chevron} aria-hidden="true" /></button>
        <nav className={styles.sideNav} id="admin-menu" aria-label="Admin and production" data-open={menuOpen}>
          <Link href="/admin/overview" aria-current={active === 'overview' ? 'page' : undefined}><House aria-hidden="true" />Overview</Link>
          <div className={styles.group}>
            <button type="button" aria-expanded={adminOpen} aria-controls="admin-group" onClick={() => setAdminOpen(open => !open)}><Settings aria-hidden="true" />Admin<ChevronDown className={styles.chevron} aria-hidden="true" /></button>
            <div id="admin-group" hidden={!adminOpen}><Link className={styles.child} href="/admin" aria-current={active === 'videos' ? 'page' : undefined}><CirclePlay aria-hidden="true" />Live Hub Videos</Link></div>
          </div>
          {TOOL_LINKS.map(({ href, label, icon: Icon }) => <Link key={href} href={href} aria-current={active === 'analytics' && href === '/analytics' ? 'page' : undefined}><Icon aria-hidden="true" />{label}</Link>)}
          {session.user ? <div className={styles.logout}><LogOut aria-hidden="true" /><LogoutButton /></div> : null}
        </nav>
      </aside>
      <main className={styles.main} id="main" tabIndex={-1}>{content}</main>
    </div>
  </div>;
}
