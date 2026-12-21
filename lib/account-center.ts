import { requestRefreshToken, type UserRow } from '@/lib/auth';
import { dbAll, dbGet } from '@/lib/db';
import { currentIdentitySessionId, ensureIdentityUserForLegacy, listIdentitySessions } from '@/lib/session-security';

function bool(value: unknown) {
  return Boolean(value === true || value === 1 || value === '1' || value === 't' || value === 'true');
}

function recoveryCodeCount(value: unknown) {
  if (Array.isArray(value)) return value.length;
  try {
    const parsed = JSON.parse(String(value || '[]'));
    return Array.isArray(parsed) ? parsed.length : 0;
  } catch {
    return 0;
  }
}

function profile(row: any) {
  return {
    id: Number(row.identity_id),
    legacyUserId: Number(row.legacy_user_id),
    handle: String(row.handle || row.username || ''),
    username: String(row.username || row.handle || ''),
    name: String(row.full_name || row.name || ''),
    email: row.email ? String(row.email) : null,
    phone_number: row.phone_number ? String(row.phone_number) : null,
    avatar_url: String(row.profile_avatar_url || row.avatar_url || ''),
    cover_url: String(row.cover_url || ''),
    bio: String(row.profile_bio || row.bio || ''),
    pronouns: row.pronouns ? String(row.pronouns) : '',
    website_url: String(row.profile_website_url || row.website_url || ''),
    category_label: row.category_label ? String(row.category_label) : '',
    private: bool(row.profile_private ?? row.is_private),
    allow_tagging: String(row.allow_tagging || 'everyone'),
    show_activity_status: bool(row.show_activity_status ?? true),
    account_status: String(row.account_status || 'active'),
    onboarding_step: String(row.onboarding_step || 'complete'),
    onboarding_completed: bool(row.identity_onboarding_completed ?? row.onboarding_completed)
  };
}

const PROFILE_SELECT = `
  SELECT iu.id AS identity_id,iu.legacy_user_id,iu.username,iu.email AS identity_email,iu.phone_number AS identity_phone_number,
    iu.full_name,iu.account_status,iu.onboarding_step,iu.onboarding_completed AS identity_onboarding_completed,
    u.handle,u.name,u.email,u.phone_number,u.avatar_url,u.bio,u.website_url,u.is_private,
    sp.avatar_url AS profile_avatar_url,sp.cover_url,sp.bio AS profile_bio,sp.pronouns,sp.website_url AS profile_website_url,
    sp.category_label,sp.is_private AS profile_private,sp.allow_tagging,sp.show_activity_status
  FROM identity_users iu
  JOIN users u ON u.id=iu.legacy_user_id
  LEFT JOIN social_profiles sp ON sp.user_id=iu.id`;

export async function accountCenterPayload(user: UserRow, request: Request) {
  const identity = await ensureIdentityUserForLegacy(Number(user.id));
  const group = await dbGet<{ center_group_id: string }>('SELECT center_group_id FROM accounts_center_links WHERE user_id=? ORDER BY center_group_id LIMIT 1', [identity.id]);
  const rows = group
    ? await dbAll<any>(`${PROFILE_SELECT} JOIN accounts_center_links acl ON acl.user_id=iu.id WHERE acl.center_group_id=? ORDER BY iu.id`, [group.center_group_id])
    : [await dbGet<any>(`${PROFILE_SELECT} WHERE iu.id=?`, [identity.id])].filter(Boolean);
  const currentSessionId = await currentIdentitySessionId(requestRefreshToken(request));
  const sessions = (await listIdentitySessions(Number(identity.id))).map(row => ({
    sessionId: String(row.session_id),
    deviceName: String(row.device_name || 'Web browser'),
    ipAddress: row.ip_address ? String(row.ip_address) : '',
    locationLabel: row.location_label ? String(row.location_label) : '',
    lastActiveAt: Number(row.last_active_at),
    expiresAt: Number(row.expires_at),
    current: String(row.session_id) === currentSessionId
  }));
  const twoFactor = await dbGet<any>('SELECT enabled,email_enabled,sms_enabled,totp_secret,recovery_codes FROM user_two_factor WHERE user_id=?', [user.id]);
  const profiles = rows.map(profile);
  return {
    profile: profiles.find(item => item.legacyUserId === Number(user.id)) || profiles[0] || null,
    profiles,
    sessions,
    security: {
      twoFactorEnabled: bool(twoFactor?.enabled),
      emailEnabled: twoFactor ? bool(twoFactor.email_enabled) : Boolean(user.email_verified_at),
      smsEnabled: twoFactor ? bool(twoFactor.sms_enabled) : Boolean(user.phone_verified_at),
      hasTotp: Boolean(twoFactor?.totp_secret),
      recoveryCodeCount: recoveryCodeCount(twoFactor?.recovery_codes)
    }
  };
}
