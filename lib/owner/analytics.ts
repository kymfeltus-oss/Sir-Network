import { now } from '@/lib/auth';
import { dbAll, dbBool, dbGet, type DbRow } from '@/lib/db';
import { audienceTrackingReady, audienceTrackingStart } from '@/lib/live/audience';
import { SHARED_BYPASS_EMAIL } from '@/lib/monetization/config';
import { SOCIETY_TIERS_REPORTED, analyticsRange, type AnalyticsRange, type BusinessAnalytics, type BusinessMoney } from '@/lib/owner/analytics-report';
import { ensureSocietySchema } from '@/lib/society';

/* Read-only aggregates for the Sponsor, Advertiser and Investor report. Every statement returns totals, never a member
   row. They run one after another on purpose: the pool holds three connections, and the cockpit shares it with the
   live room. Live tables store epoch milliseconds; accounts, posts, purchases and the Society store epoch seconds. */

const DAY = 86_400;
const number = (value: unknown) => Number(value ?? 0) || 0;

/** Real people: not an automated community account, a deleted account or the shared local test account. */
const MEMBER = 'u.is_automated=? AND LOWER(u.email)<>?';
const memberParams = () => [dbBool(false), SHARED_BYPASS_EMAIL];

/** `money` adds revenue, sales, gift coins and paying members. Without it they are not even read. */
export async function businessAnalytics(range: AnalyticsRange, money: boolean): Promise<BusinessAnalytics> {
  await ensureSocietySchema();
  if (!await audienceTrackingReady()) throw new Error('Audience tracking tables could not be prepared.');
  const to = now();
  const days = analyticsRange(range)?.days ?? null;
  const from = days == null ? null : to - days * DAY;
  const since = from ?? 0;

  const trackingSince = await audienceTrackingStart();
  const live = await liveTotals(since * 1000, trackingSince);
  const social = await socialTotals(since);
  const growth = await growthTotals(to, from, days);
  const audience = { range, from, to, live, social, growth, trackingSince };
  if (!money) return audience;
  const society = await societyTotals();
  const coins = await coinTotals(since);
  const paid = await paymentTotals(since);
  return {
    ...audience,
    money: { society: { ...society, collectedCents: paid.societyCents }, coins, payers: paid.payers },
  };
}

async function liveTotals(sinceMs: number, trackingStart: number | null): Promise<BusinessAnalytics['live']> {
  const sessions = await dbGet<DbRow>(
    `SELECT COUNT(*) AS broadcasts,COALESCE(SUM(CASE WHEN ended_at>started_at THEN ended_at-started_at ELSE 0 END),0) AS airtime,
            COUNT(CASE WHEN started_at<? THEN 1 END) AS uncounted
       FROM live_sessions WHERE status<>'failed' AND started_at>=?`, [(trackingStart ?? 0) * 1000, sinceMs]);
  const watched = await dbGet<DbRow>('SELECT AVG(watched_ms) AS average FROM live_audience_visits WHERE first_seen>=?', [sinceMs]);
  const peak = await dbGet<DbRow>('SELECT MAX(peak_viewers) AS viewers FROM live_audience_peaks WHERE peak_at>=?', [sinceMs]);
  // A gift is booked on live_broadcasts, which shares its start time with the live session it belongs to.
  const row = await dbGet<DbRow>(
    `WITH touches AS (
       SELECT m.session_id AS session_id,m.user_id AS user_id,m.created AS happened,'chat' AS kind
         FROM sir_live_chat_messages m WHERE m.hidden=? AND m.created>=?
       UNION ALL
       SELECT r.session_id,r.user_id,r.created_at,'reaction' FROM live_session_reactions r WHERE r.created_at>=?
       UNION ALL
       SELECT COALESCE(s.id,'legacy'),g.sender_user_id,g.created,'gift'
         FROM live_gift_events g JOIN live_broadcasts b ON b.id=g.broadcast_id LEFT JOIN live_sessions s ON s.started_at=b.started_at
        WHERE g.created>=?
     ), audience AS (
       SELECT t.session_id,t.user_id,t.happened,t.kind
         FROM touches t JOIN users u ON u.id=t.user_id LEFT JOIN live_sessions s ON s.id=t.session_id
        WHERE ${MEMBER} AND (s.host_user_id IS NULL OR s.host_user_id<>t.user_id)
     ), per_session AS (
       SELECT session_id,MAX(viewers) AS viewers FROM (
         SELECT session_id,COUNT(DISTINCT user_id) AS viewers FROM audience GROUP BY session_id
         UNION ALL
         SELECT session_id,COUNT(*) AS viewers FROM live_viewer_presence WHERE last_seen>=? GROUP BY session_id
         UNION ALL
         SELECT session_id,COUNT(*) AS viewers FROM live_audience_visits WHERE first_seen>=? GROUP BY session_id
       ) v GROUP BY session_id
     )
     SELECT (SELECT COALESCE(SUM(viewers),0) FROM per_session) AS visits,
            COUNT(DISTINCT user_id) AS members,
            COUNT(CASE WHEN kind='chat' THEN 1 END) AS chats,
            COUNT(CASE WHEN kind='reaction' THEN 1 END) AS reactions,
            COUNT(CASE WHEN kind='gift' THEN 1 END) AS gifts
       FROM audience`,
    [dbBool(false), sinceMs, sinceMs, sinceMs, ...memberParams(), sinceMs, sinceMs]);
  return {
    broadcasts: number(sessions?.broadcasts), airtimeMs: number(sessions?.airtime),
    visits: number(row?.visits), activeMembers: number(row?.members), visitsComplete: trackingStart != null && number(sessions?.uncounted) === 0,
    peakViewers: number(peak?.viewers), averageWatchMs: number(watched?.average),
    chats: number(row?.chats), reactions: number(row?.reactions), gifts: number(row?.gifts),
  };
}

