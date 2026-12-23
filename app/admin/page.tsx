import type { Metadata } from 'next';
import AdminShell from './AdminShell';
import LiveHubManager from './LiveHubManager';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Live Hub Video Manager', robots: { index: false } };

/** /admin?add=video opens with the form for a new video. */
export default async function AdminPage({ searchParams }: { searchParams: Promise<{ add?: string | string[] }> }) {
  const { add } = await searchParams;
  return <AdminShell active="videos"><LiveHubManager adding={add === 'video'} /></AdminShell>;
}
