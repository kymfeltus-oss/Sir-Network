import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { currentUser } from '@/lib/auth';
import { executiveIdentity } from '@/lib/executive/identity';
import { managesSirWilliam } from '@/lib/executive/manager';
import ExecutiveEditor from './ExecutiveEditor';

export const runtime = 'nodejs';
export const metadata: Metadata = { title: 'Executive profile', robots: { index: false } };

/** The one editor both executives use, each for their own profile. It is outside the cockpit, so it needs no staff access:
    the server checks the signed-in account's identity here and again on every read and save. */
export default async function ExecutiveProfilePage() {
  const user = await currentUser(new Request('http://localhost/executive-profile', { headers: new Headers(await headers()) }));
  if (!user) redirect(`/account?mode=login&returnTo=${encodeURIComponent('/executive-profile')}`);
  const identity = await executiveIdentity(Number(user.id));
  if (!identity) notFound();
  return <ExecutiveEditor handle={String(user.handle)} designation={identity.designation} platinum={identity.verification === 'platinum'} collectionTitle={identity.collection} manages={await managesSirWilliam(user)} />;
}
