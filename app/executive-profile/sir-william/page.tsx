import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { currentUser } from '@/lib/auth';
import { managedAccount, managedProfile, managesSirWilliam } from '@/lib/executive/manager';
import ExecutiveEditor from '../ExecutiveEditor';

export const runtime = 'nodejs';
export const metadata: Metadata = { title: 'Sir William’s executive profile', robots: { index: false } };

/** Sir William's executive profile and welcome post, for Kym, who manages them. The server checks the signed-in account
    here and again on every read and save. */
export default async function ManagedProfilePage() {
  const user = await currentUser(new Request('http://localhost/executive-profile/sir-william', { headers: new Headers(await headers()) }));
  if (!user) redirect(`/account?mode=login&returnTo=${encodeURIComponent('/executive-profile/sir-william')}`);
  if (!await managesSirWilliam(user)) notFound();
  const account = await managedAccount(user).catch(() => null);
  if (!account) notFound();
  const { identity } = await managedProfile(user);
  return <ExecutiveEditor handle={String(account.handle)} designation={identity.designation} platinum={false} collectionTitle={identity.collection} managed />;
}
