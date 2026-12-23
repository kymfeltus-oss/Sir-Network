import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import AdminShell from '../admin/AdminShell';
import OwnerAccessDenied from '../owner/OwnerAccessDenied';
import BusinessAnalyticsPanel from '@/components/owner/BusinessAnalyticsPanel';
import { requireOwner } from '@/lib/live/auth';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Analytics', robots: { index: false } };

/** The business analytics on a page of its own. It sits outside /owner so signing in returns here, not to the cockpit. */
export default async function AnalyticsPage() {
  const auth = await requireOwner(new Request('http://sir-network.internal/analytics', { headers: await headers() }));
  if (!auth.ok && auth.status === 403) return <OwnerAccessDenied handle={auth.user.handle} />;
  if (!auth.ok) redirect('/account?mode=login&returnTo=%2Fanalytics');
  return <AdminShell active="analytics"><BusinessAnalyticsPanel page /></AdminShell>;
}
