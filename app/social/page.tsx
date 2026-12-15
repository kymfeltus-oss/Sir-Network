import { Suspense } from 'react';
import SocialWorkspace from './SocialWorkspace';

export const runtime = 'nodejs';

export default function SocialPage() {
  return <Suspense fallback={<main style={{ padding: 32 }}>Loading Social…</main>}><SocialWorkspace /></Suspense>;
}
