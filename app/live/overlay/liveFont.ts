import { Inter, Playfair_Display } from 'next/font/google';

/* Inter for the live room's chat and top header, self-hosted by next/font (served from this site, never from Google).
   Exposed as a CSS variable so the font stack can still prefer Proxima Nova where a device has it installed. */
export const liveFont = Inter({ subsets: ['latin'], display: 'swap', variable: '--font-live' });

/* The serif for the gift goal, like counter and gifter names, in the viewer room and the cockpit. */
export const goalFont = Playfair_Display({ subsets: ['latin'], display: 'swap', style: ['italic'], weight: ['500', '600'], variable: '--font-goal' });
