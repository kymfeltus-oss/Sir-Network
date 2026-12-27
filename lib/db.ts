import { DatabaseSync } from 'node:sqlite';
import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash } from 'node:crypto';
import postgres from 'postgres';
import path from 'node:path';
import fs from 'node:fs';
import { seedOfficialSocialAccounts as seedOfficialSocial, type OfficialDb } from './official-social.mjs';

export type DbRow = Record<string, unknown>;

export class DatabaseUnavailableError extends Error {
  constructor(message = 'Production database is not configured.') {
    super(message);
    this.name = 'DatabaseUnavailableError';
  }
}

const sqliteSchema = `
CREATE TABLE IF NOT EXISTS users(
  id INTEGER PRIMARY KEY,
  email TEXT UNIQUE NOT NULL,
  handle TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  password TEXT NOT NULL,
  created INTEGER NOT NULL,
  admin INTEGER NOT NULL DEFAULT 0,
  bio TEXT NOT NULL DEFAULT '',
  interests TEXT NOT NULL DEFAULT '',
  alerts INTEGER NOT NULL DEFAULT 0,
  website_url TEXT NOT NULL DEFAULT '',
  avatar_url TEXT NOT NULL DEFAULT '',
  interests_json TEXT NOT NULL DEFAULT '[]',
  onboarding_completed INTEGER NOT NULL DEFAULT 0,
  role TEXT NOT NULL DEFAULT 'member',
  birth_year INTEGER,
  email_verified_at INTEGER,
  phone_number TEXT,
  phone_verified_at INTEGER
);
-- Additive identity graph. legacy_user_id maps an identity record to the existing auth user
-- without changing the legacy users, sessions, or social route contracts.
CREATE TABLE IF NOT EXISTS identity_users(
  id INTEGER PRIMARY KEY,
  legacy_user_id INTEGER UNIQUE REFERENCES users(id) ON DELETE SET NULL,
  email TEXT,
  phone_number TEXT,
  username TEXT NOT NULL COLLATE NOCASE CHECK(length(trim(username)) > 0),
  password_hash TEXT NOT NULL DEFAULT '',
  full_name TEXT NOT NULL DEFAULT '',
  date_of_birth TEXT,
  account_status TEXT NOT NULL DEFAULT 'pending_verification' CHECK(account_status IN ('active','suspended','pending_verification')),
  onboarding_step TEXT NOT NULL DEFAULT 'profile',
  onboarding_completed INTEGER NOT NULL DEFAULT 0 CHECK(onboarding_completed IN (0,1)),
  created_at INTEGER NOT NULL DEFAULT (CAST(strftime('%s','now') AS INTEGER) * 1000),
  updated_at INTEGER NOT NULL DEFAULT (CAST(strftime('%s','now') AS INTEGER) * 1000)
);
CREATE UNIQUE INDEX IF NOT EXISTS identity_users_email_lower_unique ON identity_users(lower(email)) WHERE email IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS identity_users_phone_unique ON identity_users(phone_number) WHERE phone_number IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS identity_users_username_lower_unique ON identity_users(lower(username));
CREATE TABLE IF NOT EXISTS social_profiles(
  user_id INTEGER PRIMARY KEY REFERENCES identity_users(id) ON DELETE CASCADE,
  avatar_url TEXT NOT NULL DEFAULT '',
  cover_url TEXT NOT NULL DEFAULT '',
  bio TEXT NOT NULL DEFAULT '' CHECK(length(bio) <= 150),
  pronouns TEXT,
  website_url TEXT,
  category_label TEXT,
  is_private INTEGER NOT NULL DEFAULT 0 CHECK(is_private IN (0,1)),
  allow_tagging TEXT NOT NULL DEFAULT 'everyone' CHECK(allow_tagging IN ('everyone','following','no_one')),
  show_activity_status INTEGER NOT NULL DEFAULT 1 CHECK(show_activity_status IN (0,1)),
  updated_at INTEGER NOT NULL DEFAULT (CAST(strftime('%s','now') AS INTEGER) * 1000)
);
CREATE TRIGGER IF NOT EXISTS identity_social_profiles_minor_privacy_insert
AFTER INSERT ON social_profiles
WHEN (SELECT date_of_birth FROM identity_users WHERE id = NEW.user_id) IS NOT NULL
  AND date((SELECT date_of_birth FROM identity_users WHERE id = NEW.user_id)) > date('now','-18 years')
  AND NEW.is_private = 0
BEGIN
  UPDATE social_profiles SET is_private = 1 WHERE user_id = NEW.user_id;
END;
CREATE TRIGGER IF NOT EXISTS identity_social_profiles_minor_privacy_update
AFTER UPDATE OF is_private ON social_profiles
WHEN (SELECT date_of_birth FROM identity_users WHERE id = NEW.user_id) IS NOT NULL
  AND date((SELECT date_of_birth FROM identity_users WHERE id = NEW.user_id)) > date('now','-18 years')
  AND NEW.is_private = 0
BEGIN
  UPDATE social_profiles SET is_private = 1 WHERE user_id = NEW.user_id;
END;
CREATE TABLE IF NOT EXISTS social_follows(
  follower_id INTEGER NOT NULL REFERENCES identity_users(id) ON DELETE CASCADE,
  following_id INTEGER NOT NULL REFERENCES identity_users(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','pending')),
  created_at INTEGER NOT NULL DEFAULT (CAST(strftime('%s','now') AS INTEGER) * 1000),
  PRIMARY KEY(follower_id,following_id),
  CHECK(follower_id <> following_id)
);
CREATE INDEX IF NOT EXISTS social_follows_following_status ON social_follows(following_id,status,created_at);
CREATE INDEX IF NOT EXISTS social_follows_follower_status ON social_follows(follower_id,status,created_at);
CREATE TABLE IF NOT EXISTS accounts_center_links(
  center_group_id TEXT NOT NULL,
  user_id INTEGER NOT NULL REFERENCES identity_users(id) ON DELETE CASCADE,
  PRIMARY KEY(center_group_id,user_id)
);
CREATE INDEX IF NOT EXISTS accounts_center_links_user ON accounts_center_links(user_id,center_group_id);
CREATE TABLE IF NOT EXISTS identity_sessions(
  session_id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES identity_users(id) ON DELETE CASCADE,
  device_fingerprint TEXT NOT NULL,
  device_name TEXT NOT NULL DEFAULT '',
  ip_address TEXT,
  location_label TEXT,
  refresh_token_hash TEXT NOT NULL UNIQUE,
  last_active_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  is_revoked INTEGER NOT NULL DEFAULT 0 CHECK(is_revoked IN (0,1))
);
CREATE INDEX IF NOT EXISTS identity_sessions_user_active ON identity_sessions(user_id,is_revoked,expires_at);
CREATE TABLE IF NOT EXISTS verification_challenges(
  challenge_id TEXT PRIMARY KEY,
  user_id INTEGER REFERENCES identity_users(id) ON DELETE CASCADE,
  contact_target TEXT,
  channel TEXT NOT NULL CHECK(channel IN ('email','sms','totp','backup_code')),
  code_hash TEXT NOT NULL,
  purpose TEXT NOT NULL CHECK(purpose IN ('signup','login_2fa','password_reset','new_device')),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK(attempts >= 0),
  expires_at INTEGER NOT NULL,
  consumed_at INTEGER,
  CHECK(user_id IS NOT NULL OR contact_target IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS verification_challenges_user ON verification_challenges(user_id,purpose,expires_at);
CREATE INDEX IF NOT EXISTS verification_challenges_contact ON verification_challenges(contact_target,purpose,expires_at);
CREATE TABLE IF NOT EXISTS trusted_devices(
  user_id INTEGER NOT NULL REFERENCES identity_users(id) ON DELETE CASCADE,
  device_token_hash TEXT NOT NULL,
  user_agent TEXT NOT NULL DEFAULT '',
  trusted_until INTEGER NOT NULL,
  PRIMARY KEY(user_id,device_token_hash)
);
CREATE INDEX IF NOT EXISTS trusted_devices_expiry ON trusted_devices(user_id,trusted_until);
CREATE TABLE IF NOT EXISTS user_two_factor(
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  enabled INTEGER NOT NULL DEFAULT 0 CHECK(enabled IN (0,1)),
  totp_secret TEXT NOT NULL DEFAULT '',
  email_enabled INTEGER NOT NULL DEFAULT 1 CHECK(email_enabled IN (0,1)),
  sms_enabled INTEGER NOT NULL DEFAULT 1 CHECK(sms_enabled IN (0,1)),
  recovery_codes TEXT NOT NULL DEFAULT '[]',
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS signup_drafts(
  id TEXT PRIMARY KEY,
  contact_type TEXT NOT NULL CHECK(contact_type IN ('email','phone')),
  contact_target TEXT NOT NULL,
  email TEXT,
  phone_number TEXT,
  challenge_id TEXT REFERENCES verification_challenges(challenge_id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'contact' CHECK(status IN ('contact','verified','completed','expired')),
  password_hash TEXT,
  full_name TEXT,
  username TEXT,
  date_of_birth TEXT,
  terms_accepted INTEGER NOT NULL DEFAULT 0 CHECK(terms_accepted IN (0,1)),
  privacy_acknowledged INTEGER NOT NULL DEFAULT 0 CHECK(privacy_acknowledged IN (0,1)),
  personalized_recommendations INTEGER NOT NULL DEFAULT 1 CHECK(personalized_recommendations IN (0,1)),
  personalized_ads INTEGER NOT NULL DEFAULT 0 CHECK(personalized_ads IN (0,1)),
  marketing_emails INTEGER NOT NULL DEFAULT 0 CHECK(marketing_emails IN (0,1)),
  partner_sharing INTEGER NOT NULL DEFAULT 0 CHECK(partner_sharing IN (0,1)),
  verified_at INTEGER,
  code_sent_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS signup_drafts_contact ON signup_drafts(contact_type,contact_target,status);
CREATE INDEX IF NOT EXISTS signup_drafts_expiry ON signup_drafts(status,expires_at);
CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY,user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS email_verification_tokens(token_hash TEXT PRIMARY KEY,user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,expires INTEGER NOT NULL,used_at INTEGER,created INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS email_verification_tokens_user ON email_verification_tokens(user_id,created);
CREATE TABLE IF NOT EXISTS user_privacy_preferences(user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,personalized_recommendations INTEGER NOT NULL DEFAULT 1,personalized_ads INTEGER NOT NULL DEFAULT 0,marketing_emails INTEGER NOT NULL DEFAULT 0,partner_sharing INTEGER NOT NULL DEFAULT 0,terms_version TEXT NOT NULL,privacy_version TEXT NOT NULL,terms_accepted_at INTEGER NOT NULL,privacy_acknowledged_at INTEGER NOT NULL,updated INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS user_consent_events(id INTEGER PRIMARY KEY,user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,purpose TEXT NOT NULL,granted INTEGER NOT NULL,policy_version TEXT NOT NULL,source TEXT NOT NULL DEFAULT 'account',created INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS user_consent_events_user ON user_consent_events(user_id,created);
CREATE TABLE IF NOT EXISTS channels(id INTEGER PRIMARY KEY,owner INTEGER UNIQUE REFERENCES users(id),name TEXT NOT NULL,handle TEXT UNIQUE NOT NULL,bio TEXT NOT NULL,category TEXT NOT NULL,created INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS brands(owner INTEGER PRIMARY KEY REFERENCES users(id),name TEXT NOT NULL,description TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS follows(follower_id INTEGER REFERENCES users(id) ON DELETE CASCADE,following_id INTEGER REFERENCES users(id) ON DELETE CASCADE,created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,PRIMARY KEY(follower_id,following_id));
CREATE TABLE IF NOT EXISTS channel_follows(user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,channel_id INTEGER REFERENCES channels(id) ON DELETE CASCADE,PRIMARY KEY(user_id,channel_id));
CREATE TABLE IF NOT EXISTS records(id INTEGER PRIMARY KEY,kind TEXT NOT NULL,owner INTEGER NOT NULL REFERENCES users(id),channel_id INTEGER REFERENCES channels(id),title TEXT NOT NULL,body TEXT NOT NULL,extra TEXT NOT NULL DEFAULT '{}',visibility TEXT NOT NULL DEFAULT 'public',state TEXT NOT NULL DEFAULT 'published',created INTEGER NOT NULL,updated INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS records_kind ON records(kind,state,created DESC);
CREATE TABLE IF NOT EXISTS comments(id INTEGER PRIMARY KEY,record_id INTEGER REFERENCES records(id) ON DELETE CASCADE,owner INTEGER REFERENCES users(id),body TEXT NOT NULL,created INTEGER NOT NULL,hidden INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS actions(user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,record_id INTEGER REFERENCES records(id) ON DELETE CASCADE,kind TEXT NOT NULL,created INTEGER NOT NULL,PRIMARY KEY(user_id,record_id,kind));
CREATE TABLE IF NOT EXISTS reports(id INTEGER PRIMARY KEY,reporter INTEGER REFERENCES users(id),record_id INTEGER REFERENCES records(id),reason TEXT NOT NULL,created INTEGER NOT NULL,status TEXT NOT NULL DEFAULT 'open');
CREATE TABLE IF NOT EXISTS audit(id INTEGER PRIMARY KEY,actor INTEGER,action TEXT,object_id INTEGER,created INTEGER);
CREATE TABLE IF NOT EXISTS blocks(user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,blocked_id INTEGER REFERENCES users(id) ON DELETE CASCADE,PRIMARY KEY(user_id,blocked_id));
CREATE TABLE IF NOT EXISTS entitlements(user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,tier_id INTEGER REFERENCES records(id) ON DELETE CASCADE,expires INTEGER NOT NULL,PRIMARY KEY(user_id,tier_id));
CREATE TABLE IF NOT EXISTS ledger(id INTEGER PRIMARY KEY,user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,amount INTEGER NOT NULL,reference TEXT UNIQUE NOT NULL,created INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS network_settings(key TEXT PRIMARY KEY,value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS launch_rsvps(user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,created INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS social_details(record_id INTEGER PRIMARY KEY REFERENCES records(id),format TEXT NOT NULL DEFAULT 'text',media TEXT NOT NULL DEFAULT '',source TEXT NOT NULL DEFAULT '',options TEXT NOT NULL DEFAULT '[]',expires INTEGER NOT NULL DEFAULT 0,circle_id INTEGER);
CREATE TABLE IF NOT EXISTS social_media(id TEXT PRIMARY KEY,owner INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,name TEXT NOT NULL,mime TEXT NOT NULL,bytes INTEGER NOT NULL,data BLOB NOT NULL,created INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS social_circles(id INTEGER PRIMARY KEY,owner INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,name TEXT NOT NULL,description TEXT NOT NULL,visibility TEXT NOT NULL DEFAULT 'public',created INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS social_circle_members(circle_id INTEGER NOT NULL REFERENCES social_circles(id) ON DELETE CASCADE,user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,role TEXT NOT NULL DEFAULT 'member',created INTEGER NOT NULL,PRIMARY KEY(circle_id,user_id));
CREATE TABLE IF NOT EXISTS social_votes(record_id INTEGER NOT NULL REFERENCES records(id) ON DELETE CASCADE,user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,choice INTEGER NOT NULL,created INTEGER NOT NULL,PRIMARY KEY(record_id,user_id));
CREATE TABLE IF NOT EXISTS message_preferences(user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,mode TEXT NOT NULL DEFAULT 'off');
CREATE TABLE IF NOT EXISTS social_story_views(story_id INTEGER NOT NULL REFERENCES records(id) ON DELETE CASCADE,user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,created INTEGER NOT NULL,PRIMARY KEY(story_id,user_id));
CREATE TABLE IF NOT EXISTS social_schedule(record_id INTEGER PRIMARY KEY REFERENCES records(id) ON DELETE CASCADE,due INTEGER NOT NULL,status TEXT NOT NULL DEFAULT 'pending',created INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS social_follow_requests(id INTEGER PRIMARY KEY,requester INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,target INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,created INTEGER NOT NULL,status TEXT NOT NULL DEFAULT 'pending',UNIQUE(requester,target));
CREATE TABLE IF NOT EXISTS direct_messages(id INTEGER PRIMARY KEY,sender INTEGER NOT NULL REFERENCES users(id),recipient INTEGER NOT NULL REFERENCES users(id),body TEXT NOT NULL,created INTEGER NOT NULL,read_at INTEGER,removed INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS message_reports(id INTEGER PRIMARY KEY,message_id INTEGER NOT NULL REFERENCES direct_messages(id) ON DELETE CASCADE,reporter INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,reason TEXT NOT NULL,created INTEGER NOT NULL,status TEXT NOT NULL DEFAULT 'open',UNIQUE(message_id,reporter));
CREATE TABLE IF NOT EXISTS social_notices(id INTEGER PRIMARY KEY,recipient INTEGER NOT NULL REFERENCES users(id),actor INTEGER NOT NULL REFERENCES users(id),kind TEXT NOT NULL,object_id INTEGER NOT NULL,created INTEGER NOT NULL,read_at INTEGER);
CREATE TABLE IF NOT EXISTS social_highlights(id INTEGER PRIMARY KEY,owner INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,title TEXT NOT NULL,created INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS social_highlight_items(highlight_id INTEGER NOT NULL REFERENCES social_highlights(id) ON DELETE CASCADE,story_id INTEGER NOT NULL REFERENCES records(id) ON DELETE CASCADE,position INTEGER NOT NULL,PRIMARY KEY(highlight_id,story_id));
CREATE TABLE IF NOT EXISTS live_stream_state(id TEXT PRIMARY KEY,is_live INTEGER NOT NULL DEFAULT 0,current_state TEXT NOT NULL DEFAULT 'offline',imminent_live_started_at TEXT,playback_url TEXT,active_source TEXT NOT NULL DEFAULT 'offline',primary_playback_url TEXT,backup_playback_url TEXT,primary_rtmp_ingest_url TEXT,backup_rtmp_ingest_url TEXT,camera_preview_hls_url TEXT,publish_mode TEXT NOT NULL DEFAULT 'none',publish_status TEXT NOT NULL DEFAULT 'offline',playback_status TEXT NOT NULL DEFAULT 'unconfigured',publish_error_message TEXT,playback_error_message TEXT,publisher_session_id TEXT,publisher_channel TEXT,publisher_session_expires_at INTEGER,publisher_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,concert_title TEXT NOT NULL DEFAULT 'SIR. NETWORK Live',headliner_name TEXT NOT NULL DEFAULT 'SIR. NETWORK',ticket_capacity_limit INTEGER NOT NULL DEFAULT 500,gates_locked INTEGER NOT NULL DEFAULT 0,audio_master_presets TEXT NOT NULL DEFAULT '{}',updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,updated_by TEXT);
CREATE TABLE IF NOT EXISTS sir_live_chat_messages(id INTEGER PRIMARY KEY,user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,body TEXT NOT NULL,created INTEGER NOT NULL,hidden INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS live_camera_signals(id TEXT PRIMARY KEY,channel TEXT NOT NULL,sender_id TEXT NOT NULL,target_id TEXT,payload TEXT NOT NULL,created INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS live_camera_signals_channel_created ON live_camera_signals(channel,created);
CREATE TABLE IF NOT EXISTS live_signal_peers(channel TEXT NOT NULL,viewer_id TEXT NOT NULL,user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,identity_key TEXT NOT NULL,last_seen INTEGER NOT NULL,revoked_at INTEGER,PRIMARY KEY(channel,viewer_id));
CREATE INDEX IF NOT EXISTS live_signal_peers_channel_seen ON live_signal_peers(channel,last_seen);
CREATE TABLE IF NOT EXISTS event_countdown_config(id TEXT PRIMARY KEY,headline TEXT NOT NULL,eyebrow TEXT NOT NULL,subtitle TEXT NOT NULL,start_time TEXT NOT NULL,end_time TEXT NOT NULL,schedule_timezone TEXT NOT NULL DEFAULT 'America/Chicago',status_label TEXT NOT NULL,cta_label_waiting TEXT NOT NULL,cta_label_live TEXT NOT NULL,helper_text TEXT NOT NULL,outro_headline TEXT NOT NULL DEFAULT 'THANK YOU FOR JOINING',outro_subtitle TEXT NOT NULL DEFAULT 'STAY CONNECTED FOR THE NEXT GATHERING.',outro_status_label TEXT NOT NULL DEFAULT 'EVENT COMPLETE',hero_background_url TEXT NOT NULL DEFAULT '',countdown_frame_url TEXT NOT NULL DEFAULT '',waiting_pill_url TEXT NOT NULL DEFAULT '',button_frame_url TEXT NOT NULL DEFAULT '',is_active INTEGER NOT NULL DEFAULT 1,updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,updated_by TEXT);
CREATE TABLE IF NOT EXISTS owner_graphics_presets(id TEXT PRIMARY KEY,type TEXT NOT NULL,content_primary TEXT NOT NULL,content_secondary TEXT, is_active_on_stream INTEGER NOT NULL DEFAULT 0,duration_seconds INTEGER NOT NULL DEFAULT 15,expires_at TEXT,created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,updated_by TEXT);
CREATE TABLE IF NOT EXISTS owner_graphics_global_theme(id TEXT PRIMARY KEY,corner_radius_px INTEGER NOT NULL DEFAULT 8,padding_px INTEGER NOT NULL DEFAULT 24,background_opacity_percent INTEGER NOT NULL DEFAULT 80,placement_anchor TEXT NOT NULL DEFAULT 'BOTTOM_LEFT',custom_logo_url TEXT,updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,updated_by TEXT);
-- Profile, post and feed reads: posts by owner, comments and likes per post, followers per account.
CREATE INDEX IF NOT EXISTS records_owner_created ON records(owner,created DESC);
CREATE INDEX IF NOT EXISTS v6_comments_record ON comments(record_id,hidden,id DESC);
CREATE INDEX IF NOT EXISTS v6_action_record ON actions(record_id,kind,user_id);
CREATE INDEX IF NOT EXISTS follows_following_idx ON follows(following_id);
${sqliteMonetizationSchema()}
`;

