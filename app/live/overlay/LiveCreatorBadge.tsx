'use client';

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
  onOpenProfile: () => void;
};

/* Who is on air, at the top left of the video, clear of the lower thirds: the host's avatar (or initial) and name, with a Follow toggle. */
export default function LiveCreatorBadge({ handle, fallbackName, profile: state, reconnecting, onOpenProfile }: LiveCreatorBadgeProps) {
  const { profile, busy, toggleFollow } = state;
  const name = profile?.name || profile?.handle || handle || fallbackName;
  const initial = name.slice(0, 1).toUpperCase();
  const followed = Boolean(profile?.following || profile?.follow_request_pending);

  return <div className={`${styles.pill} ${liveFont.variable}`}>
    <button className={styles.identity} type="button" onClick={onOpenProfile} disabled={!handle} aria-label={`Open ${name}'s profile`}>
      <span className={styles.avatar} aria-hidden="true">{profile?.avatar ? <img src={profile.avatar} alt="" /> : initial}</span>
      <span className={styles.names}>
        <strong id="live-title">{name}</strong>
        {reconnecting ? <small className={styles.state} role="status">RECONNECTING</small> : null}
      </span>
    </button>
    {profile && !profile.is_me ? <button className={`${styles.follow} ${followed ? styles.following : ''}`} type="button" onClick={() => void toggleFollow()} disabled={busy} aria-pressed={followed}>{followLabel(profile)}</button> : null}
  </div>;
}
