import { Inter } from 'next/font/google';

/* Inter for the live room's chat and top header, self-hosted by next/font (served from this site, never from Google).
   Exposed as a CSS variable so the font stack can still prefer Proxima Nova where a device has it installed. */
export const liveFont = Inter({ subsets: ['latin'], display: 'swap', variable: '--font-live' });