/**
 * Live monetization: coin wallets, gift catalog, append-only coin ledger, Stripe purchases and broadcast sessions.
 * Coins and cents are integers; every *created* / *_at* value in these tables is epoch milliseconds.
 */
function sqliteMonetizationSchema() {
  return `
CREATE TABLE IF NOT EXISTS gift_catalog(id TEXT PRIMARY KEY,name TEXT NOT NULL,coin_cost INTEGER NOT NULL CHECK(coin_cost>0),tier TEXT NOT NULL DEFAULT 'low',asset_type TEXT NOT NULL DEFAULT 'unicode',asset_value TEXT NOT NULL,fallback_emoji TEXT NOT NULL DEFAULT '🎁',animation TEXT NOT NULL DEFAULT 'trail',sort_order INTEGER NOT NULL DEFAULT 0,active INTEGER NOT NULL DEFAULT 1,created INTEGER NOT NULL,updated INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS coin_bundles(id TEXT PRIMARY KEY,name TEXT NOT NULL,coins INTEGER NOT NULL CHECK(coins>0),bonus_coins INTEGER NOT NULL DEFAULT 0 CHECK(bonus_coins>=0),price_cents INTEGER NOT NULL CHECK(price_cents>=50),currency TEXT NOT NULL DEFAULT 'usd',sort_order INTEGER NOT NULL DEFAULT 0,active INTEGER NOT NULL DEFAULT 1,created INTEGER NOT NULL,updated INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS coin_wallets(user_id INTEGER PRIMARY KEY REFERENCES users(id),balance INTEGER NOT NULL DEFAULT 0 CHECK(balance>=0),frozen INTEGER NOT NULL DEFAULT 0,lifetime_purchased INTEGER NOT NULL DEFAULT 0,lifetime_spent INTEGER NOT NULL DEFAULT 0,updated INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS creator_balances(user_id INTEGER PRIMARY KEY REFERENCES users(id),earned_coins INTEGER NOT NULL DEFAULT 0 CHECK(earned_coins>=0),lifetime_earned INTEGER NOT NULL DEFAULT 0,updated INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS coin_platform(id TEXT PRIMARY KEY,earned_coins INTEGER NOT NULL DEFAULT 0,updated INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS live_broadcasts(id INTEGER PRIMARY KEY,host_user_id INTEGER REFERENCES users(id),title TEXT NOT NULL DEFAULT '',mode TEXT NOT NULL DEFAULT '',started_at INTEGER NOT NULL,ended_at INTEGER,open_slot TEXT UNIQUE);
CREATE TABLE IF NOT EXISTS coin_purchases(id INTEGER PRIMARY KEY,user_id INTEGER NOT NULL REFERENCES users(id),bundle_id TEXT NOT NULL,coins INTEGER NOT NULL CHECK(coins>0),price_cents INTEGER NOT NULL,currency TEXT NOT NULL,broadcast_id INTEGER,provider TEXT NOT NULL DEFAULT 'stripe',provider_session_id TEXT UNIQUE,provider_payment_intent TEXT,status TEXT NOT NULL DEFAULT 'pending',status_detail TEXT NOT NULL DEFAULT '',created INTEGER NOT NULL,fulfilled_at INTEGER,reversed_coins INTEGER NOT NULL DEFAULT 0,livemode INTEGER);
CREATE TABLE IF NOT EXISTS payment_webhook_events(id TEXT PRIMARY KEY,provider TEXT NOT NULL,type TEXT NOT NULL,received INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS live_gift_events(id INTEGER PRIMARY KEY,broadcast_id INTEGER NOT NULL REFERENCES live_broadcasts(id),sender_user_id INTEGER NOT NULL REFERENCES users(id),recipient_user_id INTEGER REFERENCES users(id),gift_id TEXT NOT NULL,gift_name TEXT NOT NULL,coin_cost INTEGER NOT NULL,asset_type TEXT NOT NULL,asset_value TEXT NOT NULL,fallback_emoji TEXT NOT NULL,tier TEXT NOT NULL,animation TEXT NOT NULL,quantity INTEGER NOT NULL CHECK(quantity BETWEEN 1 AND 99),coins_total INTEGER NOT NULL,creator_coins INTEGER NOT NULL,combo_id TEXT NOT NULL,combo_count INTEGER NOT NULL,client_request_id TEXT NOT NULL,idempotency_key TEXT UNIQUE NOT NULL,created INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS coin_ledger(id INTEGER PRIMARY KEY,user_id INTEGER REFERENCES users(id),account TEXT NOT NULL,delta INTEGER NOT NULL,balance_after INTEGER NOT NULL,kind TEXT NOT NULL,idempotency_key TEXT UNIQUE NOT NULL,purchase_id INTEGER,gift_event_id INTEGER,broadcast_id INTEGER,memo TEXT NOT NULL DEFAULT '',created INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS live_gift_events_broadcast ON live_gift_events(broadcast_id,id);
CREATE INDEX IF NOT EXISTS live_gift_events_sender ON live_gift_events(sender_user_id,created);
CREATE INDEX IF NOT EXISTS coin_ledger_account ON coin_ledger(user_id,account,id);
CREATE INDEX IF NOT EXISTS coin_purchases_user ON coin_purchases(user_id,created);
CREATE INDEX IF NOT EXISTS sir_live_chat_messages_user ON sir_live_chat_messages(user_id,created);
CREATE TRIGGER IF NOT EXISTS coin_ledger_no_update BEFORE UPDATE ON coin_ledger BEGIN SELECT RAISE(ABORT,'coin_ledger is append-only'); END;
CREATE TRIGGER IF NOT EXISTS coin_ledger_no_delete BEFORE DELETE ON coin_ledger BEGIN SELECT RAISE(ABORT,'coin_ledger is append-only'); END;
`;
}

