import { Suspense } from 'react';
import SocialWorkspace from '../SocialWorkspace';

export const runtime = 'nodejs';

/** /social/dm: direct messages. ?to=<handle> opens a conversation, ?share=<post id> attaches a post. */
export default function SocialMessagesPage() {
  return <Suspense fallback={<main style={{ padding: 32 }}>Loading messages…</main>}><SocialWorkspace inbox /></Suspense>;
}
