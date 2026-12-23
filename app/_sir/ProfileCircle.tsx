'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import type { SirSession } from './session';
import styles from './SiteShell.module.css';

/** The account button in the header: the member's photo (or first letter) in a gold ring, or "Sign in" for visitors. */
export default function ProfileCircle({ session, href }: { session: SirSession; href: string }) {
  const [failed, setFailed] = useState(false);
  const avatar = session.user?.avatar_url || '';
  useEffect(() => setFailed(false), [avatar]);
  // Holds the circle's place while the session loads, so the header doesn't shift.
  if (session.status === 'loading') return <span className={styles.profileCircle} aria-hidden="true" />;
  if (!session.user) return <Link className={styles.signIn} href={href}>Sign in</Link>;
  const label = `Your profile, @${session.user.handle}`;
  return <Link className={styles.profileCircle} href={href} aria-label={label} title={label}>
    {avatar && !failed
      ? <img src={avatar} alt="" width={44} height={44} onError={() => setFailed(true)} />
      : <span aria-hidden="true">{(session.user.name || session.user.handle || '?').slice(0, 1).toUpperCase()}</span>}
  </Link>;
}
