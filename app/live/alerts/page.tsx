import UnsubscribeClient from './UnsubscribeClient';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Live alerts — SIR. NETWORK', robots: { index: false }, referrer: 'no-referrer' as const };

/* Where "Unsubscribe" in a live alert email leads. */
export default async function LiveAlertsPage({ searchParams }: { searchParams: Promise<{ token?: string | string[] }> }) {
  const { token } = await searchParams;
  return <UnsubscribeClient token={typeof token === 'string' ? token : ''} />;
}