function postgresMonetizationSchema() {
  return `
CREATE TABLE IF NOT EXISTS gift_catalog(id TEXT PRIMARY KEY,name TEXT NOT NULL,coin_cost INTEGER NOT NULL CHECK(coin_cost>0),tier TEXT NOT NULL DEFAULT 'low',asset_type TEXT NOT NULL DEFAULT 'unicode',asset_value TEXT NOT NULL,fallback_emoji TEXT NOT NULL DEFAULT '🎁',animation TEXT NOT NULL DEFAULT 'trail',sort_order INTEGER NOT NULL DEFAULT 0,active BOOLEAN NOT NULL DEFAULT TRUE,created BIGINT NOT NULL,updated BIGINT NOT NULL);
CREATE TABLE IF NOT EXISTS coin_bundles(id TEXT PRIMARY KEY,name TEXT NOT NULL,coins INTEGER NOT NULL CHECK(coins>0),bonus_coins INTEGER NOT NULL DEFAULT 0 CHECK(bonus_coins>=0),price_cents INTEGER NOT NULL CHECK(price_cents>=50),currency TEXT NOT NULL DEFAULT 'usd',sort_order INTEGER NOT NULL DEFAULT 0,active BOOLEAN NOT NULL DEFAULT TRUE,created BIGINT NOT NULL,updated BIGINT NOT NULL);
CREATE TABLE IF NOT EXISTS coin_wallets(user_id BIGINT PRIMARY KEY REFERENCES users(id),balance BIGINT NOT NULL DEFAULT 0 CHECK(balance>=0),frozen BOOLEAN NOT NULL DEFAULT FALSE,lifetime_purchased BIGINT NOT NULL DEFAULT 0,lifetime_spent BIGINT NOT NULL DEFAULT 0,updated BIGINT NOT NULL);
CREATE TABLE IF NOT EXISTS creator_balances(user_id BIGINT PRIMARY KEY REFERENCES users(id),earned_coins BIGINT NOT NULL DEFAULT 0 CHECK(earned_coins>=0),lifetime_earned BIGINT NOT NULL DEFAULT 0,updated BIGINT NOT NULL);
CREATE TABLE IF NOT EXISTS coin_platform(id TEXT PRIMARY KEY,earned_coins BIGINT NOT NULL DEFAULT 0,updated BIGINT NOT NULL);
CREATE TABLE IF NOT EXISTS live_broadcasts(id BIGSERIAL PRIMARY KEY,host_user_id BIGINT REFERENCES users(id),title TEXT NOT NULL DEFAULT '',mode TEXT NOT NULL DEFAULT '',started_at BIGINT NOT NULL,ended_at BIGINT,open_slot TEXT UNIQUE);
CREATE TABLE IF NOT EXISTS coin_purchases(id BIGSERIAL PRIMARY KEY,user_id BIGINT NOT NULL REFERENCES users(id),bundle_id TEXT NOT NULL,coins INTEGER NOT NULL CHECK(coins>0),price_cents INTEGER NOT NULL,currency TEXT NOT NULL,broadcast_id BIGINT,provider TEXT NOT NULL DEFAULT 'stripe',provider_session_id TEXT UNIQUE,provider_payment_intent TEXT,status TEXT NOT NULL DEFAULT 'pending',status_detail TEXT NOT NULL DEFAULT '',created BIGINT NOT NULL,fulfilled_at BIGINT,reversed_coins INTEGER NOT NULL DEFAULT 0,livemode BOOLEAN);
CREATE TABLE IF NOT EXISTS payment_webhook_events(id TEXT PRIMARY KEY,provider TEXT NOT NULL,type TEXT NOT NULL,received BIGINT NOT NULL);
CREATE TABLE IF NOT EXISTS live_gift_events(id BIGSERIAL PRIMARY KEY,broadcast_id BIGINT NOT NULL REFERENCES live_broadcasts(id),sender_user_id BIGINT NOT NULL REFERENCES users(id),recipient_user_id BIGINT REFERENCES users(id),gift_id TEXT NOT NULL,gift_name TEXT NOT NULL,coin_cost INTEGER NOT NULL,asset_type TEXT NOT NULL,asset_value TEXT NOT NULL,fallback_emoji TEXT NOT NULL,tier TEXT NOT NULL,animation TEXT NOT NULL,quantity INTEGER NOT NULL CHECK(quantity BETWEEN 1 AND 99),coins_total INTEGER NOT NULL,creator_coins INTEGER NOT NULL,combo_id TEXT NOT NULL,combo_count INTEGER NOT NULL,client_request_id TEXT NOT NULL,idempotency_key TEXT UNIQUE NOT NULL,created BIGINT NOT NULL);
CREATE TABLE IF NOT EXISTS coin_ledger(id BIGSERIAL PRIMARY KEY,user_id BIGINT REFERENCES users(id),account TEXT NOT NULL,delta BIGINT NOT NULL,balance_after BIGINT NOT NULL,kind TEXT NOT NULL,idempotency_key TEXT UNIQUE NOT NULL,purchase_id BIGINT,gift_event_id BIGINT,broadcast_id BIGINT,memo TEXT NOT NULL DEFAULT '',created BIGINT NOT NULL);
CREATE INDEX IF NOT EXISTS live_gift_events_broadcast ON live_gift_events(broadcast_id,id);
CREATE INDEX IF NOT EXISTS live_gift_events_sender ON live_gift_events(sender_user_id,created);
CREATE INDEX IF NOT EXISTS coin_ledger_account ON coin_ledger(user_id,account,id);
CREATE INDEX IF NOT EXISTS coin_purchases_user ON coin_purchases(user_id,created);
CREATE INDEX IF NOT EXISTS sir_live_chat_messages_user ON sir_live_chat_messages(user_id,created);
-- Coins already taken back from a purchase by refunds and chargebacks, so repeated or partial refunds never take twice.
ALTER TABLE coin_purchases ADD COLUMN IF NOT EXISTS reversed_coins INTEGER NOT NULL DEFAULT 0;
-- Stripe's own live/test mark for the purchase; NULL on purchases made before it was kept.
ALTER TABLE coin_purchases ADD COLUMN IF NOT EXISTS livemode BOOLEAN;
DO $sir_ledger$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'coin_ledger_append_only') THEN
    CREATE OR REPLACE FUNCTION sir_coin_ledger_append_only() RETURNS trigger LANGUAGE plpgsql AS $fn$ BEGIN RAISE EXCEPTION 'coin_ledger is append-only'; END $fn$;
    CREATE TRIGGER coin_ledger_append_only BEFORE UPDATE OR DELETE ON coin_ledger FOR EACH ROW EXECUTE FUNCTION sir_coin_ledger_append_only();
  END IF;
END $sir_ledger$;
`;
}

