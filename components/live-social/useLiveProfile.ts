'use client';

import { useCallback, useEffect, useState } from 'react';
import type { LiveSocialProfile } from './types';

/* One profile and its follow state, for the Live room's creator badge and profile cards. The badge and the creator's
   profile sheet share one copy, so a Follow in either shows in both. A `null` handle loads nothing. */
export type LiveProfileState = {
  profile: LiveSocialProfile | null;
  loading: boolean;
  loadError: string;
  followError: string;
  busy: boolean;
  toggleFollow: () => Promise<void>;
};

async function responseMessage(response: Response, fallback: string) {
  const body = await response.json().catch(() => ({})) as { error?: string; detail?: string };
  return body.error || body.detail || `${fallback} (${response.status}).`;
}

export function useLiveProfile(handle: string | null): LiveProfileState {
  const [profile, setProfile] = useState<LiveSocialProfile | null>(null);
  const [loading, setLoading] = useState(handle !== null);
  const [loadError, setLoadError] = useState('');
  const [followError, setFollowError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setFollowError('');
    if (handle === null) {
      setProfile(null);
      setLoading(false);
      setLoadError('');
      return;
    }
    const cleanHandle = handle.trim().replace(/^@/, '');
    if (!cleanHandle) {
      setProfile(null);
      setLoading(false);
      setLoadError('This viewer does not have a profile handle available.');
      return;
    }
    let cancelled = false;
    setLoading(true);
    fetch(`/api/social/accounts/${encodeURIComponent(cleanHandle)}`, { credentials: 'include', cache: 'no-store' })
      .then(async response => {
        if (!response.ok) throw new Error(await responseMessage(response, 'Profile unavailable'));
        return response.json() as Promise<LiveSocialProfile>;
      })
      .then(next => { if (!cancelled) { setProfile(next); setLoadError(''); } })
      .catch(cause => { if (!cancelled) { setProfile(null); setLoadError(cause instanceof Error ? cause.message : 'Profile unavailable.'); } })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [handle]);

  const toggleFollow = useCallback(async () => {
    if (!profile || busy || profile.is_me) return;
    setBusy(true);
    setFollowError('');
    try {
      const active = !profile.following && !profile.follow_request_pending;
      const response = await fetch(`/api/social/accounts/${profile.id}/follow`, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ active }) });
      if (!response.ok) throw new Error(await responseMessage(response, 'Follow state could not be saved'));
      const result = await response.json() as { following?: boolean; requested?: boolean };
      setProfile(current => current ? { ...current, following: Boolean(result.following), follow_request_pending: Boolean(result.requested) } : current);
    } catch (cause) {
      setFollowError(cause instanceof Error ? cause.message : 'Follow state could not be saved.');
    } finally {
      setBusy(false);
    }
  }, [busy, profile]);

  return { profile, loading, loadError, followError, busy, toggleFollow };
}

export function followLabel(profile: LiveSocialProfile) {
  return profile.following ? 'Following' : profile.follow_request_pending ? 'Requested' : profile.private ? 'Request to follow' : 'Follow';
}
