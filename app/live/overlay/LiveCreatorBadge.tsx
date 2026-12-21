'use client';

import { Eye, Star, X } from 'lucide-react';
import { followLabel, type LiveProfileState } from '../../../components/live-social/useLiveProfile';
import { liveFont } from './liveFont';
import styles from './LiveCreatorBadge.module.css';

type LiveCreatorBadgeProps = {
  /** The host's handle from the live session; null until it is known (or when the session has none). */
  handle: string | null;
  /** Shown when there is no profile to name the host. */
  fallbackName: string;
  profile: LiveProfileState;
  reconnecting: boolean;
  viewerCount: number | null;
  topSupporter?: { sender: string; coins: number } | null;
  onOpenProfile: () => void;
  /** Leaves the stream (the close button, top right). */
  onExit: () => void;
};

/* The viewer room's top header bar, TikTok Live style, from data the room already has. Left: a pill with the host's
   avatar (or initial), name, live state and a Follow toggle, with the top supporter under it. Right: how many are
   watching and the close button. */
export default function LiveCreatorBadge({ handle, fallbackName, profile: state, reconnecting, viewerCount, topSupporter, onOpenProfile, onExit }: LiveCreatorBadgeProps) {
  const { profile, busy, toggleFollow } = state;
  const name = profile?.name || profile?.handle || handle || fallbackName;
  const initial = name.slice(0, 1).toUpperCase();
  const viewers = viewerCount == null ? null : `${viewerCount.toLocaleString()} ${viewerCount === 1 ? 'viewer' : 'viewers'}`;
  const followed = Boolean(profile?.following || profile?.follow_request_pending);

  return <header className={`${styles.header} ${liveFont.variable}`}>
    <div className={styles.left}>
      <div className={styles.pill}>
        <button className={styles.identity} type="button" onClick={onOpenProfile} disabled={!handle} aria-label={`Open ${name}'s profile`}>
          <span className={styles.avatar} aria-hidden="true">{profile?.avatar ? <img src={profile.avatar} alt="" /> : initial}</span>
          <span className={styles.names}>
            <strong id="live-title">{name}</strong>
            <small className={`${styles.state} ${reconnecting ? styles.reconnecting : ''}`} role="status"><i aria-hidden="true" />{reconnecting ? 'RECONNECTING' : 'ON AIR'}</small>
          </span>
        </button>
        {profile && !profile.is_me ? <button className={`${styles.follow} ${followed ? styles.following : ''}`} type="button" onClick={() => void toggleFollow()} disabled={busy} aria-pressed={followed}>{followLabel(profile)}</button> : null}
      </div>
      {topSupporter ? <span className={styles.supporter}><Star size={11} aria-hidden="true" />Top supporter @{topSupporter.sender} · {topSupporter.coins.toLocaleString()}</span> : null}
    </div>
    <div className={styles.right}>
      <span className={styles.viewers} aria-label={viewers ?? 'Viewer count loading'}><Eye size={14} aria-hidden="true" />{viewerCount == null ? '…' : viewerCount.toLocaleString()}</span>
      <button className={styles.close} type="button" onClick={onExit} aria-label="Leave the live stream and browse the Live Hub"><X size={18} aria-hidden="true" /></button>
    </div>
  </header>;
}
