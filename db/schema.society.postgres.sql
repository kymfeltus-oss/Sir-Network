-- SIR Society extension for the existing SIR Network PostgreSQL/Neon database.
-- Idempotent. It assumes users and records already exist. creator_societies and society_tiers come from
-- db/schema.postgres.sql and are repeated here (same columns) so this file also works on a fresh database.

CREATE TABLE IF NOT EXISTS creator_societies(id BIGSERIAL PRIMARY KEY,owner BIGINT UNIQUE NOT NULL REFERENCES users(id) ON DELETE CASCADE,slug TEXT UNIQUE NOT NULL,name TEXT NOT NULL,description TEXT NOT NULL,payouts_enabled BOOLEAN NOT NULL DEFAULT FALSE,is_live BOOLEAN NOT NULL DEFAULT FALSE,created BIGINT NOT NULL);
CREATE TABLE IF NOT EXISTS society_tiers(id BIGSERIAL PRIMARY KEY,society_id BIGINT NOT NULL REFERENCES creator_societies(id) ON DELETE CASCADE,record_id BIGINT UNIQUE REFERENCES records(id) ON DELETE CASCADE,title TEXT NOT NULL,description TEXT NOT NULL,amount_cents INTEGER NOT NULL,tier_rank INTEGER NOT NULL DEFAULT 1,product_id TEXT UNIQUE NOT NULL,price_id TEXT UNIQUE NOT NULL,created BIGINT NOT NULL);

