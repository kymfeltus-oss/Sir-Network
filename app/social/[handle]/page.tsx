import { Suspense } from 'react';
import { notFound, redirect } from 'next/navigation';
import SocialWorkspace from '../SocialWorkspace';
import { RESERVED_SOCIAL_SEGMENTS, socialHandleParam } from '@/lib/social';

export const runtime = 'nodejs';

/** /social/<handle>: a member's profile. Reserved segments fall back to account discovery instead of 404ing. */
export default async function SocialProfilePage({ params }: { params: Promise<{ handle: string }> }) {
  const { handle: raw } = await params;
  const handle = socialHandleParam(raw);
  const reserved = (RESERVED_SOCIAL_SEGMENTS as readonly string[]).includes(handle.toLowerCase());
  if (reserved) redirect('/social?view=people');
  if (!handle) notFound();
  return <Suspense fallback={<main style={{ padding: 32 }}>Loading profile…</main>}><SocialWorkspace key={handle} profileHandle={handle} /></Suspense>;
}
