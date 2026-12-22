import { Suspense } from 'react';
import { notFound } from 'next/navigation';
import SocialWorkspace from '../../SocialWorkspace';

export const runtime = 'nodejs';

/**
 * /social/post/<records.id>: one post with its comments. The id is a numeric records.id (the home page links here).
 * Access rules (private accounts, circles, members-only) run per viewer in GET /api/social/posts/[rid].
 */
export default async function SocialPostPage({ params }: { params: Promise<{ rid: string }> }) {
  const { rid } = await params;
  const postId = Number(rid);
  if (!/^\d+$/.test(rid) || !Number.isSafeInteger(postId) || postId <= 0) notFound();
  return <Suspense fallback={<main style={{ padding: 32 }}>Loading post…</main>}><SocialWorkspace key={postId} postId={postId} /></Suspense>;
}
