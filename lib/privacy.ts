import { dbBool, dbGet, dbInsert, dbRun } from '@/lib/db';
import { ApiError } from '@/lib/http';
import { now } from '@/lib/auth';

export const TERMS_VERSION = 'v1';
export const PRIVACY_VERSION = 'v1';

export type PrivacyChoices = {
  termsAccepted: boolean;
  privacyAcknowledged: boolean;
  personalizedRecommendations?: boolean;
  personalizedAds?: boolean;
  marketingEmails?: boolean;
  partnerSharing?: boolean;
};

export type PrivacyPreferences = {
  personalizedRecommendations: boolean;
  personalizedAds: boolean;
  marketingEmails: boolean;
  partnerSharing: boolean;
  termsVersion: string;
  privacyVersion: string;
  termsAcceptedAt: number;
  privacyAcknowledgedAt: number;
  updated: number;
};

const PURPOSES = [
  ['terms', true, TERMS_VERSION],
  ['privacy', true, PRIVACY_VERSION],
  ['personalized_recommendations', true, PRIVACY_VERSION],
  ['personalized_ads', false, PRIVACY_VERSION],
  ['marketing_emails', false, PRIVACY_VERSION],
  ['partner_sharing', false, PRIVACY_VERSION]
] as const;

function boolOr(value: unknown, fallback: boolean) {
  return typeof value === 'boolean' ? value : fallback;
}

export async function savePrivacyChoices(userId: number, choices: PrivacyChoices, source = 'account') {
  if (!choices.termsAccepted) throw new ApiError('You must accept the Terms of Service to create an account.', 400);
  if (!choices.privacyAcknowledged) throw new ApiError('Please acknowledge the Privacy Policy before continuing.', 400);

  const existing = await dbGet<{
    personalized_recommendations: boolean | number;
    personalized_ads: boolean | number;
    marketing_emails: boolean | number;
    partner_sharing: boolean | number;
    terms_accepted_at: number;
    privacy_acknowledged_at: number;
  }>('SELECT personalized_recommendations,personalized_ads,marketing_emails,partner_sharing,terms_accepted_at,privacy_acknowledged_at FROM user_privacy_preferences WHERE user_id=?', [userId]);
  const at = now();
  const preferences = {
    personalizedRecommendations: boolOr(choices.personalizedRecommendations, existing ? Boolean(existing.personalized_recommendations) : true),
    personalizedAds: boolOr(choices.personalizedAds, existing ? Boolean(existing.personalized_ads) : false),
    marketingEmails: boolOr(choices.marketingEmails, existing ? Boolean(existing.marketing_emails) : false),
    partnerSharing: boolOr(choices.partnerSharing, existing ? Boolean(existing.partner_sharing) : false),
    termsAcceptedAt: existing?.terms_accepted_at || at,
    privacyAcknowledgedAt: existing?.privacy_acknowledged_at || at,
    updated: at
  };

  await dbRun(
    'INSERT INTO user_privacy_preferences(user_id,personalized_recommendations,personalized_ads,marketing_emails,partner_sharing,terms_version,privacy_version,terms_accepted_at,privacy_acknowledged_at,updated) VALUES(?,?,?,?,?,?,?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET personalized_recommendations=excluded.personalized_recommendations,personalized_ads=excluded.personalized_ads,marketing_emails=excluded.marketing_emails,partner_sharing=excluded.partner_sharing,terms_version=excluded.terms_version,privacy_version=excluded.privacy_version,terms_accepted_at=excluded.terms_accepted_at,privacy_acknowledged_at=excluded.privacy_acknowledged_at,updated=excluded.updated',
    [userId, dbBool(preferences.personalizedRecommendations), dbBool(preferences.personalizedAds), dbBool(preferences.marketingEmails), dbBool(preferences.partnerSharing), TERMS_VERSION, PRIVACY_VERSION, preferences.termsAcceptedAt, preferences.privacyAcknowledgedAt, preferences.updated]
  );

  const granted = new Map<string, boolean>([
    ['terms', true],
    ['privacy', true],
    ['personalized_recommendations', preferences.personalizedRecommendations],
    ['personalized_ads', preferences.personalizedAds],
    ['marketing_emails', preferences.marketingEmails],
    ['partner_sharing', preferences.partnerSharing]
  ]);
  for (const [purpose, fallback, version] of PURPOSES) {
    await dbInsert('INSERT INTO user_consent_events(user_id,purpose,granted,policy_version,source,created) VALUES(?,?,?,?,?,?)', [userId, purpose, dbBool(granted.get(purpose) ?? fallback), version, source, at]);
  }
  return preferences;
}
