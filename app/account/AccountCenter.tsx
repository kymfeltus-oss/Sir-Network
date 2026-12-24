'use client';

import { ChangeEvent, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useSirSession } from '../_sir/session';
import LegalLinks from '../_sir/LegalLinks';
import { SiteFooter, SiteHeader, SiteNav } from '../_sir/SiteShell';
import BlockedAccounts from './BlockedAccounts';
import DeleteAccount from './DeleteAccount';
import styles from './AccountCenter.module.css';

type Profile = {
  id: number;
  legacyUserId: number;
  handle: string;
  username: string;
  name: string;
  avatar_url: string;
  cover_url: string;
  bio: string;
  pronouns: string;
  website_url: string;
  category_label: string;
  private: boolean;
  allow_tagging: string;
  show_activity_status: boolean;
};

type CenterData = {
  profile: Profile | null;
  profiles: Profile[];
  sessions: Array<{ sessionId: string; deviceName: string; ipAddress: string; locationLabel: string; lastActiveAt: number; current: boolean }>;
  security: { twoFactorEnabled: boolean; emailEnabled: boolean; smsEnabled: boolean; hasTotp: boolean; recoveryCodeCount: number };
};

function dateLabel(value: number) {
  if (!value) return 'Unknown activity';
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value));
}

export default function AccountCenter({ returnTo }: { returnTo: string }) {
  const router = useRouter();
  const session = useSirSession();
  const [data, setData] = useState<CenterData | null>(null);
  const [form, setForm] = useState({ name: '', bio: '', website_url: '', avatar_url: '', cover_url: '', private: false });
  const [passwordForm, setPasswordForm] = useState({ current: '', next: '', confirm: '' });
  const [busy, setBusy] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const load = async () => {
    const response = await fetch('/api/account-center', { credentials: 'include', cache: 'no-store' });
    const body = await response.json().catch(() => ({})) as CenterData & { detail?: string; error?: string };
    if (!response.ok) throw new Error(body.error || body.detail || `Accounts Center failed (${response.status}).`);
    setData(body);
    if (body.profile) setForm({ name: body.profile.name, bio: body.profile.bio, website_url: body.profile.website_url, avatar_url: body.profile.avatar_url, cover_url: body.profile.cover_url, private: body.profile.private });
  };

  useEffect(() => {
    if (session.status !== 'signed-in') return;
    void load().catch(cause => setError(cause instanceof Error ? cause.message : 'Accounts Center could not load.'));
  }, [session.status]);

  const saveProfile = async () => {
    setBusy('profile'); setError(''); setMessage('');
    try {
      const response = await fetch('/api/account-center/profile', { method: 'PATCH', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ full_name: form.name, bio: form.bio, website_url: form.website_url, avatar_url: form.avatar_url, cover_url: form.cover_url, is_private: form.private }) });
      const body = await response.json().catch(() => ({})) as { account?: CenterData; detail?: string; error?: string };
      if (!response.ok) throw new Error(body.error || body.detail || `Profile update failed (${response.status}).`);
      if (body.account) setData(body.account);
      setMessage('Profile saved.');
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Profile update failed.'); } finally { setBusy(''); }
  };

  const uploadImage = async (kind: 'avatar' | 'cover', event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setBusy(kind); setError(''); setMessage('');
    try {
      const body = new FormData(); body.set('file', file); body.set('kind', kind);
      const response = await fetch('/api/users/me/avatar', { method: 'POST', credentials: 'include', body });
      const result = await response.json().catch(() => ({})) as { error?: string; detail?: string };
      if (!response.ok) throw new Error(result.error || result.detail || `Image upload failed (${response.status}).`);
      await load(); setMessage(`${kind === 'avatar' ? 'Avatar' : 'Cover photo'} updated.`);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Image upload failed.'); } finally { setBusy(''); event.target.value = ''; }
  };

  const switchProfile = async (identityId: number) => {
    setBusy(`switch-${identityId}`); setError('');
    try {
      const response = await fetch('/api/account-center/switch', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ userId: identityId }) });
      const body = await response.json().catch(() => ({})) as { account?: CenterData; detail?: string; error?: string };
      if (!response.ok) throw new Error(body.error || body.detail || `Profile switch failed (${response.status}).`);
      if (body.account) setData(body.account);
      router.refresh(); setMessage('Active profile switched.');
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Profile switch failed.'); } finally { setBusy(''); }
  };

  const revoke = async (sessionId?: string) => {
    setBusy(sessionId ? `revoke-${sessionId}` : 'revoke-all'); setError('');
    try {
      const response = sessionId
        ? await fetch(`/api/account-center/sessions/${encodeURIComponent(sessionId)}`, { method: 'DELETE', credentials: 'include' })
        : await fetch('/api/account-center/sessions', { method: 'DELETE', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ allOther: true }) });
      const body = await response.json().catch(() => ({})) as { detail?: string; error?: string };
      if (!response.ok) throw new Error(body.error || body.detail || `Session update failed (${response.status}).`);
      await load(); setMessage(sessionId ? 'Session revoked.' : 'All other sessions were signed out.');
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Session update failed.'); } finally { setBusy(''); }
  };

  const updateTwoFactor = async (enabled: boolean, methods: { emailEnabled?: boolean; smsEnabled?: boolean } = {}) => {
    setBusy('2fa'); setError('');
    try {
      const response = await fetch('/api/account-center/2fa', { method: 'PATCH', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ enabled, ...methods }) });
      const body = await response.json().catch(() => ({})) as { error?: string; detail?: string };
      if (!response.ok) throw new Error(body.error || body.detail || `Two factor update failed (${response.status}).`);
      await load(); setMessage(enabled ? 'Two factor sign in is enabled.' : 'Two factor sign in is disabled.');
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Two factor update failed.'); } finally { setBusy(''); }
  };

  const changePassword = async () => {
    setBusy('password'); setError(''); setMessage('');
    try {
      if (passwordForm.next !== passwordForm.confirm) throw new Error('The new passwords do not match.');
      const response = await fetch('/api/account-center/password', { method: 'PATCH', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ currentPassword: passwordForm.current, newPassword: passwordForm.next }) });
      const body = await response.json().catch(() => ({})) as { error?: string; detail?: string; message?: string };
      if (!response.ok) throw new Error(body.error || body.detail || `Password update failed (${response.status}).`);
      setPasswordForm({ current: '', next: '', confirm: '' }); setMessage(body.message || 'Password changed.'); await load();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Password update failed.'); } finally { setBusy(''); }
  };

  const logout = async () => {
    setBusy('logout');
    await fetch('/api/logout', { method: 'POST', credentials: 'include', headers: { Accept: 'application/json' } }).catch(() => undefined);
    router.replace('/');
  };

  if (session.status === 'loading') return <div className={styles.page} />;
  if (session.status !== 'signed-in') return <div className={styles.page}><main className={styles.wrap}><p className={styles.error}>Sign in to open Accounts Center.</p><Link className={styles.link} href={`/account?mode=login&returnTo=${encodeURIComponent(returnTo)}`}>Go to sign in</Link></main></div>;

  return <div className={styles.page}>
    <SiteHeader session={session} returnTo={returnTo} />
    <main className={styles.wrap} id="main" tabIndex={-1}>
      <div className={styles.topline}><span>ACCOUNT CENTER / SECURITY</span><Link href={returnTo}>Back to SIR</Link></div>
      {message ? <p className={styles.message} role="status">{message}</p> : null}
      {error ? <p className={styles.error} role="alert">{error}</p> : null}
      <div className={styles.layout}>
        <aside className={styles.rail}>
          <div><span className={styles.eyebrow}>Your account</span><h1>Accounts<br />Center<span className="sir-dot">.</span></h1><p>Manage your profiles, login devices, and security from one place.</p></div>
          {data?.profile ? <div className={styles.profileCard}><span className={styles.avatar}>{data.profile.avatar_url ? <img src={data.profile.avatar_url} alt="" /> : data.profile.name.slice(0, 1).toUpperCase()}</span><span><b>{data.profile.name}</b><small>@{data.profile.handle}</small></span></div> : null}
          <div className={styles.stack}><Link className={styles.link} href="/account?mode=onboarding">Profile setup</Link><Link className={styles.link} href="/social/profile">View social profile</Link><button className={styles.dangerButton} type="button" onClick={() => void logout()} disabled={busy === 'logout'}>{busy === 'logout' ? 'Signing out…' : 'Log out'}</button></div>
        </aside>
        <section className={styles.panel}>
          <div className={styles.section}>
            <div className={styles.sectionHeader}><h3>Linked profiles</h3><span>Server verified</span></div>
            <div className={styles.profileList}>{data?.profiles.map(profile => <button className={`${styles.profileButton} ${profile.legacyUserId === session.user?.id ? styles.profileButtonCurrent : ''}`} key={profile.id} type="button" disabled={busy === `switch-${profile.id}` || profile.legacyUserId === session.user?.id} onClick={() => void switchProfile(profile.id)}><span className={styles.miniAvatar}>{profile.avatar_url ? <img src={profile.avatar_url} alt="" /> : profile.name.slice(0, 1).toUpperCase()}</span><span><b>{profile.name}</b><small>@{profile.handle}</small></span>{profile.legacyUserId === session.user?.id ? <span className={styles.currentTag}>ACTIVE</span> : null}</button>)}</div>
          </div>
          <div className={styles.section}>
            <div className={styles.sectionHeader}><h3>Edit profile</h3><span>Bio and links are sanitized on the server</span></div>
            <div className={styles.formGrid}><label>Display name<input value={form.name} maxLength={80} onChange={event => setForm(current => ({ ...current, name: event.target.value }))} /></label><label>Website URL<input type="url" value={form.website_url} placeholder="https://" onChange={event => setForm(current => ({ ...current, website_url: event.target.value }))} /></label></div>
            <div className={styles.full}><label>Bio<textarea value={form.bio} maxLength={150} onChange={event => setForm(current => ({ ...current, bio: event.target.value }))} /><span className={styles.count}>{form.bio.length}/150</span></label><label>Avatar URL<input value={form.avatar_url} placeholder="https:// or /api/media/..." onChange={event => setForm(current => ({ ...current, avatar_url: event.target.value }))} /></label><label>Cover photo URL<input value={form.cover_url} placeholder="https:// or /api/media/..." onChange={event => setForm(current => ({ ...current, cover_url: event.target.value }))} /></label></div>
            <div className={styles.buttonRow}><label className={styles.fileLabel}>Upload avatar<input type="file" accept="image/png,image/jpeg,image/webp" onChange={event => void uploadImage('avatar', event)} disabled={busy === 'avatar'} /></label><label className={styles.fileLabel}>Upload cover<input type="file" accept="image/png,image/jpeg,image/webp" onChange={event => void uploadImage('cover', event)} disabled={busy === 'cover'} /></label></div>
            <div className={styles.switchRow}><span>Private account<br />Only approved followers can see your content.</span><input type="checkbox" checked={form.private} onChange={event => setForm(current => ({ ...current, private: event.target.checked }))} aria-label="Private account" /></div>
            <button className={`${styles.button} ${styles.buttonPrimary}`} type="button" disabled={busy === 'profile'} onClick={() => void saveProfile()}>{busy === 'profile' ? 'Saving…' : 'Save profile'}</button>
          </div>
          <div className={styles.section}>
            <div className={styles.sectionHeader}><h3>Password and security</h3><span>Short lived access and rotating refresh sessions</span></div>
            <div className={styles.formGrid}><label>Current password<input type="password" autoComplete="current-password" value={passwordForm.current} onChange={event => setPasswordForm(current => ({ ...current, current: event.target.value }))} /></label><label>New password<input type="password" autoComplete="new-password" value={passwordForm.next} onChange={event => setPasswordForm(current => ({ ...current, next: event.target.value }))} /></label></div>
            <div className={styles.full}><label>Confirm new password<input type="password" autoComplete="new-password" value={passwordForm.confirm} onChange={event => setPasswordForm(current => ({ ...current, confirm: event.target.value }))} /></label><button className={styles.button} type="button" disabled={busy === 'password'} onClick={() => void changePassword()}>{busy === 'password' ? 'Updating…' : 'Change password'}</button></div>
            <div className={styles.switchRow}><span><b>Two factor sign in</b><br />{data?.security.twoFactorEnabled ? 'A second verification step is required for new sign ins.' : 'Protect new sign ins with a verified email, phone, or authenticator.'}</span><button className={styles.button} type="button" disabled={busy === '2fa'} onClick={() => void updateTwoFactor(!data?.security.twoFactorEnabled)}>{data?.security.twoFactorEnabled ? 'Turn off' : 'Turn on'}</button></div>
            <div className={styles.switchRow}><span>Email security codes</span><input type="checkbox" checked={Boolean(data?.security.emailEnabled)} onChange={event => void updateTwoFactor(Boolean(data?.security.twoFactorEnabled), { emailEnabled: event.target.checked })} aria-label="Use email security codes" /></div>
            <div className={styles.switchRow}><span>SMS security codes</span><input type="checkbox" checked={Boolean(data?.security.smsEnabled)} onChange={event => void updateTwoFactor(Boolean(data?.security.twoFactorEnabled), { smsEnabled: event.target.checked })} aria-label="Use SMS security codes" /></div>
            <p className={styles.muted}>{data?.security.hasTotp ? 'Authenticator app configured.' : 'Authenticator app setup is not configured yet.'} {data?.security.recoveryCodeCount ? `${data.security.recoveryCodeCount} recovery codes remain.` : ''}</p>
            <div className={styles.sectionHeader}><h3>Active sessions</h3><button className={styles.dangerButton} type="button" disabled={busy === 'revoke-all'} onClick={() => void revoke()}>{busy === 'revoke-all' ? 'Signing out…' : 'Log out other devices'}</button></div>
            <div className={styles.sessionList}>{data?.sessions.length ? data.sessions.map(item => <div className={styles.session} key={item.sessionId}><span><strong>{item.deviceName}{item.current ? <span className={styles.badge}>THIS DEVICE</span> : null}</strong><small>{item.locationLabel || 'Approximate location unavailable'}{item.ipAddress ? ` · ${item.ipAddress}` : ''}<br />Last active {dateLabel(item.lastActiveAt)}</small></span>{!item.current ? <button className={styles.dangerButton} type="button" disabled={busy === `revoke-${item.sessionId}`} onClick={() => void revoke(item.sessionId)}>Revoke</button> : null}</div>) : <p className={styles.muted}>No active refresh sessions are listed yet.</p>}</div>
          </div>
          <div className={styles.section} id="blocked-accounts">
            <div className={styles.sectionHeader}><h3>Blocked accounts</h3></div>
            <BlockedAccounts />
          </div>
          <div className={styles.section}>
            <div className={styles.sectionHeader}><h3>Privacy, terms and support</h3></div>
            <LegalLinks />
          </div>
          <div className={styles.section} id="delete-account">
            <div className={styles.sectionHeader}><h3>Delete account</h3><span>Permanent</span></div>
            <DeleteAccount />
          </div>
        </section>
      </div>
    </main>
    <SiteFooter /><SiteNav active="you" session={session} returnTo={returnTo} />
  </div>;
}
