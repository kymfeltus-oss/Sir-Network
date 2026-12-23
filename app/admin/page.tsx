import type { Metadata } from 'next';
import AdminShell from './AdminShell';
import LiveHubManager from './LiveHubManager';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Live Hub Video Manager', robots: { index: false } };

export default function AdminPage() {
  return <AdminShell active="videos"><LiveHubManager /></AdminShell>;
}
