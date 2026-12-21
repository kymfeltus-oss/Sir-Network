import type { Metadata } from 'next';
import SocietyExperience from '@/components/society/SocietyExperience';

export const dynamic = 'force-dynamic';

const TITLE = 'SIR. Society — by Sir William G. McCray III';
const DESCRIPTION = 'The official membership community of Sir William G. McCray III: exclusive content, members-only access and real conversations on SIR. NETWORK.';
const BANNER = { url: '/assets/society/sir-society-banner.webp', width: 2000, height: 667, alt: 'SIR Society by Sir William G. McCray III — the official membership community' };

// A unique title, description, canonical address and social preview for the public Society page (UES-UI-001 §09 Metadata).
export const metadata: Metadata = {
  metadataBase: new URL(process.env.SIR_ORIGIN || 'https://www.sirwilliamnetwork.live'),
  title: TITLE,
  description: DESCRIPTION,
  alternates: { canonical: '/society' },
  openGraph: { title: TITLE, description: DESCRIPTION, url: '/society', siteName: 'SIR. NETWORK', type: 'website', images: [BANNER] },
  twitter: { card: 'summary_large_image', title: TITLE, description: DESCRIPTION, images: [BANNER.url] }
};

export default function SocietyPage() { return <SocietyExperience />; }
