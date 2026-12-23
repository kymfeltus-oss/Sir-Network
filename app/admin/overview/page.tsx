import type { Metadata } from 'next';
import AdminDashboard from '../AdminDashboard';
import AdminShell from '../AdminShell';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Admin overview', robots: { index: false } };

export default function AdminOverviewPage() {
  return <AdminShell active="overview"><AdminDashboard /></AdminShell>;
}
