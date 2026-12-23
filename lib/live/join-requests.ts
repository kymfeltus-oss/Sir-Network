import { dbGet, dbRun } from "@/lib/db";

/** network_settings row; anything but '0' means viewers may ask to join. */
const JOIN_REQUESTS_KEY = "live_join_requests";

export async function joinRequestsOpen(): Promise<boolean> {
  return (await dbGet<{ value: string }>("SELECT value FROM network_settings WHERE key=?", [JOIN_REQUESTS_KEY]))?.value !== "0";
}

export async function setJoinRequestsOpen(open: boolean): Promise<void> {
  await dbRun("INSERT INTO network_settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", [JOIN_REQUESTS_KEY, open ? "1" : "0"]);
}
