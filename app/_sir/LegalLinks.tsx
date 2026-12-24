import Link from 'next/link';
import styles from './LegalPage.module.css';

const PAGES = [['/privacy', 'Privacy Policy'], ['/terms', 'Terms of Service'], ['/support', 'Support'], ['/account/delete', 'Delete account']] as const;

/** `newTab` keeps a half-filled form open behind the page. */
export default function LegalLinks({ newTab = false, current }: { newTab?: boolean; current?: string }) {
  return <nav className={styles.links} aria-label="Policies and support">
    {PAGES.map(([href, label]) => <Link key={href} href={href} aria-current={current === href ? 'page' : undefined} {...(newTab ? { target: '_blank', rel: 'noopener' } : {})}>{label}</Link>)}
  </nav>;
}
