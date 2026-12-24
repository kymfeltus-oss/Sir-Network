/* The contact form and the tip line, shared by the browser and the server. */

export const LEAD_CATEGORIES = { scandal: 'Scandal / Tea', breaking: 'Breaking Story', exclusive: 'Exclusive Tip' } as const;
export const CONTACT_CATEGORIES = { ...LEAD_CATEGORIES, support: 'General Support' } as const;
export type ContactCategory = keyof typeof CONTACT_CATEGORIES;
export type ContactKind = 'contact' | 'lead';

export const CONTACT_STATUSES = { new: 'New', reviewing: 'Reviewing', verified: 'Verified', archived: 'Archived' } as const;
export type ContactStatus = keyof typeof CONTACT_STATUSES;

export const HEADLINE_MAX = 160;
export const DETAILS_MAX = 5000;

export type DeskMessage = {
  id: number; kind: ContactKind; category: ContactCategory; headline: string; details: string; link: string; anonymous: boolean;
  name: string; email: string; handle: string; member: string | null; file: { mime: string; bytes: number } | null; status: ContactStatus; created: number;
};
export type DeskPage = { items: DeskMessage[]; next: number | null; counts: Record<ContactStatus, number> };
