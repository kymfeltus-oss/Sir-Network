import Link from 'next/link';

export type PlatformStatus = 'none' | 'setup' | 'verify' | 'verified';

/** Shown to the Platform Administrator where something waits for a two-step code. Anyone else sees nothing. */
export default function PlatformLock({ status, what, next, className }: { status?: PlatformStatus; what: string; next: string; className?: string }) {
  if (status !== 'setup' && status !== 'verify') return null;
  return <p className={className}>{what} {status === 'setup' ? 'needs two-step sign-in.' : 'needs a two-step code.'} <Link href={`/platform/security?next=${encodeURIComponent(next)}`}>{status === 'setup' ? 'Set it up' : 'Enter a code'}</Link></p>;
}
