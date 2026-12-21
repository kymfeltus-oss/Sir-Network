'use client';

import { useState } from 'react';
import styles from './SiteShell.module.css';

export default function LogoutButton() {
  const [busy, setBusy] = useState(false);

  return (
    <form className={styles.logoutWrap} onSubmit={async (event) => {
      event.preventDefault();
      setBusy(true);
      await fetch('/api/logout', { method: 'POST', credentials: 'include', headers: { Accept: 'application/json' } }).catch(() => undefined);
      window.location.assign('/account');
    }}>
      <button className={styles.logout} type="submit" disabled={busy} aria-label="Log out">
        {busy ? 'Logging out…' : 'Log out'}
      </button>
    </form>
  );
}
