import { dbGet, dbRun } from "@/lib/db";
import { DEFAULT_PHONE_VIEW, isPhoneView, type PhoneView } from "@/lib/live/phone-view";

/** network_settings row. It stays until it is changed, from one broadcast to the next. */
const PHONE_VIEW_KEY = "live_phone_view";

export async function readPhoneView(): Promise<PhoneView> {
  const row = await dbGet<{ value: string }>("SELECT value FROM network_settings WHERE key=?", [PHONE_VIEW_KEY]);
  return isPhoneView(row?.value) ? row.value : DEFAULT_PHONE_VIEW;
}

export async function savePhoneView(view: PhoneView): Promise<void> {
  await dbRun("INSERT INTO network_settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", [PHONE_VIEW_KEY, view]);
}
