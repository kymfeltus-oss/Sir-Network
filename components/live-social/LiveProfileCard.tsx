'use client';

import { useCallback, useEffect, useState } from 'react';
import type { LiveSocialProfile } from './types';
import styles from './LiveSocial.module.css';

type LiveProfileCardProps = {
  handle: string;
  onClose?: () => void;
  compact?: boolean;
};

async function responseMessage(response: Response, fallback: string) {
  const body = await response.json().catch(() => ({})) as { error?: string; detail?: string };
  return body.error || body.detail || `${fallback} (${response.status}).`;
}

function initial(profile: LiveSocialProfile) {
  return (profile.name || profile.handle || '?').slice(0, 1).toUpperCase();
}

export default function LiveProfileCard({ handle, onClose, compact = false }: LiveProfileCardProps) {
  const [profile, setProfile] = useState<LiveSocialProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    const cleanHandle = handle.trim().replace(/^@/, '');
    if (!cleanHandle) {
      setError('This viewer does not have a profile handle available.');
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const response = await fetch(`/api/social/accounts/${encodeURIComponent(cleanHandle)}`, { credentials: 'include', cache: 'no-store' });
      if (!response.ok) throw new Error(await responseMessage(response, 'Profile unavailable'));
      setProfile(await response.json() as LiveSocialProfile);
      setError('');
    } catch (cause) {
      setProfile(null);
      setError(cause instanceof Error ? cause.message : 'Profile unavailable.');
    } finally {
      setLoading(false);
    }
  }, [handle]);

  useEffect(() => { void load(); }, [load]);

  const follow = async () => {
    if (!profile || busy || profile.is_me) return;
    setBusy(true);
    try {
      const active = !profile.following && !profile.follow_request_pending;
      const response = await fetch(`/api/social/accounts/${profile.id}/follow`, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ active }) });
      if (!response.ok) throw new Error(await responseMessage(response, 'Follow state could not be saved'));
      const result = await response.json() as { following?: boolean; requested?: boolean };
      setProfile(current => current ? { ...current, following: Boolean(result.following), follow_request_pending: Boolean(result.requested) } : current);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Follow state could not be saved.');
    } finally {
      setBusy(false);
    }
  };

  return <article className={styles.profile} aria-label="Live viewer profile">
    <div className={styles.split}>
      <span className={styles.eyebrow}>VIEWER PROFILE</span>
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
      {!profile.is_me ? <div className={styles.profileActions}><button className={`${styles.button} ${profile.following || profile.follow_request_pending ? '' : styles.primary}`} type="button" onClick={() => void follow()} disabled={busy}>{profile.following ? 'Following' : profile.follow_request_pending ? 'Requested' : profile.private ? 'Request to follow' : 'Follow'}</button>{profile.private && !profile.can_view ? <span className={styles.hint}>Private account. Follow approval is required to view posts.</span> : null}</div> : null}
    </> : <p className={styles.error}>{error || 'Profile unavailable.'}</p>}
  </article>;
}