const postgresSchema = `
CREATE TABLE IF NOT EXISTS users(id BIGSERIAL PRIMARY KEY,email TEXT UNIQUE NOT NULL,handle TEXT UNIQUE NOT NULL,name TEXT NOT NULL,password TEXT NOT NULL,created BIGINT NOT NULL,admin BOOLEAN NOT NULL DEFAULT FALSE,bio TEXT NOT NULL DEFAULT '',interests TEXT NOT NULL DEFAULT '',alerts BOOLEAN NOT NULL DEFAULT FALSE,website_url TEXT NOT NULL DEFAULT '',avatar_url TEXT NOT NULL DEFAULT '',interests_json JSONB NOT NULL DEFAULT '[]'::jsonb,onboarding_completed BOOLEAN NOT NULL DEFAULT FALSE,role TEXT NOT NULL DEFAULT 'member',birth_year INTEGER,email_verified_at BIGINT,phone_number TEXT,phone_verified_at BIGINT);
-- Additive identity graph. legacy_user_id maps an identity record to the existing auth user
-- without changing the legacy users, sessions, or social route contracts.
CREATE TABLE IF NOT EXISTS identity_users(
  id BIGSERIAL PRIMARY KEY,
  legacy_user_id BIGINT UNIQUE REFERENCES users(id) ON DELETE SET NULL,
  email TEXT,
  phone_number TEXT,
  username TEXT NOT NULL CHECK(length(btrim(username)) > 0),
  password_hash TEXT NOT NULL DEFAULT '',
  full_name TEXT NOT NULL DEFAULT '',
  date_of_birth DATE,
  account_status TEXT NOT NULL DEFAULT 'pending_verification' CHECK(account_status IN ('active','suspended','pending_verification')),
  onboarding_step TEXT NOT NULL DEFAULT 'profile',
  onboarding_completed BOOLEAN NOT NULL DEFAULT FALSE,
  created_at BIGINT NOT NULL DEFAULT ((EXTRACT(EPOCH FROM NOW()) * 1000)::BIGINT),
  updated_at BIGINT NOT NULL DEFAULT ((EXTRACT(EPOCH FROM NOW()) * 1000)::BIGINT)
);
CREATE UNIQUE INDEX IF NOT EXISTS identity_users_email_lower_unique ON identity_users(LOWER(email)) WHERE email IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS identity_users_phone_unique ON identity_users(phone_number) WHERE phone_number IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS identity_users_username_lower_unique ON identity_users(LOWER(username));
CREATE TABLE IF NOT EXISTS social_profiles(
  user_id BIGINT PRIMARY KEY REFERENCES identity_users(id) ON DELETE CASCADE,
  avatar_url TEXT NOT NULL DEFAULT '',
  cover_url TEXT NOT NULL DEFAULT '',
  bio TEXT NOT NULL DEFAULT '' CHECK(char_length(bio) <= 150),
  pronouns TEXT,
  website_url TEXT,
  category_label TEXT,
  is_private BOOLEAN NOT NULL DEFAULT FALSE,
  allow_tagging TEXT NOT NULL DEFAULT 'everyone' CHECK(allow_tagging IN ('everyone','following','no_one')),
  show_activity_status BOOLEAN NOT NULL DEFAULT TRUE,
  updated_at BIGINT NOT NULL DEFAULT ((EXTRACT(EPOCH FROM NOW()) * 1000)::BIGINT)
);
CREATE OR REPLACE FUNCTION sir_identity_enforce_minor_privacy() RETURNS trigger LANGUAGE plpgsql AS $sir_identity_minor$
BEGIN
  IF EXISTS (
    SELECT 1 FROM identity_users
    WHERE id = NEW.user_id
      AND date_of_birth IS NOT NULL
      AND date_of_birth > (CURRENT_DATE - INTERVAL '18 years')::date
  ) THEN
    NEW.is_private := TRUE;
  END IF;
  RETURN NEW;
END;
$sir_identity_minor$;
DROP TRIGGER IF EXISTS identity_social_profiles_minor_privacy ON social_profiles;
CREATE TRIGGER identity_social_profiles_minor_privacy
BEFORE INSERT OR UPDATE OF is_private,user_id ON social_profiles
FOR EACH ROW EXECUTE FUNCTION sir_identity_enforce_minor_privacy();
CREATE TABLE IF NOT EXISTS social_follows(
  follower_id BIGINT NOT NULL REFERENCES identity_users(id) ON DELETE CASCADE,
  following_id BIGINT NOT NULL REFERENCES identity_users(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','pending')),
  created_at BIGINT NOT NULL DEFAULT ((EXTRACT(EPOCH FROM NOW()) * 1000)::BIGINT),
  PRIMARY KEY(follower_id,following_id),
  CHECK(follower_id <> following_id)
);
CREATE INDEX IF NOT EXISTS social_follows_following_status ON social_follows(following_id,status,created_at);
CREATE INDEX IF NOT EXISTS social_follows_follower_status ON social_follows(follower_id,status,created_at);
CREATE TABLE IF NOT EXISTS accounts_center_links(
  center_group_id TEXT NOT NULL,
  user_id BIGINT NOT NULL REFERENCES identity_users(id) ON DELETE CASCADE,
  PRIMARY KEY(center_group_id,user_id)
);
CREATE INDEX IF NOT EXISTS accounts_center_links_user ON accounts_center_links(user_id,center_group_id);
CREATE TABLE IF NOT EXISTS identity_sessions(
  session_id TEXT PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES identity_users(id) ON DELETE CASCADE,
  device_fingerprint TEXT NOT NULL,
  device_name TEXT NOT NULL DEFAULT '',
  ip_address TEXT,
  location_label TEXT,
  refresh_token_hash TEXT NOT NULL UNIQUE,
  last_active_at BIGINT NOT NULL,
  expires_at BIGINT NOT NULL,
  is_revoked BOOLEAN NOT NULL DEFAULT FALSE
);
CREATE INDEX IF NOT EXISTS identity_sessions_user_active ON identity_sessions(user_id,is_revoked,expires_at);
CREATE TABLE IF NOT EXISTS verification_challenges(
  challenge_id TEXT PRIMARY KEY,
  user_id BIGINT REFERENCES identity_users(id) ON DELETE CASCADE,
  contact_target TEXT,
  channel TEXT NOT NULL CHECK(channel IN ('email','sms','totp','backup_code')),
  code_hash TEXT NOT NULL,
  purpose TEXT NOT NULL CHECK(purpose IN ('signup','login_2fa','password_reset','new_device')),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK(attempts >= 0),
  expires_at BIGINT NOT NULL,
  consumed_at BIGINT,
  CHECK(user_id IS NOT NULL OR contact_target IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS verification_challenges_user ON verification_challenges(user_id,purpose,expires_at);
CREATE INDEX IF NOT EXISTS verification_challenges_contact ON verification_challenges(contact_target,purpose,expires_at);
CREATE TABLE IF NOT EXISTS trusted_devices(
  user_id BIGINT NOT NULL REFERENCES identity_users(id) ON DELETE CASCADE,
  device_token_hash TEXT NOT NULL,
  user_agent TEXT NOT NULL DEFAULT '',
  trusted_until BIGINT NOT NULL,
  PRIMARY KEY(user_id,device_token_hash)
);
CREATE INDEX IF NOT EXISTS trusted_devices_expiry ON trusted_devices(user_id,trusted_until);
CREATE TABLE IF NOT EXISTS user_two_factor(
  user_id BIGINT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  enabled BOOLEAN NOT NULL DEFAULT FALSE,
  totp_secret TEXT NOT NULL DEFAULT '',
  email_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  sms_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  recovery_codes JSONB NOT NULL DEFAULT '[]'::jsonb,
  updated_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS signup_drafts(
  id TEXT PRIMARY KEY,
  contact_type TEXT NOT NULL CHECK(contact_type IN ('email','phone')),
  contact_target TEXT NOT NULL,
  email TEXT,
  phone_number TEXT,
  challenge_id TEXT REFERENCES verification_challenges(challenge_id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'contact' CHECK(status IN ('contact','verified','completed','expired')),
  password_hash TEXT,
  full_name TEXT,
  username TEXT,
  date_of_birth DATE,
  terms_accepted BOOLEAN NOT NULL DEFAULT FALSE,
  privacy_acknowledged BOOLEAN NOT NULL DEFAULT FALSE,
  personalized_recommendations BOOLEAN NOT NULL DEFAULT TRUE,
  personalized_ads BOOLEAN NOT NULL DEFAULT FALSE,
  marketing_emails BOOLEAN NOT NULL DEFAULT FALSE,
  partner_sharing BOOLEAN NOT NULL DEFAULT FALSE,
  verified_at BIGINT,
  code_sent_at BIGINT NOT NULL,
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL,
  expires_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS signup_drafts_contact ON signup_drafts(contact_type,contact_target,status);
CREATE INDEX IF NOT EXISTS signup_drafts_expiry ON signup_drafts(status,expires_at);
CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY,user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,expires BIGINT NOT NULL);
CREATE TABLE IF NOT EXISTS email_verification_tokens(token_hash TEXT PRIMARY KEY,user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,expires BIGINT NOT NULL,used_at BIGINT,created BIGINT NOT NULL);
CREATE INDEX IF NOT EXISTS email_verification_tokens_user ON email_verification_tokens(user_id,created);
CREATE TABLE IF NOT EXISTS user_privacy_preferences(user_id BIGINT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,personalized_recommendations BOOLEAN NOT NULL DEFAULT TRUE,personalized_ads BOOLEAN NOT NULL DEFAULT FALSE,marketing_emails BOOLEAN NOT NULL DEFAULT FALSE,partner_sharing BOOLEAN NOT NULL DEFAULT FALSE,terms_version TEXT NOT NULL,privacy_version TEXT NOT NULL,terms_accepted_at BIGINT NOT NULL,privacy_acknowledged_at BIGINT NOT NULL,updated BIGINT NOT NULL);
CREATE TABLE IF NOT EXISTS user_consent_events(id BIGSERIAL PRIMARY KEY,user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,purpose TEXT NOT NULL,granted BOOLEAN NOT NULL,policy_version TEXT NOT NULL,source TEXT NOT NULL DEFAULT 'account',created BIGINT NOT NULL);
CREATE INDEX IF NOT EXISTS user_consent_events_user ON user_consent_events(user_id,created);
CREATE TABLE IF NOT EXISTS channels(id BIGSERIAL PRIMARY KEY,owner BIGINT UNIQUE REFERENCES users(id),name TEXT NOT NULL,handle TEXT UNIQUE NOT NULL,bio TEXT NOT NULL,category TEXT NOT NULL,created BIGINT NOT NULL);
CREATE TABLE IF NOT EXISTS brands(owner BIGINT PRIMARY KEY REFERENCES users(id),name TEXT NOT NULL,description TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS follows(follower_id BIGINT REFERENCES users(id) ON DELETE CASCADE,following_id BIGINT REFERENCES users(id) ON DELETE CASCADE,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),PRIMARY KEY(follower_id,following_id));
CREATE TABLE IF NOT EXISTS channel_follows(user_id BIGINT REFERENCES users(id) ON DELETE CASCADE,channel_id BIGINT REFERENCES channels(id) ON DELETE CASCADE,PRIMARY KEY(user_id,channel_id));
CREATE TABLE IF NOT EXISTS records(id BIGSERIAL PRIMARY KEY,kind TEXT NOT NULL,owner BIGINT NOT NULL REFERENCES users(id),channel_id BIGINT REFERENCES channels(id),title TEXT NOT NULL,body TEXT NOT NULL,extra JSONB NOT NULL DEFAULT '{}'::jsonb,visibility TEXT NOT NULL DEFAULT 'public',state TEXT NOT NULL DEFAULT 'published',created BIGINT NOT NULL,updated BIGINT NOT NULL);
CREATE INDEX IF NOT EXISTS records_kind ON records(kind,state,created DESC);
CREATE TABLE IF NOT EXISTS comments(id BIGSERIAL PRIMARY KEY,record_id BIGINT REFERENCES records(id) ON DELETE CASCADE,owner BIGINT REFERENCES users(id),body TEXT NOT NULL,created BIGINT NOT NULL,hidden BOOLEAN NOT NULL DEFAULT FALSE);
CREATE TABLE IF NOT EXISTS actions(user_id BIGINT REFERENCES users(id) ON DELETE CASCADE,record_id BIGINT REFERENCES records(id) ON DELETE CASCADE,kind TEXT NOT NULL,created BIGINT NOT NULL,PRIMARY KEY(user_id,record_id,kind));
CREATE TABLE IF NOT EXISTS reports(id BIGSERIAL PRIMARY KEY,reporter BIGINT REFERENCES users(id),record_id BIGINT REFERENCES records(id),reason TEXT NOT NULL,created BIGINT NOT NULL,status TEXT NOT NULL DEFAULT 'open');
CREATE TABLE IF NOT EXISTS audit(id BIGSERIAL PRIMARY KEY,actor BIGINT,action TEXT,object_id BIGINT,created BIGINT);
CREATE TABLE IF NOT EXISTS blocks(user_id BIGINT REFERENCES users(id) ON DELETE CASCADE,blocked_id BIGINT REFERENCES users(id) ON DELETE CASCADE,PRIMARY KEY(user_id,blocked_id));
CREATE TABLE IF NOT EXISTS entitlements(user_id BIGINT REFERENCES users(id) ON DELETE CASCADE,tier_id BIGINT REFERENCES records(id) ON DELETE CASCADE,expires BIGINT NOT NULL,PRIMARY KEY(user_id,tier_id));
CREATE TABLE IF NOT EXISTS ledger(id BIGSERIAL PRIMARY KEY,user_id BIGINT REFERENCES users(id) ON DELETE CASCADE,amount INTEGER NOT NULL,reference TEXT UNIQUE NOT NULL,created BIGINT NOT NULL);
CREATE TABLE IF NOT EXISTS network_settings(key TEXT PRIMARY KEY,value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS launch_rsvps(user_id BIGINT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,created BIGINT NOT NULL);
CREATE TABLE IF NOT EXISTS social_details(record_id BIGINT PRIMARY KEY REFERENCES records(id) ON DELETE CASCADE,format TEXT NOT NULL DEFAULT 'text',media TEXT NOT NULL DEFAULT '',source TEXT NOT NULL DEFAULT '',options JSONB NOT NULL DEFAULT '[]'::jsonb,circle_id BIGINT,expires BIGINT NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS social_media(id TEXT PRIMARY KEY,owner BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,name TEXT NOT NULL,mime TEXT NOT NULL,bytes INTEGER NOT NULL,data BYTEA NOT NULL,created BIGINT NOT NULL);
CREATE TABLE IF NOT EXISTS social_circles(id BIGSERIAL PRIMARY KEY,owner BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,name TEXT NOT NULL,description TEXT NOT NULL,visibility TEXT NOT NULL DEFAULT 'public',created BIGINT NOT NULL);
CREATE TABLE IF NOT EXISTS social_circle_members(circle_id BIGINT NOT NULL REFERENCES social_circles(id) ON DELETE CASCADE,user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,role TEXT NOT NULL DEFAULT 'member',created BIGINT NOT NULL,PRIMARY KEY(circle_id,user_id));
CREATE TABLE IF NOT EXISTS social_votes(record_id BIGINT NOT NULL REFERENCES records(id) ON DELETE CASCADE,user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,choice INTEGER NOT NULL,created BIGINT NOT NULL,PRIMARY KEY(record_id,user_id));
CREATE TABLE IF NOT EXISTS message_preferences(user_id BIGINT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,mode TEXT NOT NULL DEFAULT 'off');
CREATE TABLE IF NOT EXISTS social_story_views(story_id BIGINT NOT NULL REFERENCES records(id) ON DELETE CASCADE,user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,created BIGINT NOT NULL,PRIMARY KEY(story_id,user_id));
CREATE TABLE IF NOT EXISTS social_schedule(record_id BIGINT PRIMARY KEY REFERENCES records(id) ON DELETE CASCADE,due BIGINT NOT NULL,status TEXT NOT NULL DEFAULT 'pending',created BIGINT NOT NULL);
CREATE TABLE IF NOT EXISTS social_follow_requests(id BIGSERIAL PRIMARY KEY,requester BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,target BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,created BIGINT NOT NULL,status TEXT NOT NULL DEFAULT 'pending',UNIQUE(requester,target));
CREATE TABLE IF NOT EXISTS direct_messages(id BIGSERIAL PRIMARY KEY,sender BIGINT NOT NULL REFERENCES users(id),recipient BIGINT NOT NULL REFERENCES users(id),body TEXT NOT NULL,created BIGINT NOT NULL,read_at BIGINT,removed BOOLEAN NOT NULL DEFAULT FALSE);
CREATE TABLE IF NOT EXISTS message_reports(id BIGSERIAL PRIMARY KEY,message_id BIGINT NOT NULL REFERENCES direct_messages(id),reporter BIGINT NOT NULL REFERENCES users(id),reason TEXT NOT NULL,created BIGINT NOT NULL,status TEXT NOT NULL DEFAULT 'open',UNIQUE(message_id,reporter));
CREATE TABLE IF NOT EXISTS social_notices(id BIGSERIAL PRIMARY KEY,recipient BIGINT NOT NULL REFERENCES users(id),actor BIGINT NOT NULL REFERENCES users(id),kind TEXT NOT NULL,object_id BIGINT NOT NULL,created BIGINT NOT NULL,read_at BIGINT);
CREATE TABLE IF NOT EXISTS social_highlights(id BIGSERIAL PRIMARY KEY,owner BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,title TEXT NOT NULL,created BIGINT NOT NULL);
CREATE TABLE IF NOT EXISTS social_highlight_items(highlight_id BIGINT NOT NULL REFERENCES social_highlights(id) ON DELETE CASCADE,story_id BIGINT NOT NULL REFERENCES records(id) ON DELETE CASCADE,position INTEGER NOT NULL,PRIMARY KEY(highlight_id,story_id));
CREATE TABLE IF NOT EXISTS live_stream_state(id TEXT PRIMARY KEY,is_live BOOLEAN NOT NULL DEFAULT FALSE,current_state TEXT NOT NULL DEFAULT 'offline',imminent_live_started_at TIMESTAMPTZ,playback_url TEXT,active_source TEXT NOT NULL DEFAULT 'offline',primary_playback_url TEXT,backup_playback_url TEXT,primary_rtmp_ingest_url TEXT,backup_rtmp_ingest_url TEXT,camera_preview_hls_url TEXT,publish_mode TEXT NOT NULL DEFAULT 'none',publish_status TEXT NOT NULL DEFAULT 'offline',playback_status TEXT NOT NULL DEFAULT 'unconfigured',publish_error_message TEXT,playback_error_message TEXT,publisher_session_id TEXT,publisher_channel TEXT,publisher_session_expires_at BIGINT,publisher_user_id BIGINT REFERENCES users(id) ON DELETE SET NULL,concert_title TEXT NOT NULL DEFAULT 'SIR. NETWORK Live',headliner_name TEXT NOT NULL DEFAULT 'SIR. NETWORK',ticket_capacity_limit INTEGER NOT NULL DEFAULT 500,gates_locked BOOLEAN NOT NULL DEFAULT FALSE,audio_master_presets JSONB NOT NULL DEFAULT '{}'::jsonb,updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),updated_by TEXT);
CREATE TABLE IF NOT EXISTS sir_live_chat_messages(id BIGSERIAL PRIMARY KEY,user_id BIGINT REFERENCES users(id) ON DELETE SET NULL,body TEXT NOT NULL,created BIGINT NOT NULL,hidden BOOLEAN NOT NULL DEFAULT FALSE);
CREATE TABLE IF NOT EXISTS live_camera_signals(id TEXT PRIMARY KEY,channel TEXT NOT NULL,sender_id TEXT NOT NULL,target_id TEXT,payload JSONB NOT NULL,created BIGINT NOT NULL);
CREATE INDEX IF NOT EXISTS live_camera_signals_channel_created ON live_camera_signals(channel,created);
CREATE TABLE IF NOT EXISTS live_signal_peers(channel TEXT NOT NULL,viewer_id TEXT NOT NULL,user_id BIGINT REFERENCES users(id) ON DELETE SET NULL,identity_key TEXT NOT NULL,last_seen BIGINT NOT NULL,revoked_at BIGINT,PRIMARY KEY(channel,viewer_id));
CREATE INDEX IF NOT EXISTS live_signal_peers_channel_seen ON live_signal_peers(channel,last_seen);
ALTER TABLE live_stream_state ADD COLUMN IF NOT EXISTS publisher_user_id BIGINT REFERENCES users(id) ON DELETE SET NULL;
CREATE TABLE IF NOT EXISTS event_countdown_config(id TEXT PRIMARY KEY,headline TEXT NOT NULL,eyebrow TEXT NOT NULL,subtitle TEXT NOT NULL,start_time TIMESTAMPTZ NOT NULL,end_time TIMESTAMPTZ NOT NULL,schedule_timezone TEXT NOT NULL DEFAULT 'America/Chicago',status_label TEXT NOT NULL,cta_label_waiting TEXT NOT NULL,cta_label_live TEXT NOT NULL,helper_text TEXT NOT NULL,outro_headline TEXT NOT NULL DEFAULT 'THANK YOU FOR JOINING',outro_subtitle TEXT NOT NULL DEFAULT 'STAY CONNECTED FOR THE NEXT GATHERING.',outro_status_label TEXT NOT NULL DEFAULT 'EVENT COMPLETE',hero_background_url TEXT NOT NULL DEFAULT '',countdown_frame_url TEXT NOT NULL DEFAULT '',waiting_pill_url TEXT NOT NULL DEFAULT '',button_frame_url TEXT NOT NULL DEFAULT '',is_active BOOLEAN NOT NULL DEFAULT TRUE,updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),updated_by TEXT);
CREATE TABLE IF NOT EXISTS owner_graphics_presets(id TEXT PRIMARY KEY,type TEXT NOT NULL,content_primary TEXT NOT NULL,content_secondary TEXT,is_active_on_stream BOOLEAN NOT NULL DEFAULT FALSE,duration_seconds INTEGER NOT NULL DEFAULT 15,expires_at TIMESTAMPTZ,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),updated_by TEXT);
CREATE TABLE IF NOT EXISTS owner_graphics_global_theme(id TEXT PRIMARY KEY,corner_radius_px INTEGER NOT NULL DEFAULT 8,padding_px INTEGER NOT NULL DEFAULT 24,background_opacity_percent INTEGER NOT NULL DEFAULT 80,placement_anchor TEXT NOT NULL DEFAULT 'BOTTOM_LEFT',custom_logo_url TEXT,updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),updated_by TEXT);
ALTER TABLE users ADD COLUMN IF NOT EXISTS is_private BOOLEAN NOT NULL DEFAULT FALSE;
-- The same rule on users.is_private, which is the one every access check reads.
CREATE OR REPLACE FUNCTION sir_users_enforce_minor_privacy() RETURNS trigger LANGUAGE plpgsql AS $sir_users_minor$
BEGIN
  IF EXISTS (
    SELECT 1 FROM identity_users
    WHERE legacy_user_id = NEW.id
      AND date_of_birth IS NOT NULL
      AND date_of_birth > (CURRENT_DATE - INTERVAL '18 years')::date
  ) THEN
    NEW.is_private := TRUE;
  END IF;
  RETURN NEW;
END;
$sir_users_minor$;
DROP TRIGGER IF EXISTS users_minor_privacy ON users;
CREATE TRIGGER users_minor_privacy
BEFORE UPDATE OF is_private ON users
FOR EACH ROW EXECUTE FUNCTION sir_users_enforce_minor_privacy();
ALTER TABLE users ADD COLUMN IF NOT EXISTS birth_year INTEGER;
ALTER TABLE users ADD COLUMN IF NOT EXISTS email_verified_at BIGINT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS phone_number TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS phone_verified_at BIGINT;
CREATE UNIQUE INDEX IF NOT EXISTS users_phone_number_unique ON users(phone_number) WHERE phone_number IS NOT NULL;
ALTER TABLE users ADD COLUMN IF NOT EXISTS is_automated BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE users ADD COLUMN IF NOT EXISTS badge_label TEXT;
ALTER TABLE social_circles ADD COLUMN IF NOT EXISTS visibility TEXT NOT NULL DEFAULT 'public';
ALTER TABLE social_circle_members ADD COLUMN IF NOT EXISTS role TEXT NOT NULL DEFAULT 'member';
ALTER TABLE direct_messages ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'text';
ALTER TABLE direct_messages ADD COLUMN IF NOT EXISTS media TEXT NOT NULL DEFAULT '';
ALTER TABLE direct_messages ADD COLUMN IF NOT EXISTS shared_record_id BIGINT;
-- Profile, post and feed reads: posts by owner, comments and likes per post, followers per account.
CREATE INDEX IF NOT EXISTS records_owner_created ON records(owner,created DESC);
CREATE INDEX IF NOT EXISTS v6_comments_record ON comments(record_id,hidden,id DESC);
CREATE INDEX IF NOT EXISTS v6_action_record ON actions(record_id,kind,user_id);
CREATE INDEX IF NOT EXISTS follows_following_idx ON follows(following_id);
${postgresMonetizationSchema()}
`;