CREATE TABLE IF NOT EXISTS society_memberships(
  user_id BIGINT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  society_id BIGINT NOT NULL REFERENCES creator_societies(id) ON DELETE CASCADE,
  tier_id BIGINT REFERENCES society_tiers(id) ON DELETE SET NULL,
  tier TEXT NOT NULL DEFAULT 'visitor',tier_rank INTEGER NOT NULL DEFAULT 0,billing_interval TEXT,status TEXT NOT NULL DEFAULT 'inactive',
  stripe_customer_id TEXT UNIQUE,stripe_subscription_id TEXT UNIQUE,current_period_end BIGINT,rss_token TEXT UNIQUE NOT NULL,updated BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS society_collections(id BIGSERIAL PRIMARY KEY,society_id BIGINT NOT NULL REFERENCES creator_societies(id) ON DELETE CASCADE,slug TEXT NOT NULL,title TEXT NOT NULL,description TEXT NOT NULL DEFAULT '',min_tier_rank INTEGER NOT NULL DEFAULT 0,one_time_price_cents INTEGER,created BIGINT NOT NULL,UNIQUE(society_id,slug));
CREATE TABLE IF NOT EXISTS society_posts(id BIGSERIAL PRIMARY KEY,society_id BIGINT NOT NULL REFERENCES creator_societies(id) ON DELETE CASCADE,collection_id BIGINT REFERENCES society_collections(id) ON DELETE SET NULL,type TEXT NOT NULL,title TEXT NOT NULL,teaser TEXT NOT NULL DEFAULT '',min_tier_rank INTEGER NOT NULL DEFAULT 0,one_time_price_cents INTEGER,is_pinned BOOLEAN NOT NULL DEFAULT FALSE,scheduled_for BIGINT NOT NULL,status TEXT NOT NULL DEFAULT 'published',created BIGINT NOT NULL,updated BIGINT NOT NULL);
CREATE TABLE IF NOT EXISTS society_media(id TEXT PRIMARY KEY,owner BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,name TEXT NOT NULL,mime TEXT NOT NULL,bytes INTEGER NOT NULL,data BYTEA NOT NULL,created BIGINT NOT NULL);
CREATE TABLE IF NOT EXISTS society_post_payloads(post_id BIGINT PRIMARY KEY REFERENCES society_posts(id) ON DELETE CASCADE,body TEXT NOT NULL,media_id TEXT REFERENCES society_media(id) ON DELETE SET NULL);
CREATE TABLE IF NOT EXISTS society_unlocks(id BIGSERIAL PRIMARY KEY,user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,society_id BIGINT NOT NULL REFERENCES creator_societies(id) ON DELETE CASCADE,target_key TEXT NOT NULL,post_id BIGINT REFERENCES society_posts(id) ON DELETE CASCADE,collection_id BIGINT REFERENCES society_collections(id) ON DELETE CASCADE,stripe_payment_intent_id TEXT UNIQUE,created BIGINT NOT NULL,UNIQUE(user_id,target_key));
CREATE TABLE IF NOT EXISTS society_post_likes(post_id BIGINT NOT NULL REFERENCES society_posts(id) ON DELETE CASCADE,user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,created BIGINT NOT NULL,PRIMARY KEY(post_id,user_id));
CREATE TABLE IF NOT EXISTS society_post_saves(post_id BIGINT NOT NULL REFERENCES society_posts(id) ON DELETE CASCADE,user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,created BIGINT NOT NULL,PRIMARY KEY(post_id,user_id));
CREATE TABLE IF NOT EXISTS society_post_comments(id BIGSERIAL PRIMARY KEY,post_id BIGINT NOT NULL REFERENCES society_posts(id) ON DELETE CASCADE,user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,body TEXT NOT NULL,created BIGINT NOT NULL);
CREATE TABLE IF NOT EXISTS society_poll_options(id BIGSERIAL PRIMARY KEY,post_id BIGINT NOT NULL REFERENCES society_posts(id) ON DELETE CASCADE,label TEXT NOT NULL,sort_order INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS society_poll_votes(post_id BIGINT NOT NULL REFERENCES society_posts(id) ON DELETE CASCADE,option_id BIGINT NOT NULL REFERENCES society_poll_options(id) ON DELETE CASCADE,user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,created BIGINT NOT NULL,PRIMARY KEY(post_id,user_id));
CREATE TABLE IF NOT EXISTS society_threads(id BIGSERIAL PRIMARY KEY,society_id BIGINT NOT NULL REFERENCES creator_societies(id) ON DELETE CASCADE,channel_slug TEXT NOT NULL,user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,min_tier_rank INTEGER NOT NULL DEFAULT 1,title TEXT NOT NULL,body TEXT NOT NULL,pinned BOOLEAN NOT NULL DEFAULT FALSE,created BIGINT NOT NULL);
CREATE TABLE IF NOT EXISTS society_thread_replies(id BIGSERIAL PRIMARY KEY,thread_id BIGINT NOT NULL REFERENCES society_threads(id) ON DELETE CASCADE,user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,body TEXT NOT NULL,created BIGINT NOT NULL);
CREATE TABLE IF NOT EXISTS society_benefit_fulfillments(id BIGSERIAL PRIMARY KEY,society_id BIGINT NOT NULL REFERENCES creator_societies(id) ON DELETE CASCADE,user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,tier TEXT NOT NULL,benefit_label TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'pending',due_at BIGINT,updated BIGINT NOT NULL);
CREATE TABLE IF NOT EXISTS society_checkout_sessions(id BIGSERIAL PRIMARY KEY,user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,society_id BIGINT NOT NULL REFERENCES creator_societies(id) ON DELETE CASCADE,checkout_type TEXT NOT NULL,target_key TEXT NOT NULL,expected_amount_cents INTEGER NOT NULL DEFAULT 0,currency TEXT NOT NULL DEFAULT 'usd',stripe_session_id TEXT UNIQUE,status TEXT NOT NULL DEFAULT 'pending',created BIGINT NOT NULL,updated BIGINT NOT NULL);
CREATE TABLE IF NOT EXISTS society_webhook_events(id TEXT PRIMARY KEY,type TEXT NOT NULL,received BIGINT NOT NULL);
CREATE TABLE IF NOT EXISTS society_invoices(id TEXT PRIMARY KEY,user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,amount_paid_cents INTEGER NOT NULL,currency TEXT NOT NULL,description TEXT NOT NULL DEFAULT '',hosted_invoice_url TEXT,created BIGINT NOT NULL);
CREATE TABLE IF NOT EXISTS society_live_gate(id TEXT PRIMARY KEY,min_tier_rank INTEGER NOT NULL DEFAULT 0,updated_by BIGINT REFERENCES users(id) ON DELETE SET NULL,updated BIGINT NOT NULL);
CREATE INDEX IF NOT EXISTS society_posts_feed ON society_posts(society_id,status,is_pinned,scheduled_for,created);
CREATE INDEX IF NOT EXISTS society_threads_channel ON society_threads(society_id,channel_slug,pinned,created);
CREATE INDEX IF NOT EXISTS society_comments_post ON society_post_comments(post_id,created);
-- Added for Patreon-style membership: cancellations and downgrades that take effect on the billing date,
-- welcome notes, editable level benefits, free-member posts and scheduled-post alerts. lib/society.ts adds them too.
ALTER TABLE society_memberships ADD COLUMN IF NOT EXISTS cancel_at_period_end INTEGER NOT NULL DEFAULT 0;
ALTER TABLE society_memberships ADD COLUMN IF NOT EXISTS scheduled_tier TEXT;
ALTER TABLE society_memberships ADD COLUMN IF NOT EXISTS scheduled_at BIGINT;
ALTER TABLE society_memberships ADD COLUMN IF NOT EXISTS joined BIGINT;
ALTER TABLE society_memberships ADD COLUMN IF NOT EXISTS welcomed_rank INTEGER;
ALTER TABLE society_tiers ADD COLUMN IF NOT EXISTS benefits TEXT;
ALTER TABLE society_tiers ADD COLUMN IF NOT EXISTS welcome_note TEXT;
ALTER TABLE society_posts ADD COLUMN IF NOT EXISTS members_only INTEGER NOT NULL DEFAULT 0;
ALTER TABLE society_posts ADD COLUMN IF NOT EXISTS notified INTEGER NOT NULL DEFAULT 1;
-- The Society front page: banner and profile images (society_media ids) and social links (a JSON list of URLs).
ALTER TABLE creator_societies ADD COLUMN IF NOT EXISTS banner_media_id TEXT;
ALTER TABLE creator_societies ADD COLUMN IF NOT EXISTS avatar_media_id TEXT;
ALTER TABLE creator_societies ADD COLUMN IF NOT EXISTS links TEXT;
