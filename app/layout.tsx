import type { Metadata, Viewport } from 'next';
import { editorialFont } from './editorialFont';
import './sir-design.css';

export const metadata: Metadata = {
  title: 'SIR. NETWORK — Culture in Motion',
  description: 'SIR. NETWORK / Culture in Motion',
  icons: { icon: { url: '/favicon.svg', type: 'image/svg+xml' } }
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: '#151515'
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className={editorialFont.variable}>
      <body>{children}</body>
    </html>
  );
}
