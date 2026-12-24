'use client';

import { Bot, ChartNoAxesColumn, ChevronDown, CirclePlay, Coins, ExternalLink, FileText, Handshake, House, Image as ImageIcon, Inbox, Layers, LogOut, Menu, Plus, Radio, Settings, Share2, SlidersHorizontal, SquarePlay, Timer, UsersRound, Video, Vote, type LucideIcon } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import LogoutButton from '../_sir/LogoutButton';
import styles from './AdminSideMenu.module.css';

/** `id` marks the page a link belongs to. Links into a section of a page have none: the page itself is what is current. */
type MenuLink = { id?: string; href: string; label: string; icon: LucideIcon; button?: true };
type MenuGroup = { id: string; label: string; icon: LucideIcon; links: MenuLink[]; more?: { label: string; links: MenuLink[] } };

const GROUPS: MenuGroup[] = [
  {
    id: 'admin', label: 'Admin', icon: Settings, links: [
      { id: 'videos', href: '/admin', label: 'Live Hub Videos', icon: SquarePlay },
      { href: '/admin?add=video', label: 'Add Video', icon: Plus, button: true },
      { href: '/admin/overview#discover-polls', label: 'Discover Polls', icon: Vote },
      { href: '/admin/overview#reports', label: 'Reports & Audit Logs', icon: FileText },
      { href: '/admin/overview#street-committee-desk', label: 'Street Committee Desk', icon: Inbox },
      { href: '/admin/overview#stream-destinations', label: 'Stream Destinations', icon: Share2 },
      { href: '/owner/cockpit#community-automation', label: 'Community Automation', icon: Bot },
    ],
  },
  {
    id: 'production', label: 'Production Dashboard', icon: Radio, links: [
      { id: 'cockpit', href: '/owner/cockpit', label: 'Live Production', icon: Radio },
      { href: '/owner/cockpit#live-operations', label: 'Live Operations', icon: Settings },
      { href: '/owner/cockpit#street-committee-desk', label: 'Street Committee Desk', icon: Inbox },
      { id: 'broadcast', href: '/owner/control', label: 'Broadcast Manager', icon: Video },
      { id: 'graphics', href: '/owner/graphics', label: 'Graphics Studio', icon: ImageIcon },
    ],
    more: {
      label: 'Studio Setup', links: [
        { id: 'background', href: '/owner/background', label: 'Backgrounds', icon: Layers },
        { id: 'camera', href: '/owner/publish/camera', label: 'Cameras', icon: SlidersHorizontal },
        { id: 'countdown', href: '/owner/countdown', label: 'Countdown', icon: Timer },
      ],
    },
  },
  {
    id: 'analytics-group', label: 'Analytics & Revenue', icon: ChartNoAxesColumn, links: [
      { href: '/analytics#analytics-sponsor', label: 'Audience & Engagement', icon: UsersRound },
      { href: '/owner/cockpit#earnings', label: 'Revenue & Earnings', icon: Coins },
      { id: 'analytics', href: '/analytics', label: 'Sponsor & Investor Reports', icon: Handshake },
    ],
  },
];

/** The left menu of every admin and production page. */
export default function AdminSideMenu({ active, signedIn = true }: { active: string; signedIn?: boolean }) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [closed, setClosed] = useState<string[]>([]);
  const toggle = (id: string) => setClosed(current => current.includes(id) ? current.filter(item => item !== id) : [...current, id]);
  const link = ({ id, href, label, icon: Icon, button }: MenuLink) => <Link key={href} className={button ? styles.add : undefined} href={href} aria-current={id && id === active ? 'page' : undefined} onClick={() => setMenuOpen(false)}><Icon aria-hidden="true" />{label}</Link>;

  return <aside className={styles.side}>
    <button className={styles.menuToggle} type="button" aria-expanded={menuOpen} aria-controls="admin-menu" onClick={() => setMenuOpen(open => !open)}><Menu aria-hidden="true" />Admin menu<ChevronDown className={styles.chevron} aria-hidden="true" /></button>
    <nav className={styles.sideNav} id="admin-menu" aria-label="Admin and production" data-open={menuOpen}>
      {link({ href: '/', label: 'Discover', icon: CirclePlay })}
      {link({ id: 'overview', href: '/admin/overview', label: 'Overview', icon: House })}
      {GROUPS.map(({ id, label, icon: Icon, links, more }) => {
        const open = !closed.includes(id);
        return <div key={id} className={styles.group} data-group={id}>
          <button type="button" aria-expanded={open} aria-controls={`menu-${id}`} onClick={() => toggle(id)}><Icon aria-hidden="true" />{label}<ChevronDown className={styles.chevron} aria-hidden="true" /></button>
          <div className={styles.links} id={`menu-${id}`} hidden={!open}>
            {links.map(link)}
            {more ? <div role="group" aria-label={more.label}><p className={styles.subheading} aria-hidden="true">{more.label}</p>{more.links.map(link)}</div> : null}
          </div>
        </div>;
      })}
      <div className={styles.group}>{link({ href: '/live', label: 'View Live Room', icon: ExternalLink })}</div>
      {signedIn ? <div className={`${styles.group} ${styles.logout}`}><LogOut aria-hidden="true" /><LogoutButton /></div> : null}
    </nav>
  </aside>;
}