const CATEGORY_LABEL: Record<string, string> = {
  text: 'Text posts', photo: 'Photos', video: 'Videos', audio: 'Audio', poll: 'Polls', story: 'Stories', reel: 'Reels',
};
function categoryLabel(key: string) {
  return CATEGORY_LABEL[key] ?? `${key.charAt(0).toUpperCase()}${key.slice(1)}`;
}

async function socialTotals(since: number): Promise<BusinessAnalytics['social']> {
  // Per category, all within the period: what was published, how often posts were seen, and what members did with them.
  // Impressions are kept per UTC day, so the first day counted is the one after the period's opening moment.
  const firstDay = Math.ceil(since / DAY);
  const rows = await dbAll<DbRow>(
    `SELECT category,SUM(posts) AS posts,SUM(impressions) AS impressions,SUM(interactions) AS interactions,SUM(story_views) AS story_views FROM (
       SELECT CASE WHEN r.kind='post' THEN COALESCE(d.format,'text') ELSE r.kind END AS category,1 AS posts,0 AS impressions,0 AS interactions,0 AS story_views
         FROM records r LEFT JOIN social_details d ON d.record_id=r.id
        WHERE r.kind='post' AND r.state='published' AND r.created>=?
       UNION ALL
       SELECT CASE WHEN r.kind='post' THEN COALESCE(d.format,'text') ELSE r.kind END,0,0,
              CASE WHEN e.kind='view' THEN 0 ELSE 1 END,CASE WHEN e.kind='view' THEN 1 ELSE 0 END
         FROM (
           SELECT record_id,owner AS user_id,'comment' AS kind FROM comments WHERE hidden=? AND created>=?
           UNION ALL SELECT record_id,user_id,kind FROM actions WHERE created>=?
           UNION ALL SELECT story_id,user_id,'view' FROM social_story_views v WHERE created>=? AND NOT EXISTS (SELECT 1 FROM social_details s WHERE s.record_id=v.story_id AND s.format='text')
         ) e
         JOIN records r ON r.id=e.record_id JOIN users u ON u.id=e.user_id LEFT JOIN social_details d ON d.record_id=r.id
        WHERE r.state='published' AND r.owner<>e.user_id AND ${MEMBER}
       UNION ALL
       SELECT CASE WHEN r.kind='post' THEN COALESCE(d.format,'text') ELSE r.kind END,0,c.views,0,0
         FROM content_views_daily c JOIN records r ON r.id=c.target_id LEFT JOIN social_details d ON d.record_id=r.id
        WHERE c.kind='post' AND c.day>=?
     ) x GROUP BY category`,
    [since, dbBool(false), since, since, since, ...memberParams(), firstDay]);
  const replayViews = await dbGet<DbRow>("SELECT COALESCE(SUM(views),0) AS total FROM content_views_daily WHERE kind='replay' AND day>=?", [firstDay]);
  const replays = await dbGet<DbRow>('SELECT COUNT(*) AS total FROM live_catalog_videos WHERE is_active=? AND archived=?', [dbBool(true), dbBool(false)]);
  const categories = rows
    .map(row => ({ category: categoryLabel(String(row.category)), posts: number(row.posts), impressions: number(row.impressions), interactions: number(row.interactions) }))
    .filter(row => row.posts || row.impressions || row.interactions)
    .sort((a, b) => b.interactions - a.interactions || b.impressions - a.impressions || b.posts - a.posts);
  return {
    posts: categories.reduce((sum, row) => sum + row.posts, 0),
    interactions: categories.reduce((sum, row) => sum + row.interactions, 0),
    storyViews: rows.reduce((sum, row) => sum + number(row.story_views), 0),
    impressions: categories.reduce((sum, row) => sum + row.impressions, 0),
    replayViews: number(replayViews?.total),
    replaysPublished: number(replays?.total),
    categories,
  };
}

