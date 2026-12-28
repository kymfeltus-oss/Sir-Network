import type { ReactNode } from 'react';

// SIR Social's own icon set: one 24px grid, one 1.8 stroke, round caps. Colour and fill come from the surrounding CSS.
const paths = {
  home: <path d="M3.5 10.4 12 3.5l8.5 6.9v9.1a1 1 0 0 1-1 1h-5v-6.2h-5v6.2h-5a1 1 0 0 1-1-1z" />,
  search: <><circle cx="10.8" cy="10.8" r="7" /><path d="m16 16 4.7 4.7" /></>,
  create: <><rect x="3.3" y="3.3" width="17.4" height="17.4" rx="5" /><path d="M12 7.9v8.2M7.9 12h8.2" /></>,
  reels: <><rect x="3.3" y="3.3" width="17.4" height="17.4" rx="5" /><path d="M3.5 8.4h17M8.3 3.5l2.8 4.9M13.9 3.4l2.8 5M10.2 11.8v5l4.3-2.5z" /></>,
  profile: <><circle cx="12" cy="12" r="8.9" /><circle cx="12" cy="9.7" r="3.1" /><path d="M6.2 18.6c1-2.6 3.2-3.9 5.8-3.9s4.8 1.3 5.8 3.9" /></>,
  heart: <path d="M12 20.4S3.3 15.3 3.3 9.1A4.7 4.7 0 0 1 12 6.6a4.7 4.7 0 0 1 8.7 2.5c0 6.2-8.7 11.3-8.7 11.3z" />,
  comment: <path d="M20.6 20.6 19.3 16a8.7 8.7 0 1 0-3.3 3.3z" />,
  share: <path d="M21 3.6 10.2 10.7M21 3.6l-6.6 16.9-4.2-9.8L3 5.6z" />,
  bookmark: <path d="M5.4 3.5h13.2v17L12 14.6l-6.6 5.9z" />,
  more: <><circle cx="5.4" cy="12" r=".9" /><circle cx="12" cy="12" r=".9" /><circle cx="18.6" cy="12" r=".9" /></>,
  crown: <path d="m3.4 8.2 4.4 3.5L12 5l4.2 6.7 4.4-3.5-1.7 10.3H5.1z" />,
  soundOn: <><path d="M4 9.4v5.2h3.6l4.7 4V5.4l-4.7 4z" /><path d="M15.7 9a4.3 4.3 0 0 1 0 6M18.3 6.4a8 8 0 0 1 0 11.2" /></>,
  soundOff: <><path d="M4 9.4v5.2h3.6l4.7 4V5.4l-4.7 4z" /><path d="m16 9.7 4.6 4.6M20.6 9.7 16 14.3" /></>,
  play: <path d="M7.5 4.6v14.8L19.4 12z" />,
  grid: <><rect x="3.5" y="3.5" width="17" height="17" rx="1.5" /><path d="M9.2 3.5v17M14.8 3.5v17M3.5 9.2h17M3.5 14.8h17" /></>,
  layers: <><rect x="3.5" y="7.5" width="13" height="13" rx="2.5" /><path d="M7.7 4.5a2 2 0 0 1 1.6-1h8.7a2.5 2.5 0 0 1 2.5 2.5v8.700a2 2 0 0 1-1 1.600" /></>,
  close: <path d="m5.500 5.500 13 13M18.500 5.500l-13 13" />,
  left: <path d="M14.800 5 8 12l6.800 7" />,
  right: <path d="M9.200 5 16 12l-6.800 7" />,
  plus: <path d="M12 5v14M5 12h14" />,
  image: <><rect x="3.500" y="4.500" width="17" height="15" rx="3" /><circle cx="8.700" cy="9.500" r="1.500" /><path d="m4 17 5-4.500 3.500 3 3.200-3.500 4.600 4.500" /></>,
  pin: <path d="M8.500 3.500h7l-1 6.300 3.200 3.700H6.300l3.200-3.700zM12 13.500v7" />,
  flag: <path d="M5.5 20.800V4M5.500 4.600c4-2.200 8 2.200 12.800 0v9.200c-4.800 2.200-8.800-2.200-12.800 0" />,
  activity: <path d="M18 9.200a6 6 0 0 0-12 0c0 5.800-2.300 6.500-2.300 8h16.600c0-1.500-2.300-2.200-2.300-8M9.800 20.500h4.400" />
} satisfies Record<string, ReactNode>;

export type SocialIconName = keyof typeof paths;

export function SocialIcon({ name }: { name: SocialIconName }) {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">{paths[name]}</svg>;
}
