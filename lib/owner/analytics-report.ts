/* The Sponsor, Advertiser and Investor report: its data shape, and the one place that turns the numbers into labelled
   figures. The Production Cockpit and the letterhead PDF both render buildAnalyticsReport(), so they cannot disagree.
   Client-safe: no database access here (that is lib/owner/analytics.ts). */

export const ANALYTICS_RANGES = [
  { key: '7d', label: '7 days', days: 7 },
  { key: '30d', label: '30 days', days: 30 },
  { key: '90d', label: '90 days', days: 90 },
  { key: 'all', label: 'All time', days: null },
] as const;
export type AnalyticsRange = (typeof ANALYTICS_RANGES)[number]['key'];

export function analyticsRange(value: unknown) {
  return ANALYTICS_RANGES.find(range => range.key === value) ?? null;
}

export const SOCIETY_TIERS_REPORTED = [
  { key: 'socialite', label: 'Socialite' },
  { key: 'premier', label: 'Premier' },
  { key: 'founder', label: 'Founding' },
] as const;

/** Revenue, sales and paying members. Sent only to the Platform Administrator. */
export type BusinessMoney = {
  society: { tiers: { tier: string; members: number; mrrCents: number }[]; cancelling: number; collectedCents: number };
  coins: { giftCoins: number; giftsSent: number; gifters: number; netCents: number; purchases: number; bundles: { name: string; purchases: number; coins: number; netCents: number }[] };
  payers: number;
};

/** Totals only. Nothing here names or identifies a member. */
export type BusinessAnalytics = {
  range: AnalyticsRange;
  /** Epoch seconds; `from` is null for all time. */
  from: number | null;
  to: number;
  live: {
    broadcasts: number;
    airtimeMs: number;
    visits: number;
    activeMembers: number;
    /** Every broadcast in the period was counted from its start, so `visits` is complete rather than a minimum. */
    visitsComplete: boolean;
    peakViewers: number;
    averageWatchMs: number;
    chats: number;
    reactions: number;
    gifts: number;
  };
  social: {
    posts: number;
    interactions: number;
    storyViews: number;
    impressions: number;
    replayViews: number;
    replaysPublished: number;
    categories: { category: string; posts: number; impressions: number; interactions: number }[];
  };
  /** When visits, peaks, impressions and replay views began to be counted (epoch seconds). */
  trackingSince: number | null;
  growth: { members: number; signups: number; previousSignups: number | null; activeMembers: number; activeToday: number; activeMonth: number };
  money?: BusinessMoney;
};

export type ReportMetric = { label: string; value: string; note: string; kind: 'measured' | 'minimum' | 'untracked' };
export type ReportTable = { title: string; columns: string[]; rows: string[][]; empty: string };
export type ReportSection = { id: string; title: string; summary: string; metrics: ReportMetric[]; tables: ReportTable[]; notes: string[] };

const count = (value: number) => Math.round(value).toLocaleString('en-US');
const money = (cents: number) => (cents / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD' });
const percent = (ratio: number) => `${(ratio * 100).toLocaleString('en-US', { maximumFractionDigits: 1 })}%`;
const plural = (value: number, one: string, many = `${one}s`) => `${count(value)} ${Math.round(value) === 1 ? one : many}`;

function duration(ms: number) {
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  return minutes < 60 ? `${minutes}m ${seconds % 60}s` : `${count(Math.floor(minutes / 60))}h ${minutes % 60}m`;
}

const calendarDay = (seconds: number) => new Date(seconds * 1000).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });

export function reportWindow(data: Pick<BusinessAnalytics, 'range' | 'from' | 'to'>) {
  const label = analyticsRange(data.range)?.label ?? '';
  return data.from == null ? `All time, through ${calendarDay(data.to)}` : `Last ${label}: ${calendarDay(data.from)} to ${calendarDay(data.to)}`;
}

