-- SIR NETWORK production schema.
-- This preserves the current SQLite semantics without inserting seed users or content.
-- Run only after DATABASE_URL has been configured for the target environment.

CREATE TABLE IF NOT EXISTS users(id BIGSERIAL PRIMARY KEY,email TEXT UNIQUE NOT NULL,handle TEXT UNIQUE NOT NULL,name TEXT NOT NULL,password TEXT NOT NULL,created BIGINT NOT NULL,admin BOOLEAN NOT NULL DEFAULT FALSE,bio TEXT NOT NULL DEFAULT '',interests TEXT NOT NULL DEFAULT '',alerts BOOLEAN NOT NULL DEFAULT FALSE,website_url TEXT NOT NULL DEFAULT '',avatar_url TEXT NOT NULL DEFAULT '',interests_json JSONB NOT NULL DEFAULT '[]'::jsonb,onboarding_completed BOOLEAN NOT NULL DEFAULT FALSE,role TEXT NOT NULL DEFAULT 'member',is_private BOOLEAN NOT NULL DEFAULT FALSE);
CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY,user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,expires BIGINT NOT NULL);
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
ALTER TABLE social_circles ADD COLUMN IF NOT EXISTS visibility TEXT NOT NULL DEFAULT 'public';
ALTER TABLE social_circle_members ADD COLUMN IF NOT EXISTS role TEXT NOT NULL DEFAULT 'member';
ALTER TABLE direct_messages ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'text';
ALTER TABLE direct_messages ADD COLUMN IF NOT EXISTS media TEXT NOT NULL DEFAULT '';
ALTER TABLE direct_messages ADD COLUMN IF NOT EXISTS shared_record_id BIGINT;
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
CREATE TABLE IF NOT EXISTS sir_live_chat_messages(id BIGSERIAL PRIMARY KEY,user_id BIGINT REFERENCES users(id) ON DELETE SET NULL,body TEXT NOT NULL,created BIGINT NOT NULL,hidden BOOLEAN NOT NULL DEFAULT FALSE);
CREATE TABLE IF NOT EXISTS live_camera_signals(id TEXT PRIMARY KEY,channel TEXT NOT NULL,sender_id TEXT NOT NULL,target_id TEXT,payload JSONB NOT NULL,created BIGINT NOT NULL);
CREATE INDEX IF NOT EXISTS live_camera_signals_channel_created ON live_camera_signals(channel,created);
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
