'use client';

import { followLabel, useLiveProfile, type LiveProfileState } from './useLiveProfile';
import type { LiveSocialProfile } from './types';
import styles from './LiveSocial.module.css';

type LiveProfileCardProps = {
  handle: string;
  onClose?: () => void;
  compact?: boolean;
  /** Heading over the card; the Live room's creator sheet says CREATOR. */
  eyebrow?: string;
  /** A profile already loaded elsewhere (the creator badge), so both show the same follow state. */
  state?: LiveProfileState;
};

function initial(profile: LiveSocialProfile) {
  return (profile.name || profile.handle || '?').slice(0, 1).toUpperCase();
}

export default function LiveProfileCard({ handle, onClose, compact = false, eyebrow = 'VIEWER PROFILE', state }: LiveProfileCardProps) {
  // With `state` given, this card loads nothing of its own.
  const own = useLiveProfile(state ? null : handle);
  const { profile, loading, loadError, followError, busy, toggleFollow } = state ?? own;

  return <article className={styles.profile} aria-label={`${eyebrow.toLowerCase()}`}>
    <div className={styles.split}>
      <span className={styles.eyebrow}>{eyebrow}</span>
      {onClose ? <button className={styles.closeButton} type="button" onClick={onClose}>Close</button> : null}
    </div>
    {loading ? <p className={styles.hint}>Loading profile…</p> : profile ? <>
      <div className={styles.profileTop}>
        <div className={styles.avatar}>{profile.avatar ? <img src={profile.avatar} alt="" /> : initial(profile)}</div>
        <div className={styles.profileName}><h3>{profile.name || profile.handle}</h3><small>@{profile.handle}</small></div>
        {profile.official ? <span className={styles.badge}>Official</span> : null}
      </div>
      {profile.bio && !compact ? <p className={styles.profileBio}>{profile.bio}</p> : null}
      {!compact ? <div className={styles.profileStats}><span><b>{profile.followers.toLocaleString()}</b> followers</span><span><b>{profile.posts.toLocaleString()}</b> posts</span></div> : null}
      {!profile.is_me ? <div className={styles.profileActions}><button className={`${styles.button} ${profile.following || profile.follow_request_pending ? '' : styles.primary}`} type="button" onClick={() => void toggleFollow()} disabled={busy}>{followLabel(profile)}</button>{profile.private && !profile.can_view ? <span className={styles.hint}>Private account. Follow approval is required to view posts.</span> : null}</div> : null}
      {followError ? <p className={styles.error} role="status">{followError}</p> : null}
    </> : <p className={styles.error}>{loadError || 'Profile unavailable.'}</p>}
  </article>;
}
