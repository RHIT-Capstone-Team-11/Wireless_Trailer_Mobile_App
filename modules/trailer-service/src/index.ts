// The Android "Connected to <trailer>" foreground service (HANDOFF D31, 9.7). While it runs, Android keeps
// the app alive in the background so the Bluetooth connection and alert notifications keep working.
// iPhone uses background Bluetooth mode instead, and web has neither, so this does nothing there.
import { Platform } from 'react-native';
import { requireOptionalNativeModule } from 'expo';

type TrailerServiceModule = {
  start(trailerName: string): boolean;
  stop(): void;
};

// Optional: missing in Expo Go and in builds made before this module was added.
const native = Platform.OS === 'android' ? requireOptionalNativeModule<TrailerServiceModule>('TrailerService') : null;

/** Shows (or renames) the persistent notification. Returns false if it couldn't start. */
export function startTrailerService(trailerName: string): boolean {
  if (!native) return false;
  try {
    return native.start(trailerName);
  } catch (e) {
    console.warn("Couldn't start the trailer connection service:", e);
    return false;
  }
}

export function stopTrailerService() {
  try {
    native?.stop();
  } catch (e) {
    console.warn("Couldn't stop the trailer connection service:", e);
  }
}
