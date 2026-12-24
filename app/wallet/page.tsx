import { headers } from 'next/headers';
import { isNativeAppShell } from '@/lib/native-shell';
import WalletClient from './WalletClient';

export const dynamic = 'force-dynamic';

export default async function WalletPage() {
  return <WalletClient nativeApp={isNativeAppShell({ headers: await headers() })} />;
}

