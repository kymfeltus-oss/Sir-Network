'use client';

import { useState } from 'react';
import styles from './SiteShell.module.css';

export default function LogoutButton() {
  const [busy, setBusy] = useState(false);

  return (
    <form className={styles.logoutWrap} method="post" action="/api/logout" onSubmit={() => setBusy(true)}>
      <button className={styles.logout} type="submit" disabled={busy} aria-label="Log out">
        {busy ? 'Logging out…' : 'Log out'}
      </button>
    </form>
  );
}
