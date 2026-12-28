import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import AdminShell from '@/app/admin/AdminShell';
import { currentUser } from '@/lib/auth';
import { isPlatformAdmin, platformStatus } from '@/lib/platform-admin';
import { recoveryCodesLeft } from '@/lib/platform-two-step';
import PlatformSecurity from './PlatformSecurity';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Platform security', robots: { index: false } };

/** Where a code leads back to. Only these. */
const BACK = ['/admin/overview', '/analytics', '/owner/cockpit', '/society'];

/** Two-step sign-in for the platform tools. To every other account this page does not exist. */
export default async function PlatformSecurityPage({ searchParams }: { searchParams: Promise<{ next?: string | string[] }> }) {
  const request = new Request('http://sir-network.internal/platform/security', { headers: new Headers(await headers()) });
  const user = await currentUser(request);
  if (!user) redirect('/account?mode=login&returnTo=%2Fplatform%2Fsecurity');
  if (!isPlatformAdmin(user)) notFound();
  const next = String((await searchParams).next || '');
  return <AdminShell active="platform"><PlatformSecurity status={await platformStatus(request, user)} codesLeft={await recoveryCodesLeft(user)} next={BACK.includes(next) ? next : '/admin/overview'} /></AdminShell>;
}
