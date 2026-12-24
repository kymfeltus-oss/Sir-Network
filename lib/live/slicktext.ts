import 'server-only';

/* SlickText (API v2, https://api.slicktext.com/docs/v2/overview) texts the people who left a mobile number for live
   alerts. Off until SLICKTEXT_API_KEY and SLICKTEXT_LIST_ID are set. SLICKTEXT_BRAND_ID is only needed when the
   key's own brand cannot be read. */
const BASE_URL = 'https://dev.slicktext.com/v1';
/** Their limit is 8 requests a second. */
const REQUEST_GAP_MS = 150;

type Contact = { contact_id?: number; mobile_number?: string | null; opt_in_status?: string | null };

const setting = (name: string) => String(process.env[name] || '').trim();

export function slickTextConfigured() {
  return Boolean(setting('SLICKTEXT_API_KEY') && /^\d+$/.test(setting('SLICKTEXT_LIST_ID')));
}

async function call<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  await new Promise((resolve) => setTimeout(resolve, REQUEST_GAP_MS));
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: { Authorization: `Bearer ${setting('SLICKTEXT_API_KEY')}`, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: 'no-store',
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new Error(`SlickText answered HTTP ${response.status}.`);
  return await response.json() as T;
}

let brand = '';
async function brandPath() {
  brand ||= setting('SLICKTEXT_BRAND_ID');
  if (!brand) {
    const found = await call<{ brand_id?: number }>('/brands');
    if (!found.brand_id) throw new Error('SlickText did not name a brand. Set SLICKTEXT_BRAND_ID.');
    brand = String(found.brand_id);
  }
  return `/brands/${encodeURIComponent(brand)}`;
}

/**
 * Puts one number on the live alerts list and returns its contact id. The number is looked up first and an existing
 * contact who opted out (texted STOP) or was blocked is never subscribed again.
 */
export async function addTextContact(phone: string): Promise<string> {
  const path = await brandPath();
  const found = await call<{ data?: Contact[] }>(`${path}/contacts?mobile_number=${encodeURIComponent(phone)}`);
  let contact = found.data?.find((item) => item.mobile_number === phone);
  if (!contact) contact = await call<Contact>(`${path}/contacts`, 'POST', { mobile_number: phone, opt_in_status: 'subscribed' });
  else if (contact.opt_in_status === 'not subscribed') await call(`${path}/contacts/${contact.contact_id}`, 'PUT', { opt_in_status: 'subscribed' });
  if (!contact.contact_id) throw new Error('SlickText did not return a contact.');
  await call(`${path}/lists/contacts`, 'POST', [{ contact_id: contact.contact_id, lists: [Number(setting('SLICKTEXT_LIST_ID'))] }]);
  return String(contact.contact_id);
}

/** Deletes a contact, with its number, from SlickText. */
export async function removeTextContact(contactId: string) {
  if (!slickTextConfigured()) return;
  await call(`${await brandPath()}/contacts/${encodeURIComponent(contactId)}`, 'DELETE');
}

/** Texts the whole list now. Never retried: an answer lost on the way could mean it was already sent. */
export async function textLiveList(name: string, body: string) {
  await call(`${await brandPath()}/campaigns/`, 'POST', { name, body, media_url: null, status: 'send', audience: { contact_lists: [Number(setting('SLICKTEXT_LIST_ID'))] } });
}
