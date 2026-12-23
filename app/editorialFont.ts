import { DM_Serif_Display } from 'next/font/google';

/* The editorial italic serif for display headings (--serif in sir-design.css), self-hosted by next/font. It has one
   weight, so headings that use it set font-synthesis: none to stop browsers faking a bolder one. */
export const editorialFont = DM_Serif_Display({ subsets: ['latin'], weight: '400', style: 'italic', display: 'swap', variable: '--font-editorial' });
