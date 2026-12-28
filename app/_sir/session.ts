'use client';

import { useEffect, useState } from 'react';

export type SirUser = { id: number; handle: string; name: string; admin?: boolean; role?: string; avatar_url?: string; private?: boolean; platform_admin?: boolean };
export type SirSession = { status: 'loading' | 'signed-in' | 'signed-out'; user: SirUser | null };
type MeResponse = { user?: SirUser | null };

/** Reads the real SIR session from GET /api/me ({ user, ... } or 401). */
export function useSirSession(): SirSession {
  const [session, setSession] = useState<SirSession>({ status: 'loading', user: null });
  useEffect(() => {
    let cancelled = false;
    const readSession = async () => {
      let response = await fetch('/api/me', { credentials: 'include', cache: 'no-store' });
      if (response.status === 401) {
        await fetch('/api/auth/refresh', { method: 'POST', credentials: 'include', cache: 'no-store' }).catch(() => undefined);
        response = await fetch('/api/me', { credentials: 'include', cache: 'no-store' });
      }
      return { ok: response.ok, body: await response.json().catch(() => null) as MeResponse | null };
    };
    readSession()
      .then(({ ok, body }) => {
        const user = ok && body?.user && Number.isSafeInteger(Number(body.user.id)) ? body.user : null;
        if (!cancelled) setSession(user ? { status: 'signed-in', user } : { status: 'signed-out', user: null });
      })
      .catch(() => { if (!cancelled) setSession({ status: 'signed-out', user: null }); });
    return () => { cancelled = true; };
  }, []);
  return session;
}

/** Client-side hint only; /owner/* is authorized server-side by requireOwner(). */
export function canProduce(user: SirUser | null) {
  const role = String(user?.role || '').toLowerCase();
  return Boolean(user?.admin) || ['admin', 'owner', 'producer'].includes(role);
}

/** Frontend visibility hint only; requirePlatformAdmin() decides on the server. */
export const isPlatformAdministrator = (user: SirUser | null) => user?.platform_admin === true;

/** Frontend visibility hint only; /api/admin enforces the admin flag server-side. */
export function canAdmin(user: SirUser | null) {
  return Boolean(user?.admin);
}
