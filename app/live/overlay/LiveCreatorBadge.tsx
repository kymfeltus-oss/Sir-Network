'use client';

import { Eye, Star } from 'lucide-react';
import { followLabel, type LiveProfileState } from '../../../components/live-social/useLiveProfile';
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
};

/* Top-left of the viewer room: who is live, a Follow toggle, the on-air state and how many are watching. */
export default function LiveCreatorBadge({ handle, fallbackName, profile: state, reconnecting, viewerCount, topSupporter, onOpenProfile }: LiveCreatorBadgeProps) {
  const { profile, busy, toggleFollow } = state;
  const name = profile?.name || profile?.handle || handle || fallbackName;
  const initial = name.slice(0, 1).toUpperCase();
  const viewers = viewerCount == null ? null : `${viewerCount.toLocaleString()} ${viewerCount === 1 ? 'viewer' : 'viewers'}`;
  const followed = Boolean(profile?.following || profile?.follow_request_pending);

  return <div className={styles.badge}>
    <div className={styles.card}>
      <button className={styles.identity} type="button" onClick={onOpenProfile} disabled={!handle} aria-label={`Open ${name}'s profile`}>
        <span className={styles.avatar} aria-hidden="true">{profile?.avatar ? <img src={profile.avatar} alt="" /> : initial}</span>
        <span className={styles.names}><strong id="live-title">{name}</strong>{handle ? <small>@{(profile?.handle || handle).replace(/^@/, '')}</small> : null}</span>
      </button>
      {profile && !profile.is_me ? <button className={`${styles.follow} ${followed ? styles.following : ''}`} type="button" onClick={() => void toggleFollow()} disabled={busy} aria-pressed={followed}>{followLabel(profile)}</button> : null}
    </div>
    <div className={styles.meta}>
      <span className={`${styles.status} ${reconnecting ? styles.reconnecting : styles.onAir}`} role="status">{reconnecting ? 'RECONNECTING' : 'ON AIR'}</span>
      <span className={styles.viewers} aria-label={viewers ?? 'Viewer count loading'}><Eye size={13} aria-hidden="true" />{viewerCount == null ? '…' : viewerCount.toLocaleString()}</span>
    </div>
    {topSupporter ? <span className={styles.supporter}><Star size={11} aria-hidden="true" />Top supporter @{topSupporter.sender} · {topSupporter.coins.toLocaleString()}</span> : null}
  </div>;
}
