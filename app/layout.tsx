import type { Metadata, Viewport } from 'next';
import './sir-design.css';

export const metadata: Metadata = {
  title: 'SIR. NETWORK — Culture in Motion',
  description: 'SIR. NETWORK / Culture in Motion',
  manifest: '/manifest.json',
  icons: { icon: { url: '/favicon.svg', type: 'image/svg+xml' }, apple: { url: '/apple-touch-icon.png', sizes: '180x180' } }
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: '#151515'
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
