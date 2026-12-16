// Original SIR. NETWORK line icons (24px grid, 1.7 stroke), restored from the pre-integration shell.
const paths = {
  discover: <><circle cx="12" cy="12" r="9" /><path d="m15.5 8.5-2 5-5 2 2-5z" /></>,
  live: <><circle cx="12" cy="12" r="2" /><path d="M8 7a7 7 0 0 0 0 10m8-10a7 7 0 0 1 0 10M5 4a11 11 0 0 0 0 16M19 4a11 11 0 0 1 0 16" /></>,
  social: <path d="M20 15a3 3 0 0 1-3 3H9l-5 3v-6a3 3 0 0 1-1-2V6a3 3 0 0 1 3-3h11a3 3 0 0 1 3 3z" />,
  you: <><circle cx="12" cy="8" r="4" /><path d="M4 21v-2a8 8 0 0 1 16 0v2" /></>,
  search: <><circle cx="10" cy="10" r="6" /><path d="m15 15 6 6" /></>,
  home: <path d="M3 10l9-7 9 7v11h-6v-7H9v7H3z" />,
  video: <><rect x="4" y="3" width="16" height="18" rx="3" /><path d="m10 9 5 3-5 3z" /></>,
  create: <><rect x="3" y="3" width="18" height="18" rx="4" /><path d="M12 7v10M7 12h10" /></>,
  activity: <path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4" />,
  stories: <><circle cx="12" cy="12" r="9" /><circle cx="12" cy="12" r="5" /></>,
  circles: <><circle cx="9" cy="10" r="5" /><circle cx="15" cy="14" r="5" /></>,
  wallet: <><rect x="3" y="5" width="18" height="15" rx="2" /><path d="M3 8h18m-6 5h6m-5 0v2" /></>,
  studio: <><rect x="3" y="5" width="18" height="12" rx="2" /><path d="M8 21h8m-4-4v4" /></>
} as const;

export type SirIconName = keyof typeof paths;

export function SirIcon({ name }: { name: SirIconName }) {
  return <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">{paths[name]}</svg>;
}
