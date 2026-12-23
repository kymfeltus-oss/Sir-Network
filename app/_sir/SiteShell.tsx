import Link from 'next/link';
import type { ReactNode } from 'react';
import { SirIcon, type SirIconName } from './icons';
import LogoutButton from './LogoutButton';
import ProfileCircle from './ProfileCircle';
import { canAdmin, type SirSession } from './session';
import styles from './SiteShell.module.css';

export type SiteSection = 'discover' | 'live' | 'social' | 'society' | 'people' | 'you' | 'wallet' | 'admin' | null;
export type SiteMenuItem = { href: string; label: string; active?: boolean };
/** A brand image shown in place of the text wordmark, drawn whole at its own aspect ratio. */
export type SiteBrandLogo = { src: string; width: number; height: number };

function accountHref(session: SirSession, returnTo: string) {
  return session.user ? '/social/profile' : `/account?mode=login&returnTo=${encodeURIComponent(returnTo)}`;
}

/**
 * The shared SIR. NETWORK header: wordmark, optional section content, search, the profile circle, and the secondary-link drawer.
 * The five primary destinations live in SiteNav so the header stays compact at every viewport.
 */
export function SiteHeader({ session, returnTo = '/', tone = 'dark', flush = false, menuItems, menuLabel = 'Explore all network pages', brandLogo, accountInMenu = false, children }: { session: SirSession; returnTo?: string; tone?: 'dark' | 'light'; flush?: boolean; menuItems?: SiteMenuItem[]; menuLabel?: string; brandLogo?: SiteBrandLogo; accountInMenu?: boolean; children?: ReactNode }) {
  const accountLink: SiteMenuItem = { href: accountHref(session, returnTo), label: session.user ? `You / ${session.user.handle}` : 'Sign in' };
  const primaryHrefs = new Set(['/', '/live', '/social?view=feed', '/society', '/wallet']);
  const secondaryLinks: SiteMenuItem[] = [
    { href: '/social?view=stories', label: 'Stories' },
    { href: '/social?view=people', label: 'People' },
    { href: '/account?mode=settings', label: 'Settings' },
    accountLink
  ];
  const menuLinks = [...(menuItems || []), ...secondaryLinks]
    .filter(item => !primaryHrefs.has(item.href))
    .filter((item, index, items) => items.findIndex(candidate => candidate.href === item.href) === index);
  return (
    <>
      <a className={styles.skip} href="#main">Skip to content</a>
      <header className={`${styles.top} ${tone === 'light' ? styles.light : ''} ${flush ? styles.flush : ''} ${brandLogo ? styles.brandTop : ''}`}>
        <Link className={`${styles.logo} ${brandLogo ? styles.brandLogo : ''}`} href="/" aria-label="SIR. NETWORK home">
          {brandLogo ? <img src={brandLogo.src} width={brandLogo.width} height={brandLogo.height} alt="" fetchPriority="high" /> : <>SIR<span className={styles.dot}>.</span><small>NETWORK</small></>}
        </Link>
        {children ? <div className={styles.extra}>{children}</div> : null}
        <div className={styles.headtools}>
          <Link className={styles.iconbtn} href="/social?view=people" aria-label="Search" title="Search"><SirIcon name="search" /></Link>
          <ProfileCircle session={session} href={accountLink.href} />
          <details className={styles.menu}>
            <summary className={`${styles.iconbtn} ${styles.menuToggle}`} aria-label={menuLabel} title={menuLabel}><span className={styles.hamburger} aria-hidden="true"><i /><i /><i /></span></summary>
            <div className={styles.menuPanel}>
              <span className={styles.menuTitle}>{menuLabel}</span>
              {menuLinks.map(item => <Link key={item.href} href={item.href} aria-current={item.active ? 'page' : undefined}>{item.label}</Link>)}
              {session.user ? <LogoutButton /> : null}
            </div>
          </details>
        </div>
      </header>
    </>
  );
}

const tabs: Array<{ key: Exclude<SiteSection, null>; label: string; icon: SirIconName }> = [
  { key: 'discover', label: 'Discover', icon: 'discover' },
  { key: 'live', label: 'Live', icon: 'live' },
  { key: 'social', label: 'SIR Social', icon: 'social' },
  { key: 'society', label: 'SIR Society', icon: 'circles' },
  { key: 'wallet', label: 'Wallet', icon: 'wallet' }
];

const adminTab: { key: 'admin'; label: string; icon: SirIconName } = { key: 'admin', label: 'Admin', icon: 'studio' };

function tabHref(key: Exclude<SiteSection, null>, session: SirSession, returnTo: string) {
  if (key === 'discover') return '/';
  if (key === 'live') return '/live';
  if (key === 'social') return '/social?view=feed';
  if (key === 'society') return '/society';
  if (key === 'admin') return '/admin';
  if (key === 'wallet') return '/wallet';
  return accountHref(session, returnTo);
}

/** The SIR. NETWORK navigation, pointed at the current real routes. */
export function SiteNav({ active, session, returnTo = '/' }: { active: SiteSection; session: SirSession; returnTo?: string }) {
  const visibleTabs = canAdmin(session.user) ? [...tabs, adminTab] : tabs;
  return (
    <nav className={styles.nav} aria-label="Main navigation">
      {visibleTabs.map(tab => (
        <Link key={tab.key} href={tabHref(tab.key, session, returnTo)} aria-current={active === tab.key ? 'page' : undefined}>
          <SirIcon name={tab.icon} />{tab.label}
        </Link>
      ))}
    </nav>
  );
}

export function SiteFooter({ className = '' }: { className?: string }) {
  return <footer className={`${styles.footer} ${className}`}>SIR. NETWORK / CULTURE IN MOTION<br />LIVE · PUBLISH · CONNECT · EARN</footer>;
}
