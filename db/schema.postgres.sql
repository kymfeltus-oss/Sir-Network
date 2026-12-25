-- SIR NETWORK production schema.
-- This preserves the current SQLite semantics without inserting seed users or content.
-- Run only after DATABASE_URL has been configured for the target environment.

CREATE TABLE IF NOT EXISTS users(id BIGSERIAL PRIMARY KEY,email TEXT UNIQUE NOT NULL,handle TEXT UNIQUE NOT NULL,name TEXT NOT NULL,password TEXT NOT NULL,created BIGINT NOT NULL,admin BOOLEAN NOT NULL DEFAULT FALSE,bio TEXT NOT NULL DEFAULT '',interests TEXT NOT NULL DEFAULT '',alerts BOOLEAN NOT NULL DEFAULT FALSE,website_url TEXT NOT NULL DEFAULT '',avatar_url TEXT NOT NULL DEFAULT '',interests_json JSONB NOT NULL DEFAULT '[]'::jsonb,onboarding_completed BOOLEAN NOT NULL DEFAULT FALSE,role TEXT NOT NULL DEFAULT 'member',is_private BOOLEAN NOT NULL DEFAULT FALSE,birth_year INTEGER,email_verified_at BIGINT,phone_number TEXT,phone_verified_at BIGINT);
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

