/* Whether SIR. NETWORK is running inside our own iOS or Android app rather than a web browser. No imports, so pages,
   route handlers and browser code can all use it. */

/** The marker the apps add to their User-Agent. In capacitor.config: appendUserAgent: 'SirNetworkApp/1.0' for ios and android. */
export const NATIVE_APP_USER_AGENT = 'SirNetworkApp';

/* Apple (3.1.1) and Google allow no other way to pay for digital goods in an app, so these name no address and link nowhere. */
export const NATIVE_MEMBERSHIP_MESSAGE = 'Memberships are managed on the web, not in this app.';
export const NATIVE_WALLET_MESSAGE = 'Wallet top-ups are managed on the web, not in this app.';

type CapacitorWindow = { Capacitor?: { isNativePlatform?: () => boolean } };
type HeaderSource = { headers: Pick<Headers, 'get'> };

/**
 * On the server, pass the request (or `{ headers: await headers() }`): the app is known by its User-Agent. In the
 * browser, call it with nothing: the Capacitor bridge is checked too. On the server without a request it is false.
 */
export function isNativeAppShell(request?: HeaderSource): boolean {
  if (!request && typeof window !== 'undefined' && (window as unknown as CapacitorWindow).Capacitor?.isNativePlatform?.() === true) return true;
  const userAgent = request ? request.headers.get('user-agent') : typeof window !== 'undefined' ? window.navigator.userAgent : '';
  return new RegExp(`\\b${NATIVE_APP_USER_AGENT}/`, 'i').test(userAgent || '');
}
