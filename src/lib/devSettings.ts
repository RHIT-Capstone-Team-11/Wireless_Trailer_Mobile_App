// Developer-only settings, saved on this device. Ignored in production builds.
import { useSyncExternalStore } from 'react';

import { authStorage } from './authStorage';

const SIMULATED_KEY = 'dev.useSimulatedTrailer';
const listeners = new Set<() => void>();

/** Simulated trailers are on by default in development, since the ICM firmware has no Bluetooth yet. */
export function usesSimulatedTrailer() {
  if (!__DEV__) return false;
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
