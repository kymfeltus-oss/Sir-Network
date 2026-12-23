'use client';

import { ChartNoAxesColumn, ChevronDown, CirclePlay, Compass, Crosshair, House, Image as ImageIcon, Layers, Link2, LogOut, Menu, Radio, Settings, Timer, Video, type LucideIcon } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import LogoutButton from '../_sir/LogoutButton';
import styles from './AdminSideMenu.module.css';

type ToolLink = { id: string; href: string; label: string; icon: LucideIcon; productionOnly?: true };

/** Connections opens the restream destinations on the broadcast page; Streams opens the live room. */
const TOOL_LINKS: ToolLink[] = [
  { id: 'analytics', href: '/analytics', label: 'Analytics', icon: ChartNoAxesColumn },
  { id: 'cockpit', href: '/owner/cockpit', label: 'Cockpit', icon: Crosshair },
  { id: 'graphics', href: '/owner/graphics', label: 'Graphics', icon: ImageIcon },
  { id: 'broadcast', href: '/owner/control', label: 'Broadcast', icon: Radio },
  { id: 'connections', href: '/owner/control#restream-destinations', label: 'Connections', icon: Link2 },
  { id: 'countdown', href: '/owner/countdown', label: 'Countdown', icon: Timer, productionOnly: true },
  { id: 'background', href: '/owner/background', label: 'Backgrounds', icon: Layers },
  { id: 'camera', href: '/owner/publish/camera', label: 'Cameras', icon: Video },
  { id: 'streams', href: '/live', label: 'Streams', icon: Radio },
];

/** The left menu of the admin workspace and, with `production`, of the production pages. Those have no site header, so
    their menu also leads back to the site. */
export default function AdminSideMenu({ active, production = false, signedIn = true }: { active: string; production?: boolean; signedIn?: boolean }) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [adminOpen, setAdminOpen] = useState(true);
  const current = (id: string) => active === id ? 'page' as const : undefined;
  return <aside className={`${styles.side} ${production ? styles.production : ''}`}>
    <button className={styles.menuToggle} type="button" aria-expanded={menuOpen} aria-controls="admin-menu" onClick={() => setMenuOpen(open => !open)}><Menu aria-hidden="true" />{production ? 'Production menu' : 'Admin menu'}<ChevronDown className={styles.chevron} aria-hidden="true" /></button>
    <nav className={styles.sideNav} id="admin-menu" aria-label="Admin and production" data-open={menuOpen}>
      {production ? <Link href="/"><Compass aria-hidden="true" />Discover</Link> : null}
      <Link href="/admin/overview" aria-current={current('overview')}><House aria-hidden="true" />Overview</Link>
      <div className={styles.group}>
        <button type="button" aria-expanded={adminOpen} aria-controls="admin-group" onClick={() => setAdminOpen(open => !open)}><Settings aria-hidden="true" />Admin<ChevronDown className={styles.chevron} aria-hidden="true" /></button>
        <div id="admin-group" hidden={!adminOpen}><Link className={styles.child} href="/admin" aria-current={current('videos')}><CirclePlay aria-hidden="true" />Live Hub Videos</Link></div>
      </div>
      {TOOL_LINKS.filter(item => production || !item.productionOnly).map(({ id, href, label, icon: Icon }) => <Link key={id} href={href} aria-current={current(id)}><Icon aria-hidden="true" />{label}</Link>)}
      {signedIn ? <div className={styles.logout}><LogOut aria-hidden="true" /><LogoutButton /></div> : null}
    </nav>
  </aside>;
}
