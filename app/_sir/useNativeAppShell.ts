'use client';

import { useSyncExternalStore } from 'react';
import { isNativeAppShell } from '@/lib/native-shell';

const never = () => () => undefined;

/** isNativeAppShell() for components. `fromServer` is what the page read from the request, so the first paint is already right. */
export function useNativeAppShell(fromServer = false) {
  return useSyncExternalStore(never, () => isNativeAppShell(), () => fromServer);
}