// Neon’s Vercel integration prefixes generated variables with the connection
// name. Prefer the conventional name, then accept its generated aliases.
const databaseUrl = process.env.DATABASE_URL || process.env.DATABASE_URL_DATABASE_URL || process.env.DATABASE_URL_POSTGRES_URL || process.env.POSTGRES_URL;
const usingPostgres = Boolean(databaseUrl);
let sqlite: DatabaseSync | null = null;
let pg: ReturnType<typeof postgres> | null = null;
let schemaReady = false;
/** The one schema run in progress in this process: concurrent requests wait on it instead of racing on the DDL. */
let schemaPromise: Promise<void> | null = null;

function ensureSqliteSocialColumns() {
  const database = getSqlite();
  for (const statement of [
    'ALTER TABLE live_stream_state ADD COLUMN publisher_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL',
    'ALTER TABLE users ADD COLUMN is_private INTEGER NOT NULL DEFAULT 0',
    'ALTER TABLE users ADD COLUMN birth_year INTEGER',
    'ALTER TABLE users ADD COLUMN email_verified_at INTEGER',
    'ALTER TABLE users ADD COLUMN phone_number TEXT',
    'ALTER TABLE users ADD COLUMN phone_verified_at INTEGER',
    "ALTER TABLE social_circles ADD COLUMN visibility TEXT NOT NULL DEFAULT 'public'",
    "ALTER TABLE social_circle_members ADD COLUMN role TEXT NOT NULL DEFAULT 'member'",
    "ALTER TABLE direct_messages ADD COLUMN kind TEXT NOT NULL DEFAULT 'text'",
    "ALTER TABLE direct_messages ADD COLUMN media TEXT NOT NULL DEFAULT ''",
    'ALTER TABLE direct_messages ADD COLUMN shared_record_id INTEGER',
    // Coins already taken back from a purchase by refunds and chargebacks.
    'ALTER TABLE coin_purchases ADD COLUMN reversed_coins INTEGER NOT NULL DEFAULT 0',
    // Stripe's own live/test mark for the purchase.
    'ALTER TABLE coin_purchases ADD COLUMN livemode INTEGER'
  ]) {
    try { database.exec(statement); } catch { /* Column already exists. */ }
  }
  // The same rule as for social_profiles, on the column that access checks read. Here because older files gain it above.
  database.exec(`CREATE TRIGGER IF NOT EXISTS users_minor_privacy_update
AFTER UPDATE OF is_private ON users
WHEN NEW.is_private = 0
  AND EXISTS (SELECT 1 FROM identity_users WHERE legacy_user_id = NEW.id AND date_of_birth IS NOT NULL AND date(date_of_birth) > date('now','-18 years'))
BEGIN
  UPDATE users SET is_private = 1 WHERE id = NEW.id;
END`);
  // Official and automated community accounts: is_automated marks them, badge_label is what visitors see.
  const userColumns = new Set((database.prepare('PRAGMA table_info(users)').all() as { name: string }[]).map(column => column.name));
  if (!userColumns.has('is_automated')) database.exec('ALTER TABLE users ADD COLUMN is_automated INTEGER NOT NULL DEFAULT 0');
  if (!userColumns.has('badge_label')) database.exec('ALTER TABLE users ADD COLUMN badge_label TEXT');
  database.exec('CREATE UNIQUE INDEX IF NOT EXISTS users_phone_number_unique ON users(phone_number) WHERE phone_number IS NOT NULL');
}

