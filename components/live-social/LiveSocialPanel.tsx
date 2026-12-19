'use client';

import { canProduce, useSirSession } from '../../app/_sir/session';
import { useState } from 'react';
import LiveAudiencePanel from './LiveAudiencePanel';
import LiveModerationPanel from './LiveModerationPanel';
import styles from './LiveSocial.module.css';

type LiveSocialPanelProps = {
  hostHandle?: string;
  liveUrl?: string;
  showModeration?: boolean;
};

/**
 * Mountable social surface for the Live room. It intentionally does not own
 * video, guest, monetization, or live-session lifecycle state.
 */
export default function LiveSocialPanel({ hostHandle, liveUrl, showModeration = true }: LiveSocialPanelProps) {
  const session = useSirSession();
  const owner = canProduce(session.user);
  const [visible, setVisible] = useState(true);
  if (!visible) return <button className={styles.restoreButton} type="button" onClick={() => setVisible(true)} aria-label="Show live social panel">Show</button>;
  return <div className={styles.suite} data-live-social="true">
    <LiveAudiencePanel hostHandle={hostHandle} liveUrl={liveUrl} onHide={() => setVisible(false)} />
    {showModeration && owner ? <LiveModerationPanel /> : null}
  </div>;
}

export { LiveAudiencePanel, LiveModerationPanel };
export { default as LiveProfileCard } from './LiveProfileCard';
export { default as LiveShareButton } from './LiveShareButton';
