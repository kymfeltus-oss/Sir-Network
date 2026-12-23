import { cookies, headers } from 'next/headers';
import CityHome from './CityHome';
import IntroGate from './IntroGate';

/**
 * The original SIR. NETWORK home ("The City of Culture"), rendered on the current real routes, behind the intro the
 * first time someone lands here in a browser session. Moving to Discover from inside the app fetches this page with
 * Sec-Fetch-Dest: empty, and never shows the intro.
 */
export default async function RootPage() {
  const seen = (await cookies()).has('sir_intro');
  const insideApp = (await headers()).get('sec-fetch-dest') === 'empty';
  return seen || insideApp ? <CityHome /> : <IntroGate><CityHome /></IntroGate>;
}