export function buildAnalyticsReport(data: BusinessAnalytics): ReportSection[] {
  const { live, social, growth } = data;
  const actions = live.chats + live.reactions + live.gifts;
  const previous = growth.previousSignups;
  const change = previous ? (growth.signups - previous) / previous : null;

  /** A counted figure. When counting began inside the period it says from when, and a zero is "No data yet", not a result. */
  const tracked = (label: string, total: number, value: string, note: string): ReportMetric => {
    const start = data.trackingSince;
    if (start != null && start <= (data.from ?? 0)) return { label, value, note, kind: 'measured' };
    const since = start == null ? 'Counting has not started.' : `Counted since ${calendarDay(start)}.`;
    return total ? { label, value, note: `${note} ${since}`, kind: 'measured' } : { label, value: 'No data yet', note: since, kind: 'untracked' };
  };

  const growthMetrics: ReportMetric[] = [
    { label: 'DAU / MAU', value: growth.activeMonth ? percent(growth.activeToday / growth.activeMonth) : '0%', note: `As of today. ${count(growth.activeToday)} active in 24 hours, ${count(growth.activeMonth)} in 30 days.`, kind: 'measured' },
    { label: 'Active members', value: count(growth.activeMembers), note: 'Signed-in members seen in this period.', kind: 'measured' },
    { label: 'New signups', value: count(growth.signups), note: `${count(growth.members)} members in total.`, kind: 'measured' },
    {
      label: 'Signup growth rate',
      value: change == null ? 'n/a' : `${change > 0 ? '+' : ''}${percent(change)}`,
      note: previous == null ? 'All time has no earlier period to compare with.' : `${count(growth.signups)} against ${count(previous)} in the period before.`,
      kind: 'measured',
    },
  ];

  return [
    {
      id: 'sponsor',
      title: 'Sponsor and Advertiser Reach',
      summary: `${plural(live.broadcasts, 'live broadcast')}, ${duration(live.airtimeMs)} on air`,
      metrics: [
        { label: 'Total live viewers', value: live.visits && !live.visitsComplete ? `${count(live.visits)}+` : count(live.visits), note: live.visitsComplete ? 'Visits to the live page while on air.' : 'Minimum. Some broadcasts here ran before every visit was counted.', kind: live.visitsComplete ? 'measured' : 'minimum' },
        { label: 'Unique live viewers', value: live.activeMembers ? `${count(live.activeMembers)}+` : '0', note: 'Minimum. Signed-in members who chatted, reacted or gifted.', kind: 'minimum' },
        { label: 'Live engagement rate', value: live.activeMembers ? (actions / live.activeMembers).toFixed(1) : '0', note: `Actions per participating viewer. ${plural(actions, 'action')} in total.`, kind: 'measured' },
        tracked('Peak concurrent viewers', live.peakViewers, count(live.peakViewers), 'Most viewers watching at the same moment.'),
        tracked('Average watch duration', live.averageWatchMs, duration(live.averageWatchMs), 'Per visit to the live page.'),
        tracked('Social post impressions', social.impressions, count(social.impressions), `Posts seen on screen for a second or more. Also ${plural(social.storyViews, 'Story view')}.`),
        tracked('Replay views', social.replayViews, count(social.replayViews), `Replays on screen for 10 seconds or more. ${plural(social.replaysPublished, 'replay')} available.`),
      ],
      tables: [
        {
          title: 'Live engagement',
          columns: ['Action', 'Total', 'Per participant'],
          rows: ([['Chat messages', live.chats], ['Reactions', live.reactions], ['Gifts', live.gifts]] as [string, number][])
            .map(([name, total]) => [name, count(total), live.activeMembers ? (total / live.activeMembers).toFixed(1) : '0']),
          empty: '',
        },
        {
          title: 'Top performing content categories',
          columns: ['Category', 'Published', 'Impressions', 'Interactions'],
          rows: social.categories.slice(0, 6).map(row => [row.category, count(row.posts), count(row.impressions), count(row.interactions)]),
          empty: 'No posts or interactions in this period.',
        },
      ],
      notes: [
        'Interactions are likes, saves, reposts, RSVPs and comments. Categories are ranked by interactions, then impressions.',
        'Automated accounts, hosts in their own broadcast, and authors on their own posts are left out of engagement.',
      ],
    },
    data.money
      ? investorSection(growth, growthMetrics, data.money)
      : { id: 'growth', title: 'Audience Growth', summary: `${plural(growth.members, 'member')}`, metrics: growthMetrics, tables: [], notes: [] },
  ];
}

function investorSection(growth: BusinessAnalytics['growth'], growthMetrics: ReportMetric[], { society, coins, payers }: BusinessMoney): ReportSection {
  const mrr = society.tiers.reduce((sum, tier) => sum + tier.mrrCents, 0);
  const paying = society.tiers.reduce((sum, tier) => sum + tier.members, 0);
  const revenue = coins.netCents + society.collectedCents;
  return {
    id: 'investor',
    title: 'Investor Growth and Unit Economics',
    summary: `${plural(growth.members, 'member')}, ${money(mrr)} monthly recurring revenue`,
    metrics: [
      ...growthMetrics,
      { label: 'SIR Society MRR', value: money(mrr), note: `As of today. ${plural(paying, 'paying member')}, ${count(society.cancelling)} set to cancel.`, kind: 'measured' },
      { label: 'ARPPU', value: money(payers ? revenue / payers : 0), note: `${money(revenue)} from ${plural(payers, 'paying user')} in this period.`, kind: 'measured' },
      { label: 'Live gift volume', value: `${count(coins.giftCoins)} coins`, note: `${plural(coins.giftsSent, 'gift')} from ${plural(coins.gifters, 'member')}.`, kind: 'measured' },
      { label: 'Coin bundle sales', value: money(coins.netCents), note: `${plural(coins.purchases, 'purchase')}, after refunds and chargebacks.`, kind: 'measured' },
      { label: 'Society payments', value: money(society.collectedCents), note: 'Collected in this period, before any refunds.', kind: 'measured' },
    ],
    tables: [
      {
        title: 'SIR Society MRR by tier (as of today)',
        columns: ['Tier', 'Paying members', 'MRR', 'Share of MRR'],
        rows: [
          ...society.tiers.map(row => [SOCIETY_TIERS_REPORTED.find(tier => tier.key === row.tier)?.label ?? row.tier, count(row.members), money(row.mrrCents), mrr ? percent(row.mrrCents / mrr) : '0%']),
          ['Total', count(paying), money(mrr), mrr ? '100%' : '0%'],
        ],
        empty: '',
      },
      {
        title: 'Coin bundle sales',
        columns: ['Bundle', 'Purchases', 'Coins', 'Net sales'],
        rows: coins.bundles.map(row => [row.name, count(row.purchases), count(row.coins), money(row.netCents)]),
        empty: 'No coin bundles sold in this period.',
      },
    ],
    notes: [
      'MRR counts Stripe subscriptions that are active or being retried, at the checkout price or else the tier list price. Trials are left out, and annual plans count as one twelfth.',
      'ARPPU is coin bundle sales plus Society payments, divided by the people who paid. Gifts are paid for with coins already sold, so they are not added again.',
    ],
  };
}