function ensureLivePlatformSqliteSchema(database: DatabaseSync) {
  database.exec(`
CREATE TABLE IF NOT EXISTS live_sessions(
  id TEXT PRIMARY KEY,
  host_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  title TEXT NOT NULL DEFAULT 'SIR. NETWORK Live',
  status TEXT NOT NULL DEFAULT 'starting',
  media_architecture TEXT NOT NULL DEFAULT 'direct_p2p',
  started_at INTEGER NOT NULL,
  ended_at INTEGER,
  revision INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS live_sessions_status ON live_sessions(status,updated_at);
CREATE TABLE IF NOT EXISTS live_session_participants(
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES live_sessions(id) ON DELETE CASCADE,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  role TEXT NOT NULL,
  status TEXT NOT NULL,
  display_name TEXT NOT NULL DEFAULT '',
  client_id TEXT,
  media_channel TEXT,
  audio_muted INTEGER NOT NULL DEFAULT 0,
  video_muted INTEGER NOT NULL DEFAULT 0,
  requested_at INTEGER,
  admitted_at INTEGER,
  connected_at INTEGER,
  left_at INTEGER,
  removed_at INTEGER,
  updated_at INTEGER NOT NULL,
  UNIQUE(session_id,user_id,role)
);
CREATE INDEX IF NOT EXISTS live_session_participants_session ON live_session_participants(session_id,status,updated_at);
CREATE TABLE IF NOT EXISTS live_session_invites(
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES live_sessions(id) ON DELETE CASCADE,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at INTEGER NOT NULL,
  revoked_at INTEGER,
  accepted_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  accepted_at INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS live_session_invites_session ON live_session_invites(session_id,expires_at);
CREATE TABLE IF NOT EXISTS live_session_events(
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES live_sessions(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  actor_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  participant_id TEXT,
  payload TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS live_session_events_cursor ON live_session_events(session_id,created_at,id);
CREATE TABLE IF NOT EXISTS live_session_chat_settings(
  session_id TEXT PRIMARY KEY REFERENCES live_sessions(id) ON DELETE CASCADE,
  enabled INTEGER NOT NULL DEFAULT 1,
  read_only INTEGER NOT NULL DEFAULT 0,
  slow_mode_seconds INTEGER NOT NULL DEFAULT 0,
  blocked_keywords TEXT NOT NULL DEFAULT '[]',
  revision INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL,
  updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL
);
CREATE TABLE IF NOT EXISTS live_session_reactions(
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES live_sessions(id) ON DELETE CASCADE,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  reaction TEXT NOT NULL,
  client_request_id TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS live_session_reactions_cursor ON live_session_reactions(session_id,created_at);
CREATE TABLE IF NOT EXISTS live_viewer_presence(session_id TEXT NOT NULL,viewer_id TEXT NOT NULL,user_id INTEGER,last_seen INTEGER NOT NULL,PRIMARY KEY(session_id,viewer_id));
CREATE INDEX IF NOT EXISTS live_viewer_presence_seen ON live_viewer_presence(session_id,last_seen);
CREATE TABLE IF NOT EXISTS stream_destinations(id INTEGER PRIMARY KEY AUTOINCREMENT,platform TEXT NOT NULL,server_url TEXT NOT NULL,key_sealed TEXT NOT NULL DEFAULT '',key_ending TEXT NOT NULL DEFAULT '',title TEXT NOT NULL DEFAULT '',active INTEGER NOT NULL DEFAULT 0,per_show INTEGER NOT NULL DEFAULT 0,created INTEGER NOT NULL,updated INTEGER NOT NULL,updated_by INTEGER);
CREATE TABLE IF NOT EXISTS live_relays(session_id TEXT PRIMARY KEY,room TEXT NOT NULL,egress_id TEXT,status TEXT NOT NULL,targets TEXT NOT NULL DEFAULT '[]',detail TEXT NOT NULL DEFAULT '',created INTEGER NOT NULL,updated INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS live_chat_blocks(user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,blocked_by INTEGER,created INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS live_catalog_videos(id INTEGER PRIMARY KEY AUTOINCREMENT,title TEXT NOT NULL,description TEXT NOT NULL DEFAULT '',category TEXT NOT NULL DEFAULT 'Culture',source_type TEXT NOT NULL DEFAULT 'mp4',playback_url TEXT NOT NULL DEFAULT '',mux_playback_id TEXT NOT NULL DEFAULT '',thumbnail_url TEXT NOT NULL DEFAULT '',duration_label TEXT NOT NULL DEFAULT '',is_featured INTEGER NOT NULL DEFAULT 0,is_active INTEGER NOT NULL DEFAULT 0,status TEXT NOT NULL DEFAULT 'hidden',featured INTEGER NOT NULL DEFAULT 0,archived INTEGER NOT NULL DEFAULT 0,sort_order INTEGER NOT NULL DEFAULT 0,created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL,published_at INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS live_catalog_videos_public_order ON live_catalog_videos(status,archived,featured,sort_order,id);
`);
  for (const statement of [
    "ALTER TABLE sir_live_chat_messages ADD COLUMN session_id TEXT NOT NULL DEFAULT 'legacy'",
    'ALTER TABLE sir_live_chat_messages ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0',
    'ALTER TABLE sir_live_chat_messages ADD COLUMN moderated_by INTEGER',
    'ALTER TABLE sir_live_chat_messages ADD COLUMN moderated_at INTEGER',
    "ALTER TABLE live_catalog_videos ADD COLUMN source_type TEXT NOT NULL DEFAULT 'mp4'",
    "ALTER TABLE live_catalog_videos ADD COLUMN duration_label TEXT NOT NULL DEFAULT ''",
    'ALTER TABLE live_catalog_videos ADD COLUMN is_featured INTEGER NOT NULL DEFAULT 0',
    'ALTER TABLE live_catalog_videos ADD COLUMN is_active INTEGER NOT NULL DEFAULT 0',
    'ALTER TABLE live_catalog_videos ADD COLUMN published_at INTEGER NOT NULL DEFAULT 0',
    // The gift goal, gifter spotlight and like counter (lib/live/goal-store.ts).
    'ALTER TABLE live_sessions ADD COLUMN goal_title TEXT',
    'ALTER TABLE live_sessions ADD COLUMN goal_target_cents INTEGER NOT NULL DEFAULT 0',
    'ALTER TABLE live_sessions ADD COLUMN goal_current_cents INTEGER NOT NULL DEFAULT 0',
    'ALTER TABLE live_sessions ADD COLUMN top_gifter_name TEXT',
    'ALTER TABLE live_sessions ADD COLUMN top_gifter_cents INTEGER NOT NULL DEFAULT 0',
    'ALTER TABLE live_sessions ADD COLUMN latest_gifter_name TEXT',
    'ALTER TABLE live_sessions ADD COLUMN latest_gift_cents INTEGER NOT NULL DEFAULT 0',
    'ALTER TABLE live_sessions ADD COLUMN like_count INTEGER NOT NULL DEFAULT 0',
  ]) {
    try { database.exec(statement); } catch { /* Column already exists. */ }
  }
  database.exec("UPDATE live_catalog_videos SET source_type=CASE WHEN mux_playback_id<>'' THEN 'mux' WHEN playback_url LIKE '%.m3u8%' THEN 'hls' ELSE source_type END, is_featured=featured, is_active=CASE WHEN status='active' AND archived=0 THEN 1 ELSE 0 END, published_at=CASE WHEN published_at>0 THEN published_at ELSE created_at END");
}

/** The gift goal, gifter spotlight and like counter (lib/live/goal-store.ts). One statement, so all of it is there or none. */
const postgresLiveGoal = 'ALTER TABLE live_sessions ADD COLUMN IF NOT EXISTS goal_title TEXT,ADD COLUMN IF NOT EXISTS goal_target_cents BIGINT NOT NULL DEFAULT 0,ADD COLUMN IF NOT EXISTS goal_current_cents BIGINT NOT NULL DEFAULT 0,ADD COLUMN IF NOT EXISTS top_gifter_name TEXT,ADD COLUMN IF NOT EXISTS top_gifter_cents BIGINT NOT NULL DEFAULT 0,ADD COLUMN IF NOT EXISTS latest_gifter_name TEXT,ADD COLUMN IF NOT EXISTS latest_gift_cents BIGINT NOT NULL DEFAULT 0,ADD COLUMN IF NOT EXISTS like_count BIGINT NOT NULL DEFAULT 0';

const livePlatformPostgresSchema = `
CREATE TABLE IF NOT EXISTS live_sessions(
  id TEXT PRIMARY KEY,
  host_user_id BIGINT REFERENCES users(id) ON DELETE SET NULL,
  title TEXT NOT NULL DEFAULT 'SIR. NETWORK Live',
  status TEXT NOT NULL DEFAULT 'starting',
  media_architecture TEXT NOT NULL DEFAULT 'direct_p2p',
  started_at BIGINT NOT NULL,
  ended_at BIGINT,
  revision INTEGER NOT NULL DEFAULT 0,
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS live_sessions_status ON live_sessions(status,updated_at);
CREATE TABLE IF NOT EXISTS live_session_participants(
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES live_sessions(id) ON DELETE CASCADE,
  user_id BIGINT REFERENCES users(id) ON DELETE SET NULL,
  role TEXT NOT NULL,
  status TEXT NOT NULL,
  display_name TEXT NOT NULL DEFAULT '',
  client_id TEXT,
  media_channel TEXT,
  audio_muted BOOLEAN NOT NULL DEFAULT FALSE,
  video_muted BOOLEAN NOT NULL DEFAULT FALSE,
  requested_at BIGINT,
  admitted_at BIGINT,
  connected_at BIGINT,
  left_at BIGINT,
  removed_at BIGINT,
  updated_at BIGINT NOT NULL,
  UNIQUE(session_id,user_id,role)
);
CREATE INDEX IF NOT EXISTS live_session_participants_session ON live_session_participants(session_id,status,updated_at);
CREATE TABLE IF NOT EXISTS live_session_invites(
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES live_sessions(id) ON DELETE CASCADE,
  created_by BIGINT REFERENCES users(id) ON DELETE SET NULL,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at BIGINT NOT NULL,
  revoked_at BIGINT,
  accepted_by BIGINT REFERENCES users(id) ON DELETE SET NULL,
  accepted_at BIGINT,
  created_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS live_session_invites_session ON live_session_invites(session_id,expires_at);
CREATE TABLE IF NOT EXISTS live_session_events(
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES live_sessions(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  actor_user_id BIGINT REFERENCES users(id) ON DELETE SET NULL,
  participant_id TEXT,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS live_session_events_cursor ON live_session_events(session_id,created_at,id);
CREATE TABLE IF NOT EXISTS live_session_chat_settings(
  session_id TEXT PRIMARY KEY REFERENCES live_sessions(id) ON DELETE CASCADE,
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  read_only BOOLEAN NOT NULL DEFAULT FALSE,
  slow_mode_seconds INTEGER NOT NULL DEFAULT 0,
  blocked_keywords JSONB NOT NULL DEFAULT '[]'::jsonb,
  revision INTEGER NOT NULL DEFAULT 0,
  updated_at BIGINT NOT NULL,
  updated_by BIGINT REFERENCES users(id) ON DELETE SET NULL
);
CREATE TABLE IF NOT EXISTS live_session_reactions(
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES live_sessions(id) ON DELETE CASCADE,
  user_id BIGINT REFERENCES users(id) ON DELETE SET NULL,
  reaction TEXT NOT NULL,
  client_request_id TEXT NOT NULL UNIQUE,
  created_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS live_session_reactions_cursor ON live_session_reactions(session_id,created_at);
CREATE TABLE IF NOT EXISTS live_viewer_presence(session_id TEXT NOT NULL,viewer_id TEXT NOT NULL,user_id BIGINT,last_seen BIGINT NOT NULL,PRIMARY KEY(session_id,viewer_id));
CREATE INDEX IF NOT EXISTS live_viewer_presence_seen ON live_viewer_presence(session_id,last_seen);
CREATE TABLE IF NOT EXISTS stream_destinations(id BIGSERIAL PRIMARY KEY,platform TEXT NOT NULL,server_url TEXT NOT NULL,key_sealed TEXT NOT NULL DEFAULT '',key_ending TEXT NOT NULL DEFAULT '',title TEXT NOT NULL DEFAULT '',active INTEGER NOT NULL DEFAULT 0,per_show INTEGER NOT NULL DEFAULT 0,created BIGINT NOT NULL,updated BIGINT NOT NULL,updated_by BIGINT);
CREATE TABLE IF NOT EXISTS live_relays(session_id TEXT PRIMARY KEY,room TEXT NOT NULL,egress_id TEXT,status TEXT NOT NULL,targets TEXT NOT NULL DEFAULT '[]',detail TEXT NOT NULL DEFAULT '',created BIGINT NOT NULL,updated BIGINT NOT NULL);
CREATE TABLE IF NOT EXISTS live_chat_blocks(user_id BIGINT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,blocked_by BIGINT,created BIGINT NOT NULL);
CREATE TABLE IF NOT EXISTS live_catalog_videos(id BIGSERIAL PRIMARY KEY,title TEXT NOT NULL,description TEXT NOT NULL DEFAULT '',category TEXT NOT NULL DEFAULT 'Culture',source_type TEXT NOT NULL DEFAULT 'mp4',playback_url TEXT NOT NULL DEFAULT '',mux_playback_id TEXT NOT NULL DEFAULT '',thumbnail_url TEXT NOT NULL DEFAULT '',duration_label TEXT NOT NULL DEFAULT '',is_featured BOOLEAN NOT NULL DEFAULT FALSE,is_active BOOLEAN NOT NULL DEFAULT FALSE,status TEXT NOT NULL DEFAULT 'hidden',featured BOOLEAN NOT NULL DEFAULT FALSE,archived BOOLEAN NOT NULL DEFAULT FALSE,sort_order INTEGER NOT NULL DEFAULT 0,created_by BIGINT REFERENCES users(id) ON DELETE SET NULL,created_at BIGINT NOT NULL,updated_at BIGINT NOT NULL,published_at BIGINT NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS live_catalog_videos_public_order ON live_catalog_videos(status,archived,featured,sort_order,id);
ALTER TABLE live_catalog_videos ADD COLUMN IF NOT EXISTS source_type TEXT NOT NULL DEFAULT 'mp4';
ALTER TABLE live_catalog_videos ADD COLUMN IF NOT EXISTS duration_label TEXT NOT NULL DEFAULT '';
ALTER TABLE live_catalog_videos ADD COLUMN IF NOT EXISTS is_featured BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE live_catalog_videos ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE live_catalog_videos ADD COLUMN IF NOT EXISTS published_at BIGINT NOT NULL DEFAULT 0;
UPDATE live_catalog_videos SET source_type=CASE WHEN mux_playback_id<>'' THEN 'mux' WHEN playback_url LIKE '%.m3u8%' THEN 'hls' ELSE source_type END,is_featured=featured,is_active=(status='active' AND NOT archived),published_at=CASE WHEN published_at>0 THEN published_at ELSE created_at END;
ALTER TABLE sir_live_chat_messages ADD COLUMN IF NOT EXISTS session_id TEXT NOT NULL DEFAULT 'legacy';
ALTER TABLE sir_live_chat_messages ADD COLUMN IF NOT EXISTS pinned BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE sir_live_chat_messages ADD COLUMN IF NOT EXISTS moderated_by BIGINT;
ALTER TABLE sir_live_chat_messages ADD COLUMN IF NOT EXISTS moderated_at BIGINT;
CREATE INDEX IF NOT EXISTS sir_live_chat_messages_session ON sir_live_chat_messages(session_id,created);
${postgresLiveGoal};
`;

