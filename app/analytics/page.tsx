import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import OwnerAccessDenied from '../owner/OwnerAccessDenied';
import BusinessAnalyticsPanel from '@/components/owner/BusinessAnalyticsPanel';
import OwnerProductionSideMenu from '@/components/owner/OwnerProductionSideMenu';
import { requireOwner } from '@/lib/live/auth';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Analytics', robots: { index: false } };

/** The business analytics on a page of its own. It sits outside /owner so signing in returns here, not to the cockpit. */
export default async function AnalyticsPage() {
  const auth = await requireOwner(new Request('http://sir-network.internal/analytics', { headers: await headers() }));
  if (!auth.ok && auth.status === 403) return <OwnerAccessDenied handle={auth.user.handle} />;
  if (!auth.ok) redirect('/account?mode=login&returnTo=%2Fanalytics');
  return (
    <main className="min-h-dvh bg-[#020203] px-2 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-2 text-white">
      <div className="mx-auto flex w-full max-w-[112rem] flex-col gap-2 xl:flex-row xl:items-start">
        <OwnerProductionSideMenu active="analytics" />
        <div className="min-w-0 flex-1"><BusinessAnalyticsPanel /></div>
      </div>
    </main>
  );
}
