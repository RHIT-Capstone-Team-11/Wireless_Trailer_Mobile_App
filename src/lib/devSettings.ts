// Developer-only settings, saved on this device. Ignored in production builds unless
// EXPO_PUBLIC_DEV_TOOLS=true was set when the build was made (e.g. the hosted web demo).
import { useSyncExternalStore } from 'react';

import { authStorage } from './authStorage';

/** Developer tools (simulated trailers, the ICM debug screen) are available. */
export const DEV_TOOLS = __DEV__ || process.env.EXPO_PUBLIC_DEV_TOOLS === 'true';

const SIMULATED_KEY = 'dev.useSimulatedTrailer';
const listeners = new Set<() => void>();

/** Simulated trailers are on by default in development, since the ICM firmware has no Bluetooth yet. */
export function usesSimulatedTrailer() {
  if (!DEV_TOOLS) return false;
  return authStorage?.getItem(SIMULATED_KEY) !== 'false';
}

export function setUsesSimulatedTrailer(on: boolean) {
  authStorage?.setItem(SIMULATED_KEY, on ? 'true' : 'false');
  listeners.forEach((listener) => listener());
}

export function useSimulatedTrailerSetting() {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    usesSimulatedTrailer,
  );
}