async function growthTotals(to: number, from: number | null, days: number | null): Promise<BusinessAnalytics['growth']> {
  const since = from ?? 0;
  const signups = await dbGet<DbRow>(
    `SELECT COUNT(*) AS members,COUNT(CASE WHEN u.created>=? THEN 1 END) AS signups,COUNT(CASE WHEN u.created>=? AND u.created<? THEN 1 END) AS previous
       FROM users u WHERE ${MEMBER} AND u.role<>'deleted'`,
    [since, days == null ? 0 : since - days * DAY, since, ...memberParams()]);
  // identity_sessions keeps only the latest visit per device. That is enough to say who was seen since a given moment,
  // but not to rebuild DAU for a past day, so DAU and MAU are always as of now.
  const day = to - DAY;
  const month = to - 30 * DAY;
  const floor = Math.min(since, month);
  const active = await dbGet<DbRow>(
    `SELECT COUNT(CASE WHEN seen>=? THEN 1 END) AS today,COUNT(CASE WHEN seen>=? THEN 1 END) AS month,COUNT(CASE WHEN seen>=? THEN 1 END) AS period FROM (
       SELECT v.user_id,MAX(v.seen) AS seen FROM (
         SELECT i.legacy_user_id AS user_id,s.last_active_at/1000 AS seen FROM identity_sessions s JOIN identity_users i ON i.id=s.user_id WHERE s.last_active_at>=?
         UNION ALL SELECT id,created FROM users WHERE created>=?
         UNION ALL SELECT owner,created FROM records WHERE created>=?
         UNION ALL SELECT owner,created FROM comments WHERE created>=?
         UNION ALL SELECT user_id,created FROM actions WHERE created>=?
         UNION ALL SELECT user_id,created/1000 FROM sir_live_chat_messages WHERE created>=?
         UNION ALL SELECT user_id,created_at/1000 FROM live_session_reactions WHERE created_at>=?
         UNION ALL SELECT sender_user_id,created/1000 FROM live_gift_events WHERE created>=?
       ) v JOIN users u ON u.id=v.user_id WHERE ${MEMBER} GROUP BY v.user_id
     ) a`,
    [day, month, since, floor * 1000, floor, floor, floor, floor, floor * 1000, floor * 1000, floor * 1000, ...memberParams()]);
  return {
    members: number(signups?.members), signups: number(signups?.signups), previousSignups: days == null ? null : number(signups?.previous),
    activeMembers: number(active?.period), activeToday: number(active?.today), activeMonth: number(active?.month),
  };
}