-- Existing live/billing/social tables retained for parity migration. Their routes remain
-- explicitly deferred until their PostgreSQL repositories are migrated and tested.
CREATE TABLE IF NOT EXISTS creator_societies(id BIGSERIAL PRIMARY KEY,owner BIGINT UNIQUE NOT NULL REFERENCES users(id) ON DELETE CASCADE,slug TEXT UNIQUE NOT NULL,name TEXT NOT NULL,description TEXT NOT NULL,payouts_enabled BOOLEAN NOT NULL DEFAULT FALSE,is_live BOOLEAN NOT NULL DEFAULT FALSE,created BIGINT NOT NULL);
CREATE TABLE IF NOT EXISTS society_tiers(id BIGSERIAL PRIMARY KEY,society_id BIGINT NOT NULL REFERENCES creator_societies(id) ON DELETE CASCADE,record_id BIGINT UNIQUE REFERENCES records(id) ON DELETE CASCADE,title TEXT NOT NULL,description TEXT NOT NULL,amount_cents INTEGER NOT NULL,tier_rank INTEGER NOT NULL DEFAULT 1,product_id TEXT UNIQUE NOT NULL,price_id TEXT UNIQUE NOT NULL,created BIGINT NOT NULL);
CREATE TABLE IF NOT EXISTS social_details(record_id BIGINT PRIMARY KEY REFERENCES records(id) ON DELETE CASCADE,format TEXT NOT NULL DEFAULT 'text',media TEXT NOT NULL DEFAULT '',source TEXT NOT NULL DEFAULT '',options JSONB NOT NULL DEFAULT '[]'::jsonb,circle_id BIGINT,expires BIGINT NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS social_media(id TEXT PRIMARY KEY,owner BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,name TEXT NOT NULL,mime TEXT NOT NULL,bytes INTEGER NOT NULL,data BYTEA NOT NULL,created BIGINT NOT NULL);
CREATE TABLE IF NOT EXISTS social_circles(id BIGSERIAL PRIMARY KEY,owner BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,name TEXT NOT NULL,description TEXT NOT NULL,visibility TEXT NOT NULL DEFAULT 'public',created BIGINT NOT NULL);
CREATE TABLE IF NOT EXISTS social_circle_members(circle_id BIGINT NOT NULL REFERENCES social_circles(id) ON DELETE CASCADE,user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,role TEXT NOT NULL DEFAULT 'member',created BIGINT NOT NULL,PRIMARY KEY(circle_id,user_id));
CREATE TABLE IF NOT EXISTS social_votes(record_id BIGINT NOT NULL REFERENCES records(id) ON DELETE CASCADE,user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,choice INTEGER NOT NULL,created BIGINT NOT NULL,PRIMARY KEY(record_id,user_id));
CREATE TABLE IF NOT EXISTS message_preferences(user_id BIGINT PRIMARY KEY REFERENCES users(id),mode TEXT NOT NULL DEFAULT 'off');
CREATE TABLE IF NOT EXISTS direct_messages(id BIGSERIAL PRIMARY KEY,sender BIGINT NOT NULL REFERENCES users(id),recipient BIGINT NOT NULL REFERENCES users(id),body TEXT NOT NULL,created BIGINT NOT NULL,read_at BIGINT,removed BOOLEAN NOT NULL DEFAULT FALSE,kind TEXT NOT NULL DEFAULT 'text',media TEXT NOT NULL DEFAULT '',shared_record_id BIGINT);
CREATE TABLE IF NOT EXISTS message_reports(id BIGSERIAL PRIMARY KEY,message_id BIGINT NOT NULL REFERENCES direct_messages(id),reporter BIGINT NOT NULL REFERENCES users(id),reason TEXT NOT NULL,created BIGINT NOT NULL,status TEXT NOT NULL DEFAULT 'open',UNIQUE(message_id,reporter));
CREATE TABLE IF NOT EXISTS social_follow_requests(id BIGSERIAL PRIMARY KEY,requester BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,target BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,created BIGINT NOT NULL,status TEXT NOT NULL DEFAULT 'pending',UNIQUE(requester,target));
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
ALTER TABLE users ADD COLUMN IF NOT EXISTS phone_number TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS phone_verified_at BIGINT;
CREATE UNIQUE INDEX IF NOT EXISTS users_phone_number_unique ON users(phone_number) WHERE phone_number IS NOT NULL;
-- Official and automated community accounts (seeded by scripts/migrate-postgres.mjs): is_automated marks them; badge_label is the label visitors see.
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
CREATE TABLE IF NOT EXISTS social_notices(id BIGSERIAL PRIMARY KEY,recipient BIGINT NOT NULL REFERENCES users(id),actor BIGINT NOT NULL REFERENCES users(id),kind TEXT NOT NULL,object_id BIGINT NOT NULL,created BIGINT NOT NULL,read_at BIGINT);
CREATE TABLE IF NOT EXISTS social_story_views(story_id BIGINT NOT NULL REFERENCES records(id) ON DELETE CASCADE,user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,created BIGINT NOT NULL,PRIMARY KEY(story_id,user_id));
CREATE TABLE IF NOT EXISTS social_highlights(id BIGSERIAL PRIMARY KEY,owner BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,title TEXT NOT NULL,created BIGINT NOT NULL);
CREATE TABLE IF NOT EXISTS social_highlight_items(highlight_id BIGINT NOT NULL REFERENCES social_highlights(id) ON DELETE CASCADE,story_id BIGINT NOT NULL REFERENCES records(id) ON DELETE CASCADE,position INTEGER NOT NULL,PRIMARY KEY(highlight_id,story_id));
CREATE TABLE IF NOT EXISTS social_schedule(record_id BIGINT PRIMARY KEY REFERENCES records(id) ON DELETE CASCADE,due BIGINT NOT NULL,status TEXT NOT NULL DEFAULT 'pending',created BIGINT NOT NULL);
CREATE TABLE IF NOT EXISTS society_live_events(id BIGSERIAL PRIMARY KEY,society_id BIGINT NOT NULL REFERENCES creator_societies(id) ON DELETE CASCADE,title TEXT NOT NULL DEFAULT 'Society Live',min_tier_rank INTEGER NOT NULL DEFAULT 1,is_live_now BOOLEAN NOT NULL DEFAULT FALSE,mux_live_stream_id TEXT NOT NULL UNIQUE,mux_playback_id TEXT NOT NULL DEFAULT '',created BIGINT NOT NULL,updated BIGINT NOT NULL);
CREATE TABLE IF NOT EXISTS broadcast_states(id BIGSERIAL PRIMARY KEY,tenant_id BIGINT NOT NULL REFERENCES creator_societies(id) ON DELETE CASCADE,creator_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,event_key TEXT NOT NULL,title TEXT NOT NULL DEFAULT 'Creator Live',required_tier_rank INTEGER NOT NULL DEFAULT 1,publish_status TEXT NOT NULL DEFAULT 'offline',playback_status TEXT NOT NULL DEFAULT 'off_air',active_source TEXT NOT NULL DEFAULT 'primary',primary_hls_url TEXT NOT NULL DEFAULT '',backup_hls_url TEXT NOT NULL DEFAULT '',viewer_count INTEGER NOT NULL DEFAULT 0,hls_segment_health TEXT NOT NULL DEFAULT 'unknown',mic_status TEXT NOT NULL DEFAULT 'unknown',program_audio_status TEXT NOT NULL DEFAULT 'unknown',latency_mode TEXT NOT NULL DEFAULT 'standard',relay_enabled BOOLEAN NOT NULL DEFAULT FALSE,target TEXT NOT NULL DEFAULT 'primary',graphics_json JSONB NOT NULL DEFAULT '{}'::jsonb,audio_json JSONB NOT NULL DEFAULT '{}'::jsonb,countdown_enabled BOOLEAN NOT NULL DEFAULT FALSE,countdown_until BIGINT,countdown_label TEXT NOT NULL DEFAULT '',revision INTEGER NOT NULL DEFAULT 0,updated BIGINT NOT NULL,created BIGINT NOT NULL,UNIQUE(tenant_id,creator_id,event_key));
CREATE TABLE IF NOT EXISTS broadcast_sessions(id BIGSERIAL PRIMARY KEY,broadcast_id BIGINT NOT NULL REFERENCES broadcast_states(id) ON DELETE CASCADE,creator_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,started BIGINT NOT NULL,ended BIGINT,analytics_closed BOOLEAN NOT NULL DEFAULT FALSE);
CREATE TABLE IF NOT EXISTS live_chat_settings(broadcast_id BIGINT PRIMARY KEY REFERENCES broadcast_states(id) ON DELETE CASCADE,enabled BOOLEAN NOT NULL DEFAULT TRUE,read_only BOOLEAN NOT NULL DEFAULT FALSE,slow_mode_seconds INTEGER NOT NULL DEFAULT 0,revision INTEGER NOT NULL DEFAULT 0,updated BIGINT NOT NULL);
CREATE TABLE IF NOT EXISTS live_chat_messages(id BIGSERIAL PRIMARY KEY,broadcast_id BIGINT NOT NULL REFERENCES broadcast_states(id) ON DELETE CASCADE,user_id BIGINT REFERENCES users(id) ON DELETE SET NULL,body TEXT NOT NULL,created BIGINT NOT NULL,hidden BOOLEAN NOT NULL DEFAULT FALSE,pinned BOOLEAN NOT NULL DEFAULT FALSE);
-- Integrated SIR Live/Production state. These additions are idempotent and are not run against production in this implementation phase.
CREATE TABLE IF NOT EXISTS live_stream_state(id TEXT PRIMARY KEY,is_live BOOLEAN NOT NULL DEFAULT FALSE,current_state TEXT NOT NULL DEFAULT 'offline',imminent_live_started_at TIMESTAMPTZ,playback_url TEXT,active_source TEXT NOT NULL DEFAULT 'offline',primary_playback_url TEXT,backup_playback_url TEXT,primary_rtmp_ingest_url TEXT,backup_rtmp_ingest_url TEXT,camera_preview_hls_url TEXT,publish_mode TEXT NOT NULL DEFAULT 'none',publish_status TEXT NOT NULL DEFAULT 'offline',playback_status TEXT NOT NULL DEFAULT 'unconfigured',publish_error_message TEXT,playback_error_message TEXT,publisher_session_id TEXT,publisher_channel TEXT,publisher_session_expires_at BIGINT,concert_title TEXT NOT NULL DEFAULT 'SIR. NETWORK Live',headliner_name TEXT NOT NULL DEFAULT 'SIR. NETWORK',ticket_capacity_limit INTEGER NOT NULL DEFAULT 500,gates_locked BOOLEAN NOT NULL DEFAULT FALSE,audio_master_presets JSONB NOT NULL DEFAULT '{}'::jsonb,updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),updated_by TEXT);
CREATE TABLE IF NOT EXISTS live_catalog_videos(id BIGSERIAL PRIMARY KEY,title TEXT NOT NULL,description TEXT NOT NULL DEFAULT '',category TEXT NOT NULL DEFAULT 'Culture',source_type TEXT NOT NULL DEFAULT 'mp4',playback_url TEXT NOT NULL DEFAULT '',mux_playback_id TEXT NOT NULL DEFAULT '',thumbnail_url TEXT NOT NULL DEFAULT '',duration_label TEXT NOT NULL DEFAULT '',is_featured BOOLEAN NOT NULL DEFAULT FALSE,is_active BOOLEAN NOT NULL DEFAULT FALSE,status TEXT NOT NULL DEFAULT 'hidden',featured BOOLEAN NOT NULL DEFAULT FALSE,archived BOOLEAN NOT NULL DEFAULT FALSE,sort_order INTEGER NOT NULL DEFAULT 0,created_by BIGINT REFERENCES users(id) ON DELETE SET NULL,created_at BIGINT NOT NULL,updated_at BIGINT NOT NULL);
ALTER TABLE live_catalog_videos ADD COLUMN IF NOT EXISTS source_type TEXT NOT NULL DEFAULT 'mp4';
ALTER TABLE live_catalog_videos ADD COLUMN IF NOT EXISTS duration_label TEXT NOT NULL DEFAULT '';
ALTER TABLE live_catalog_videos ADD COLUMN IF NOT EXISTS is_featured BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE live_catalog_videos ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT FALSE;
UPDATE live_catalog_videos SET source_type=CASE WHEN mux_playback_id<>'' THEN 'mux' WHEN playback_url LIKE '%.m3u8%' THEN 'hls' ELSE source_type END,is_featured=featured,is_active=(status='active' AND NOT archived);
CREATE INDEX IF NOT EXISTS live_catalog_videos_public_order ON live_catalog_videos(status,archived,featured,sort_order,id);
CREATE TABLE IF NOT EXISTS sir_live_chat_messages(id BIGSERIAL PRIMARY KEY,user_id BIGINT REFERENCES users(id) ON DELETE SET NULL,body TEXT NOT NULL,created BIGINT NOT NULL,hidden BOOLEAN NOT NULL DEFAULT FALSE);
ALTER TABLE sir_live_chat_messages ADD COLUMN IF NOT EXISTS session_id TEXT NOT NULL DEFAULT 'legacy';
ALTER TABLE sir_live_chat_messages ADD COLUMN IF NOT EXISTS pinned BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE sir_live_chat_messages ADD COLUMN IF NOT EXISTS moderated_by BIGINT;
ALTER TABLE sir_live_chat_messages ADD COLUMN IF NOT EXISTS moderated_at BIGINT;
CREATE INDEX IF NOT EXISTS sir_live_chat_messages_session ON sir_live_chat_messages(session_id,created);
CREATE TABLE IF NOT EXISTS live_camera_signals(id TEXT PRIMARY KEY,channel TEXT NOT NULL,sender_id TEXT NOT NULL,target_id TEXT,payload JSONB NOT NULL,created BIGINT NOT NULL);
CREATE INDEX IF NOT EXISTS live_camera_signals_channel_created ON live_camera_signals(channel,created);
CREATE TABLE IF NOT EXISTS live_sessions(id TEXT PRIMARY KEY,host_user_id BIGINT REFERENCES users(id) ON DELETE SET NULL,title TEXT NOT NULL DEFAULT 'SIR. NETWORK Live',status TEXT NOT NULL DEFAULT 'starting',media_architecture TEXT NOT NULL DEFAULT 'direct_p2p',started_at BIGINT NOT NULL,ended_at BIGINT,revision INTEGER NOT NULL DEFAULT 0,created_at BIGINT NOT NULL,updated_at BIGINT NOT NULL);
CREATE INDEX IF NOT EXISTS live_sessions_status ON live_sessions(status,updated_at);
CREATE TABLE IF NOT EXISTS live_session_participants(id TEXT PRIMARY KEY,session_id TEXT NOT NULL REFERENCES live_sessions(id) ON DELETE CASCADE,user_id BIGINT REFERENCES users(id) ON DELETE SET NULL,role TEXT NOT NULL,status TEXT NOT NULL,display_name TEXT NOT NULL DEFAULT '',client_id TEXT,media_channel TEXT,audio_muted BOOLEAN NOT NULL DEFAULT FALSE,video_muted BOOLEAN NOT NULL DEFAULT FALSE,requested_at BIGINT,admitted_at BIGINT,connected_at BIGINT,left_at BIGINT,removed_at BIGINT,updated_at BIGINT NOT NULL,UNIQUE(session_id,user_id,role));
CREATE INDEX IF NOT EXISTS live_session_participants_session ON live_session_participants(session_id,status,updated_at);
CREATE TABLE IF NOT EXISTS live_session_invites(id TEXT PRIMARY KEY,session_id TEXT NOT NULL REFERENCES live_sessions(id) ON DELETE CASCADE,created_by BIGINT REFERENCES users(id) ON DELETE SET NULL,token_hash TEXT NOT NULL UNIQUE,expires_at BIGINT NOT NULL,revoked_at BIGINT,accepted_by BIGINT REFERENCES users(id) ON DELETE SET NULL,accepted_at BIGINT,created_at BIGINT NOT NULL);
CREATE INDEX IF NOT EXISTS live_session_invites_session ON live_session_invites(session_id,expires_at);
CREATE TABLE IF NOT EXISTS live_session_events(id TEXT PRIMARY KEY,session_id TEXT NOT NULL REFERENCES live_sessions(id) ON DELETE CASCADE,type TEXT NOT NULL,actor_user_id BIGINT REFERENCES users(id) ON DELETE SET NULL,participant_id TEXT,payload JSONB NOT NULL DEFAULT '{}'::jsonb,created_at BIGINT NOT NULL);
CREATE INDEX IF NOT EXISTS live_session_events_cursor ON live_session_events(session_id,created_at,id);
CREATE TABLE IF NOT EXISTS live_session_chat_settings(session_id TEXT PRIMARY KEY REFERENCES live_sessions(id) ON DELETE CASCADE,enabled BOOLEAN NOT NULL DEFAULT TRUE,read_only BOOLEAN NOT NULL DEFAULT FALSE,slow_mode_seconds INTEGER NOT NULL DEFAULT 0,blocked_keywords JSONB NOT NULL DEFAULT '[]'::jsonb,revision INTEGER NOT NULL DEFAULT 0,updated_at BIGINT NOT NULL,updated_by BIGINT REFERENCES users(id) ON DELETE SET NULL);
CREATE TABLE IF NOT EXISTS live_session_reactions(id TEXT PRIMARY KEY,session_id TEXT NOT NULL REFERENCES live_sessions(id) ON DELETE CASCADE,user_id BIGINT REFERENCES users(id) ON DELETE SET NULL,reaction TEXT NOT NULL,client_request_id TEXT NOT NULL UNIQUE,created_at BIGINT NOT NULL);
CREATE INDEX IF NOT EXISTS live_session_reactions_cursor ON live_session_reactions(session_id,created_at);
CREATE TABLE IF NOT EXISTS live_viewer_presence(session_id TEXT NOT NULL,viewer_id TEXT NOT NULL,user_id BIGINT,last_seen BIGINT NOT NULL,PRIMARY KEY(session_id,viewer_id));
CREATE INDEX IF NOT EXISTS live_viewer_presence_seen ON live_viewer_presence(session_id,last_seen);
CREATE TABLE IF NOT EXISTS stream_destinations(id BIGSERIAL PRIMARY KEY,platform TEXT NOT NULL,server_url TEXT NOT NULL,key_sealed TEXT NOT NULL DEFAULT '',key_ending TEXT NOT NULL DEFAULT '',title TEXT NOT NULL DEFAULT '',active INTEGER NOT NULL DEFAULT 0,per_show INTEGER NOT NULL DEFAULT 0,created BIGINT NOT NULL,updated BIGINT NOT NULL,updated_by BIGINT);
CREATE TABLE IF NOT EXISTS live_relays(session_id TEXT PRIMARY KEY,room TEXT NOT NULL,egress_id TEXT,status TEXT NOT NULL,targets TEXT NOT NULL DEFAULT '[]',detail TEXT NOT NULL DEFAULT '',created BIGINT NOT NULL,updated BIGINT NOT NULL);
CREATE TABLE IF NOT EXISTS live_chat_blocks(user_id BIGINT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,blocked_by BIGINT,created BIGINT NOT NULL);
CREATE TABLE IF NOT EXISTS event_countdown_config(id TEXT PRIMARY KEY,headline TEXT NOT NULL,eyebrow TEXT NOT NULL,subtitle TEXT NOT NULL,start_time TIMESTAMPTZ NOT NULL,end_time TIMESTAMPTZ NOT NULL,schedule_timezone TEXT NOT NULL DEFAULT 'America/Chicago',status_label TEXT NOT NULL,cta_label_waiting TEXT NOT NULL,cta_label_live TEXT NOT NULL,helper_text TEXT NOT NULL,outro_headline TEXT NOT NULL DEFAULT 'THANK YOU FOR JOINING',outro_subtitle TEXT NOT NULL DEFAULT 'STAY CONNECTED FOR THE NEXT GATHERING.',outro_status_label TEXT NOT NULL DEFAULT 'EVENT COMPLETE',hero_background_url TEXT NOT NULL DEFAULT '',countdown_frame_url TEXT NOT NULL DEFAULT '',waiting_pill_url TEXT NOT NULL DEFAULT '',button_frame_url TEXT NOT NULL DEFAULT '',is_active BOOLEAN NOT NULL DEFAULT TRUE,updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),updated_by TEXT);
CREATE TABLE IF NOT EXISTS owner_graphics_presets(id TEXT PRIMARY KEY,type TEXT NOT NULL,content_primary TEXT NOT NULL,content_secondary TEXT,is_active_on_stream BOOLEAN NOT NULL DEFAULT FALSE,duration_seconds INTEGER NOT NULL DEFAULT 15,expires_at TIMESTAMPTZ,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),updated_by TEXT);
CREATE TABLE IF NOT EXISTS owner_graphics_global_theme(id TEXT PRIMARY KEY,corner_radius_px INTEGER NOT NULL DEFAULT 8,padding_px INTEGER NOT NULL DEFAULT 24,background_opacity_percent INTEGER NOT NULL DEFAULT 80,placement_anchor TEXT NOT NULL DEFAULT 'BOTTOM_LEFT',custom_logo_url TEXT,updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),updated_by TEXT);
-- Idempotent repair for rows written before lib/db.ts passed pre-encoded JSON through to JSON/JSONB columns.
-- Those rows hold a JSON string scalar (e.g. "{\"format\":\"text\"}") instead of an object/array. Only string rows whose
-- text parses to the expected shape are rewritten; valid rows, other strings and unparseable text are left untouched.
DO $$
DECLARE row_id BIGINT; raw TEXT; parsed JSONB; repaired_records INTEGER := 0; repaired_users INTEGER := 0;
BEGIN
  FOR row_id, raw IN SELECT id, extra #>> '{}' FROM records WHERE jsonb_typeof(extra) = 'string' LOOP
    BEGIN
      parsed := raw::jsonb;
      IF jsonb_typeof(parsed) = 'object' THEN
        UPDATE records SET extra = parsed WHERE id = row_id AND jsonb_typeof(extra) = 'string';
        repaired_records := repaired_records + 1;
      END IF;
    EXCEPTION WHEN invalid_text_representation THEN NULL;
    END;
  END LOOP;
  FOR row_id, raw IN SELECT id, interests_json #>> '{}' FROM users WHERE jsonb_typeof(interests_json) = 'string' LOOP
    BEGIN
      parsed := raw::jsonb;
      IF jsonb_typeof(parsed) = 'array' THEN
        UPDATE users SET interests_json = parsed WHERE id = row_id AND jsonb_typeof(interests_json) = 'string';
        repaired_users := repaired_users + 1;
      END IF;
    EXCEPTION WHEN invalid_text_representation THEN NULL;
    END;
  END LOOP;
  RAISE NOTICE 'sir json repair: records.extra % row(s), users.interests_json % row(s)', repaired_records, repaired_users;