type SqlExecutor = {
  unsafe<T extends unknown[] = unknown[]>(statement: string, params?: unknown[]): Promise<T>;
};

type TransactionContext = SqlExecutor | 'sqlite';
const transactionContext = new AsyncLocalStorage<TransactionContext>();
let sqliteTransactionTail: Promise<void> = Promise.resolve();

function ensureAvailable() {
  if (usingPostgres) return;
  if (process.env.VERCEL === '1') {
    throw new DatabaseUnavailableError('Production database is not configured. Set DATABASE_URL before enabling account data.');
  }
}

function getSqlite() {
  ensureAvailable();
  if (!sqlite) {
    const dbPath = process.env.SIR_DB || path.join(process.cwd(), 'data', 'sir.sqlite3');
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    sqlite = new DatabaseSync(dbPath);
    sqlite.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 10000;');
    sqlite.exec(sqliteSchema);
  }
  return sqlite;
}

function getPostgres() {
  if (!pg) {
    if (!databaseUrl) throw new DatabaseUnavailableError();
    pg = postgres(databaseUrl, {
      max: 3,
      idle_timeout: 20,
      types: {
        // Routes pass JSON.stringify(...) for JSON/JSONB columns, matching SQLite TEXT. The default
        // serializer would stringify again and store a JSONB string scalar instead of an object.
        json: { to: 114, from: [114, 3802], serialize: (value: unknown) => typeof value === 'string' ? value : JSON.stringify(value), parse: (value: string) => JSON.parse(value) },
        // BIGINT ids, counts and epoch seconds come back as numbers, as they do from SQLite.
        bigint: { to: 20, from: [20], serialize: (value: unknown) => String(value), parse: (value: string) => Number(value) }
      }
    });
  }
  return pg;
}

function postgresExecutor(): SqlExecutor {
  return transactionContext.getStore() && transactionContext.getStore() !== 'sqlite'
    ? transactionContext.getStore() as SqlExecutor
    : getPostgres();
}

function toPostgres(statement: string) {
  let index = 0;
  return statement.replace(/\?/g, () => `$${++index}`);
}

/**
 * PostgreSQL: the DDL runs only when the schema text changed since it last ran against this database (a fingerprint in
 * network_settings), so warm and cold server instances skip it. When it does run, an advisory lock makes instances
 * take turns, so two of them never race on the same catalog rows ("tuple concurrently updated"). To force a rerun,
 * delete the network_settings row whose key is POSTGRES_SCHEMA_VERSION_KEY.
 */
const POSTGRES_SCHEMA_VERSION_KEY = 'runtime_schema_version';
const postgresSchemaVersion = createHash('sha256').update(postgresSchema).update(livePlatformPostgresSchema).digest('hex').slice(0, 32);

async function postgresSchemaIsCurrent(executor: SqlExecutor) {
  // A fresh database has no network_settings table yet; reading it then would fail (and abort a transaction).
  const [table] = await executor.unsafe<{ present: boolean }[]>("SELECT to_regclass('network_settings') IS NOT NULL AS present");
  if (!table?.present) return false;
  const [row] = await executor.unsafe<{ value: string }[]>('SELECT value FROM network_settings WHERE key = $1', [POSTGRES_SCHEMA_VERSION_KEY]);
  return row?.value === postgresSchemaVersion;
}

function isPostgresOwnershipError(error: unknown) {
  const code = typeof error === 'object' && error !== null && 'code' in error
    ? (error as { code?: unknown }).code
    : undefined;
  const message = error instanceof Error ? error.message : String(error);
  return code === '42501' || /must be owner of/i.test(message);
}

function splitPostgresStatements(sqlText: string) {
  const statements: string[] = [];
  let start = 0;
  let quote: "'" | '"' | null = null;
  let dollarQuote: string | null = null;
  let lineComment = false;
  let blockComment = false;

  for (let index = 0; index < sqlText.length; index += 1) {
    const character = sqlText[index];
    const next = sqlText[index + 1];

    if (lineComment) {
      if (character === '\n') lineComment = false;
      continue;
    }
    if (blockComment) {
      if (character === '*' && next === '/') {
        blockComment = false;
        index += 1;
      }
      continue;
    }
    if (dollarQuote) {
      if (sqlText.startsWith(dollarQuote, index)) {
        index += dollarQuote.length - 1;
        dollarQuote = null;
      }
      continue;
    }
    if (quote) {
      if (character === quote) {
        if (next === quote) index += 1;
        else quote = null;
      }
      continue;
    }
    if (character === '-' && next === '-') {
      lineComment = true;
      index += 1;
      continue;
    }
    if (character === '/' && next === '*') {
      blockComment = true;
      index += 1;
      continue;
    }
    if (character === "'" || character === '"') {
      quote = character;
      continue;
    }
    if (character === '$') {
      const tag = sqlText.slice(index).match(/^\$(?:[A-Za-z_][A-Za-z0-9_]*)?\$/)?.[0];
      if (tag) {
        dollarQuote = tag;
        index += tag.length - 1;
        continue;
      }
    }
    if (character === ';') {
      const statement = sqlText.slice(start, index + 1).trim();
      if (statement) statements.push(statement);
      start = index + 1;
    }
  }

  const tail = sqlText.slice(start).trim();
  if (tail) statements.push(tail);
  return statements;
}

function stripLeadingSqlComments(statement: string) {
  return statement
    .replace(/^\s*(?:(?:--[^\r\n]*(?:\r?\n|$))|(?:\/\*[\s\S]*?\*\/\s*))+/g, '')
    .trim();
}

async function postgresRelationExists(executor: SqlExecutor, relation: string) {
  const [row] = await executor.unsafe<{ present: boolean }[]>('SELECT to_regclass($1) IS NOT NULL AS present', [relation]);
  return Boolean(row?.present);
}

async function postgresColumnExists(executor: SqlExecutor, relation: string, column: string) {
  const [row] = await executor.unsafe<{ present: boolean }[]>(`
    SELECT EXISTS (
      SELECT 1
      FROM pg_attribute
      WHERE attrelid = to_regclass($1)
        AND attname = $2
        AND NOT attisdropped
    ) AS present
  `, [relation, column]);
  return Boolean(row?.present);
}

async function postgresTriggerExists(executor: SqlExecutor, relation: string, trigger: string) {
  const [row] = await executor.unsafe<{ present: boolean }[]>(`
    SELECT EXISTS (
      SELECT 1
      FROM pg_trigger
      WHERE tgrelid = to_regclass($1)
        AND tgname = $2
        AND NOT tgisinternal
    ) AS present
  `, [relation, trigger]);
  return Boolean(row?.present);
}

async function postgresFunctionExists(executor: SqlExecutor, functionName: string) {
  const unqualifiedName = functionName.split('.').at(-1)?.replace(/^"|"$/g, '') ?? functionName;
  const [row] = await executor.unsafe<{ present: boolean }[]>(`
    SELECT EXISTS (
      SELECT 1
      FROM pg_proc
      JOIN pg_namespace ON pg_namespace.oid = pg_proc.pronamespace
      WHERE pg_namespace.nspname = current_schema()
        AND pg_proc.proname = $1
    ) AS present
  `, [unqualifiedName]);
  return Boolean(row?.present);
}

type PostgresSchemaObject =
  | { kind: 'relation'; relation: string }
  | { kind: 'column'; relation: string; column: string }
  | { kind: 'trigger'; relation: string; trigger: string }
  | { kind: 'function'; functionName: string }
  | null;