async function societyTotals(): Promise<Omit<BusinessMoney['society'], 'collectedCents'>> {
  // What a member pays each month: the price of the checkout that started this level, else the level's list price.
  const rows = await dbAll<DbRow>(
    `SELECT tier,COUNT(*) AS members,SUM(monthly) AS mrr,SUM(cancelling) AS cancelling FROM (
       SELECT m.tier AS tier,CASE WHEN m.cancel_at_period_end<>0 THEN 1 ELSE 0 END AS cancelling,
              COALESCE((SELECT c.expected_amount_cents FROM society_checkout_sessions c
                         WHERE c.user_id=m.user_id AND c.society_id=m.society_id AND c.checkout_type='subscription' AND c.status='paid'
                           AND c.target_key='membership:'||m.tier||':'||COALESCE(m.billing_interval,'monthly')
                         ORDER BY c.id DESC LIMIT 1)/CASE WHEN m.billing_interval='annual' THEN 12.0 ELSE 1.0 END,t.amount_cents,0) AS monthly
         FROM society_memberships m JOIN users u ON u.id=m.user_id LEFT JOIN society_tiers t ON t.id=m.tier_id
        WHERE m.status IN ('active','past_due') AND m.tier_rank>=1 AND m.stripe_subscription_id IS NOT NULL AND ${MEMBER}
     ) p GROUP BY tier`, memberParams());
  return {
    tiers: SOCIETY_TIERS_REPORTED.map(({ key }) => {
      const row = rows.find(item => item.tier === key);
      return { tier: key, members: number(row?.members), mrrCents: Math.round(number(row?.mrr)) };
    }),
    cancelling: rows.reduce((sum, row) => sum + number(row.cancelling), 0),
  };
}

/** A purchase's price less the share of its coins taken back by refunds and chargebacks. */
const NET_CENTS = 'p.price_cents*1.0*(p.coins-p.reversed_coins)/p.coins';

async function coinTotals(since: number): Promise<BusinessMoney['coins']> {
  const gifts = await dbGet<DbRow>(
    `SELECT COALESCE(SUM(g.coins_total),0) AS coins,COALESCE(SUM(g.quantity),0) AS gifts,COUNT(DISTINCT g.sender_user_id) AS gifters
       FROM live_gift_events g JOIN users u ON u.id=g.sender_user_id WHERE g.created>=? AND ${MEMBER}`, [since * 1000, ...memberParams()]);
  const rows = await dbAll<DbRow>(
    `SELECT COALESCE(b.name,p.bundle_id) AS name,COUNT(*) AS purchases,SUM(p.coins-p.reversed_coins) AS coins,SUM(${NET_CENTS}) AS net
       FROM coin_purchases p JOIN users u ON u.id=p.user_id LEFT JOIN coin_bundles b ON b.id=p.bundle_id
      WHERE p.fulfilled_at>=? AND p.reversed_coins<p.coins AND LOWER(p.currency)='usd' AND ${MEMBER}
      GROUP BY COALESCE(b.name,p.bundle_id) ORDER BY net DESC`, [since, ...memberParams()]);
  const bundles = rows.map(row => ({ name: String(row.name), purchases: number(row.purchases), coins: number(row.coins), netCents: number(row.net) }));
  return {
    giftCoins: number(gifts?.coins), giftsSent: number(gifts?.gifts), gifters: number(gifts?.gifters),
    netCents: bundles.reduce((sum, row) => sum + row.netCents, 0), purchases: bundles.reduce((sum, row) => sum + row.purchases, 0), bundles,
  };
}

async function paymentTotals(since: number) {
  const row = await dbGet<DbRow>(
    `SELECT COUNT(DISTINCT x.user_id) AS payers,COALESCE(SUM(x.society_cents),0) AS society FROM (
       SELECT p.user_id AS user_id,0 AS society_cents FROM coin_purchases p
        WHERE p.fulfilled_at>=? AND p.reversed_coins<p.coins AND LOWER(p.currency)='usd'
       UNION ALL
       SELECT i.user_id,i.amount_paid_cents FROM society_invoices i WHERE i.created>=? AND i.amount_paid_cents>0 AND LOWER(i.currency)='usd'
     ) x JOIN users u ON u.id=x.user_id WHERE ${MEMBER}`, [since, since, ...memberParams()]);
  return { payers: number(row?.payers), societyCents: number(row?.society) };
}