END $$;

-- Live monetization (coin wallets, gift catalog, append-only coin ledger, Stripe purchases, broadcast sessions).
-- Mirrors postgresMonetizationSchema() in lib/db.ts. Idempotent; safe to apply repeatedly.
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
ALTER TABLE users ADD COLUMN IF NOT EXISTS birth_year INTEGER;
ALTER TABLE users ADD COLUMN IF NOT EXISTS email_verified_at BIGINT;
-- Coins already taken back from a purchase by refunds and chargebacks, so repeated or partial refunds never take twice.
ALTER TABLE coin_purchases ADD COLUMN IF NOT EXISTS reversed_coins INTEGER NOT NULL DEFAULT 0;
-- Stripe's own live/test mark for the purchase; NULL on purchases made before it was kept.
ALTER TABLE coin_purchases ADD COLUMN IF NOT EXISTS livemode BOOLEAN;
CREATE INDEX IF NOT EXISTS sir_live_chat_messages_user ON sir_live_chat_messages(user_id,created);
DO $sir_ledger$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'coin_ledger_append_only') THEN
    CREATE OR REPLACE FUNCTION sir_coin_ledger_append_only() RETURNS trigger LANGUAGE plpgsql AS $fn$ BEGIN RAISE EXCEPTION 'coin_ledger is append-only'; END $fn$;
    CREATE TRIGGER coin_ledger_append_only BEFORE UPDATE OR DELETE ON coin_ledger FOR EACH ROW EXECUTE FUNCTION sir_coin_ledger_append_only();
  END IF;
END $sir_ledger$;

-- Audience tracking for the Sponsor report (lib/live/audience.ts creates the same tables on first use).
CREATE TABLE IF NOT EXISTS live_audience_visits(session_id TEXT NOT NULL,viewer_id TEXT NOT NULL,first_seen BIGINT NOT NULL,last_seen BIGINT NOT NULL,watched_ms BIGINT NOT NULL DEFAULT 0,PRIMARY KEY(session_id,viewer_id));
CREATE INDEX IF NOT EXISTS live_audience_visits_first_seen ON live_audience_visits(first_seen);
CREATE TABLE IF NOT EXISTS live_audience_peaks(session_id TEXT PRIMARY KEY,peak_viewers INTEGER NOT NULL,peak_at BIGINT NOT NULL);
CREATE TABLE IF NOT EXISTS content_views_daily(kind TEXT NOT NULL,day INTEGER NOT NULL,target_id BIGINT NOT NULL,views BIGINT NOT NULL DEFAULT 0,PRIMARY KEY(kind,day,target_id));
