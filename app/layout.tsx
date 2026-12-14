import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'SIR. NETWORK — Culture in Motion',
  description: 'SIR. NETWORK / Culture in Motion'
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
