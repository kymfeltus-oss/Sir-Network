import { requireOwner as requireLiveOwner, type OwnerAuth as LiveOwnerAuth } from "@/lib/live/auth";
import type { UserRow } from "@/lib/auth";

export type OwnerAuthSuccess = { ok: true; user: UserRow };
export type OwnerAuthFailure = { ok: false; status: 401 | 403; message: string; user?: UserRow };
export type OwnerAuthResult = OwnerAuthSuccess | OwnerAuthFailure;

export async function requireOwnerUser(request: Request): Promise<OwnerAuthResult> {
  const result: LiveOwnerAuth = await requireLiveOwner(request);
  return result.ok
    ? { ok: true, user: result.user }
    : { ok: false, status: result.status, message: result.message, ...(result.status === 403 ? { user: result.user } : {}) };
}