function postgresSchemaObject(statement: string): PostgresSchemaObject {
  const normalized = stripLeadingSqlComments(statement).replace(/\s+/g, ' ');
  let match = normalized.match(/^CREATE\s+TABLE\s+IF\s+NOT\s+EXISTS\s+([^\s(]+)/i);
  if (match) return { kind: 'relation', relation: match[1] };

  match = normalized.match(/^CREATE\s+(?:UNIQUE\s+)?INDEX\s+IF\s+NOT\s+EXISTS\s+([^\s(]+)\s+ON\s+([^\s(]+)/i);
  if (match) return { kind: 'relation', relation: match[1] };

  match = normalized.match(/^ALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?:ONLY\s+)?([^\s]+)\s+ADD\s+COLUMN\s+IF\s+NOT\s+EXISTS\s+([^\s(]+)/i);
  if (match) return { kind: 'column', relation: match[1], column: match[2] };

  match = normalized.match(/^DROP\s+TRIGGER\s+IF\s+EXISTS\s+([^\s]+)\s+ON\s+([^\s;]+)/i);
  if (match) return { kind: 'trigger', trigger: match[1], relation: match[2] };

  match = normalized.match(/^CREATE\s+(?:OR\s+REPLACE\s+)?TRIGGER\s+([^\s]+)[\s\S]*?\sON\s+([^\s;]+)/i);
  if (match) return { kind: 'trigger', trigger: match[1], relation: match[2] };

  match = normalized.match(/^CREATE\s+OR\s+REPLACE\s+FUNCTION\s+([^\s(]+)/i);
  if (match) return { kind: 'function', functionName: match[1] };

  // The monetization trigger is created inside a DO block that already checks pg_trigger.
  match = normalized.match(/tgname\s*=\s*'([^']+)'[\s\S]*?CREATE\s+TRIGGER\s+[^\s]+[\s\S]*?\sON\s+([^\s;]+)/i);
  if (match) return { kind: 'trigger', trigger: match[1], relation: match[2] };

  return null;
}

async function postgresSchemaObjectExists(executor: SqlExecutor, object: PostgresSchemaObject) {
  if (!object) return false;
  if (object.kind === 'relation') return postgresRelationExists(executor, object.relation);
  if (object.kind === 'column') return postgresColumnExists(executor, object.relation, object.column);
  if (object.kind === 'trigger') return postgresTriggerExists(executor, object.relation, object.trigger);
  return postgresFunctionExists(executor, object.functionName);
}

async function postgresOwnershipTargetExists(executor: SqlExecutor, error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  const table = message.match(/must be owner of table\s+([^\s,]+)/i)?.[1];
  if (table) return postgresRelationExists(executor, table);
  const functionName = message.match(/must be owner of function\s+([^\s(]+)/i)?.[1];
  if (functionName) return postgresFunctionExists(executor, functionName);
  return false;
}

async function shouldSkipPostgresSchemaStatement(executor: SqlExecutor, statement: string) {
  const object = postgresSchemaObject(statement);
  if (!object) return false;

  // IF NOT EXISTS is not enough for PostgreSQL DDL: CREATE INDEX, CREATE TABLE, and ALTER TABLE
  // still perform ownership checks before discovering that the object is already present.
  if (object.kind === 'trigger') {
    const normalized = stripLeadingSqlComments(statement).trimStart().toUpperCase();
    if (normalized.startsWith('DROP TRIGGER')) return !(await postgresSchemaObjectExists(executor, object));
    if (normalized.startsWith('CREATE TRIGGER')) return await postgresSchemaObjectExists(executor, object);
  }
  if (object.kind === 'relation' || object.kind === 'column') {
    return await postgresSchemaObjectExists(executor, object);
  }
  // CREATE OR REPLACE FUNCTION also requires ownership when the function already exists. A
  // non-owner cannot replace it, but does not need to replace the compatible function here.
  if (object.kind === 'function') return await postgresFunctionExists(executor, object.functionName);
  return false;
}

async function executePostgresSchema(executor: SqlExecutor, schemaText: string) {
  for (const [index, statement] of splitPostgresStatements(schemaText).entries()) {
    if (await shouldSkipPostgresSchemaStatement(executor, statement)) continue;

    const savepoint = `sir_schema_statement_${index}`;
    await executor.unsafe(`SAVEPOINT ${savepoint}`);
    try {
      await executor.unsafe(statement);
      await executor.unsafe(`RELEASE SAVEPOINT ${savepoint}`);
    } catch (error) {
      await executor.unsafe(`ROLLBACK TO SAVEPOINT ${savepoint}`);
      await executor.unsafe(`RELEASE SAVEPOINT ${savepoint}`);

      // A non-owner may not alter/drop/recreate an object owned by the migration role. If the
      // object is already there, it is safe to leave it untouched and continue the bootstrap.
      if (isPostgresOwnershipError(error)) {
        const objectExists = await postgresSchemaObjectExists(executor, postgresSchemaObject(statement));
        if (objectExists || await postgresOwnershipTargetExists(executor, error)) continue;
      }
      throw error;
    }
  }
}

async function applyPostgresSchema() {
  if (await postgresSchemaIsCurrent(getPostgres())) return;
  await getPostgres().begin(async transaction => {
    const tx = transaction as unknown as SqlExecutor;
    await tx.unsafe("SELECT pg_advisory_xact_lock(hashtext('sir_network_runtime_schema'))");
    // Another instance may have applied this version while this one waited for the lock.
    if (await postgresSchemaIsCurrent(tx)) return;
    await executePostgresSchema(tx, postgresSchema);
    await executePostgresSchema(tx, livePlatformPostgresSchema);
    await tx.unsafe('INSERT INTO network_settings(key,value) VALUES($1,$2) ON CONFLICT(key) DO UPDATE SET value = EXCLUDED.value', [POSTGRES_SCHEMA_VERSION_KEY, postgresSchemaVersion]);
  });
}

/**
 * Added after the live database was created. ensureDatabaseSchema skips the full schema there, so these are checked and
 * applied by themselves. They carry no foreign keys: the app may not own the accounts table, and needs no lock on it.
 */
const postgresLiveColumn = 'ALTER TABLE live_stream_state ADD COLUMN IF NOT EXISTS publisher_user_id BIGINT';
const postgresLivePeers = [
  'CREATE TABLE IF NOT EXISTS live_signal_peers(channel TEXT NOT NULL,viewer_id TEXT NOT NULL,user_id BIGINT,identity_key TEXT NOT NULL,last_seen BIGINT NOT NULL,revoked_at BIGINT,PRIMARY KEY(channel,viewer_id))',
  'CREATE INDEX IF NOT EXISTS live_signal_peers_channel_seen ON live_signal_peers(channel,last_seen)'
];
/** Sending a live to other platforms: the saved platforms, and what is being sent. */
const postgresLiveSending: [table: string, statement: string][] = [
  ['stream_destinations', "CREATE TABLE IF NOT EXISTS stream_destinations(id BIGSERIAL PRIMARY KEY,platform TEXT NOT NULL,server_url TEXT NOT NULL,key_sealed TEXT NOT NULL DEFAULT '',key_ending TEXT NOT NULL DEFAULT '',title TEXT NOT NULL DEFAULT '',active INTEGER NOT NULL DEFAULT 0,per_show INTEGER NOT NULL DEFAULT 0,created BIGINT NOT NULL,updated BIGINT NOT NULL,updated_by BIGINT)"],
  ['live_relays', "CREATE TABLE IF NOT EXISTS live_relays(session_id TEXT PRIMARY KEY,room TEXT NOT NULL,egress_id TEXT,status TEXT NOT NULL,targets TEXT NOT NULL DEFAULT '[]',detail TEXT NOT NULL DEFAULT '',created BIGINT NOT NULL,updated BIGINT NOT NULL)"]
];
const LIVE_ADDITIONS_RETRY_MS = 30_000;
let liveAdditionsRetryAt = 0;
let liveAdditionsReported = false;

/** Only what is missing, so a database that already has the column is never asked to alter the table. */
async function missingPostgresLiveAdditions(executor: SqlExecutor) {
  const hasColumn = await postgresColumnExists(executor, 'live_stream_state', 'publisher_user_id');
  const hasPeers = await postgresRelationExists(executor, 'live_signal_peers');
  const hasGoal = !(await postgresRelationExists(executor, 'live_sessions')) || await postgresColumnExists(executor, 'live_sessions', 'like_count');
  const sending: string[] = [];
  for (const [table, statement] of postgresLiveSending) if (!(await postgresRelationExists(executor, table))) sending.push(statement);
  return [...(hasColumn ? [] : [postgresLiveColumn]), ...(hasPeers ? [] : postgresLivePeers), ...(hasGoal ? [] : [postgresLiveGoal]), ...sending];
}

/** A failure is logged once and tried again later. It never throws, so pages that do not need these keep working. */
async function ensurePostgresLiveAdditions() {
  if (Date.now() < liveAdditionsRetryAt) return false;
  try {
    if ((await missingPostgresLiveAdditions(getPostgres())).length === 0) return true;
    await getPostgres().begin(async transaction => {
      const tx = transaction as unknown as SqlExecutor;
      await tx.unsafe("SET LOCAL lock_timeout = '5s'");
      await tx.unsafe("SELECT pg_advisory_xact_lock(hashtext('sir_network_runtime_schema'))");
      // Another instance may have added them while this one waited for the lock.
      for (const statement of await missingPostgresLiveAdditions(tx)) await tx.unsafe(statement);
    });
    return true;
  } catch (error) {
    liveAdditionsRetryAt = Date.now() + LIVE_ADDITIONS_RETRY_MS;
    if (!liveAdditionsReported) {
      liveAdditionsReported = true;
      const hint = isPostgresOwnershipError(error) ? ' Run "npm run db:live" once to add them.' : '';
      console.error(`[database] Live additions could not be applied: ${error instanceof Error ? error.message : error}.${hint}`);
    }
    return false;
  }
}

/**
 * Also added after the live database was created. Kept apart from the live additions so that neither can hold up the
 * other: without the column, purchases still work and only the live/test mark is not kept (lib/monetization/coins.ts).
 */
async function ensurePostgresPurchaseMode() {
  try {
    const sql = getPostgres();
    if (!await postgresRelationExists(sql, 'coin_purchases') || await postgresColumnExists(sql, 'coin_purchases', 'livemode')) return;
    await sql.begin(async tx => {
      await tx.unsafe("SET LOCAL lock_timeout = '5s'");
      await tx.unsafe('ALTER TABLE coin_purchases ADD COLUMN IF NOT EXISTS livemode BOOLEAN');
    });
  } catch (error) {
    console.error(`[database] coin_purchases.livemode could not be added: ${error instanceof Error ? error.message : error}. Run "npm run db:live" once to add it.`);
  }
}

export async function ensureDatabaseSchema() {
  if (schemaReady) return;
  // A failed run clears the shared promise so the next request tries again, as before.
  schemaPromise ??= (async () => {
    // Existing Neon branches already have the tables required by account and live reads. Avoid
    // replaying the full additive schema against those branches on every cold server instance.
    if (usingPostgres) {
      const [row] = await getPostgres().unsafe<{ ready: boolean }[]>(
        "SELECT to_regclass('public.live_catalog_videos') IS NOT NULL AND to_regclass('public.social_profiles') IS NOT NULL AND to_regclass('public.identity_users') IS NOT NULL AS ready"
      );
      if (row?.ready) {
        const ready = await ensurePostgresLiveAdditions();
        if (ready) await ensurePostgresPurchaseMode();
        schemaReady = ready;
        return;
      }
    }
    await applyDatabaseSchema();
  })().finally(() => { if (!schemaReady) schemaPromise = null; });
  return schemaPromise;
}

async function applyDatabaseSchema() {
  if (usingPostgres) {
    await applyPostgresSchema();
  } else {
    getSqlite();
    ensureSqliteSocialColumns();
    ensureLivePlatformSqliteSchema(getSqlite());
    // Local SQLite provisions the official accounts here; PostgreSQL does it in `npm run db:migrate`.
    await (sqliteSeeding ??= seedOfficialSocialAccounts().catch(error => {
      console.error('Official social account seeding failed:', error instanceof Error ? error.message : error);
    }));
  }
  schemaReady = true;
}

let sqliteSeeding: Promise<unknown> | null = null;

/** The `?`-placeholder adapter official-social.mjs runs against, backed by the active engine. */
export function officialSocialDb(): OfficialDb {
  return {
    get: (statement, params = []) => dbGet(statement, params),
    all: (statement, params = []) => dbAll(statement, params),
    run: async (statement, params = []) => {
      const result = await dbRun(statement, params) as { changes?: number | bigint; count?: number } | undefined;
      return { changes: Number(result?.changes ?? result?.count ?? 0) };
    },
    insert: (statement, params = []) => dbInsert(statement, params),
    bool: dbBool
  };
}

/**
 * Provision SIR Network's official and automated community accounts (ordinary users rows with is_automated and a
 * badge_label) and their starter content, once. Idempotent: a network_settings marker makes every later run a no-op.
 * Called from local SQLite setup above; scripts/migrate-postgres.mjs runs the same official-social.mjs code.
 */
export async function seedOfficialSocialAccounts() {
  return dbTransaction(() => seedOfficialSocial(officialSocialDb()));
}

export function databaseMode() {
  return usingPostgres ? 'postgres' : process.env.VERCEL === '1' ? 'unconfigured' : 'sqlite';
}

export function hasConfiguredProductionDatabase() {
  return usingPostgres;
}

/**
 * A boolean query parameter for the active engine: postgres.js serializes anything but `true` as false for BOOLEAN
 * columns, and node:sqlite rejects JavaScript booleans, so SQLite gets 1/0.
 */
export function dbBool(value: unknown) {
  return usingPostgres ? Boolean(value) : value ? 1 : 0;
}

export async function dbGet<T extends DbRow = DbRow>(statement: string, params: unknown[] = []) {
  if (usingPostgres) {
    const rows = await postgresExecutor().unsafe<T[]>(toPostgres(statement), params);
    return rows[0] ?? null;
  }
  const row = (getSqlite().prepare(statement) as any).get(...params) as T | undefined;
  return row ?? null;
}

export async function dbAll<T extends DbRow = DbRow>(statement: string, params: unknown[] = []) {
  if (usingPostgres) return postgresExecutor().unsafe<T[]>(toPostgres(statement), params);
  return (getSqlite().prepare(statement) as any).all(...params) as T[];
}

export async function dbRun(statement: string, params: unknown[] = []) {
  if (usingPostgres) return postgresExecutor().unsafe(toPostgres(statement), params);
  return (getSqlite().prepare(statement) as any).run(...params);
}

/**
 * Insert a row and return the identifier generated by that same insert.
 * This deliberately avoids a follow-up "latest row" query, which is racy
 * when two requests from the same owner are created concurrently.
 */
export async function dbInsert(statement: string, params: unknown[] = []) {
  if (usingPostgres) {
    const rows = await postgresExecutor().unsafe<{ id: number }[]>(`${toPostgres(statement)} RETURNING id`, params);
    const id = Number(rows[0]?.id || 0);
    if (!id) throw new Error('Insert did not return an id.');
    return id;
  }
  const result = (getSqlite().prepare(statement) as any).run(...params) as { lastInsertRowid?: number | bigint };
  const id = Number(result.lastInsertRowid || 0);
  if (!id) throw new Error('Insert did not return an id.');
  return id;
}

async function withSqliteTransaction<T>(fn: () => Promise<T>) {
  let release!: () => void;
  const previous = sqliteTransactionTail;
  sqliteTransactionTail = new Promise<void>(resolve => { release = resolve; });
  await previous;
  const database = getSqlite();
  database.exec('BEGIN');
  try {
    const result = await transactionContext.run('sqlite', fn);
    database.exec('COMMIT');
    return result;
  } catch (error) {
    try { database.exec('ROLLBACK'); } catch { /* preserve the original failure */ }
    throw error;
  } finally {
    release();
  }
}

/** Run a group of state changes atomically on either supported database. */
export async function dbTransaction<T>(fn: () => Promise<T>): Promise<T> {
  if (transactionContext.getStore()) return fn();
  for (let attempt = 0; ; attempt += 1) {
    try {
      if (!usingPostgres) return await withSqliteTransaction(fn);
      return await getPostgres().begin(async tx => transactionContext.run(tx as unknown as SqlExecutor, fn)) as T;
    } catch (error) {
      // Retry only an aborted transaction caused by serialization/deadlock;
      // callers still receive all other failures unchanged.
      if (attempt >= 2 || !isRetryableTransactionError(error)) throw error;
      await new Promise(resolve => setTimeout(resolve, 25 * (attempt + 1)));
    }
  }
}

function isRetryableTransactionError(error: unknown) {
  const code = String((error as { code?: unknown })?.code || '');
  return code === '40001' || code === '40P01' || code === 'SQLITE_BUSY' || code === 'SQLITE_LOCKED';
}

export async function dbHealth() {
  await dbGet('SELECT 1 AS ok');
  return true;
}
