// "Remember me" on the sign-in screen.
// On (the default): the Supabase session is saved on the device, so the app stays signed in after it's
// closed, and the email is filled in next time. Off: the session is kept in memory only, so closing the
// app signs out, and the email isn't kept.
import { authStorage } from '@/lib/authStorage';

const REMEMBER_KEY = 'auth.rememberMe';
const EMAIL_KEY = 'auth.rememberedEmail';

/** Sessions while "Remember me" is off: gone when the app closes. */
const memory = new Map<string, string>();

export function getRememberMe() {
  return authStorage?.getItem(REMEMBER_KEY) !== 'false';
}

export function getRememberedEmail() {
  return getRememberMe() ? (authStorage?.getItem(EMAIL_KEY) ?? '') : '';
}

/** Call before signing in, so the new session goes to the right place. */
export function setRememberMe(remember: boolean, email: string) {
  authStorage?.setItem(REMEMBER_KEY, remember ? 'true' : 'false');
  if (remember) authStorage?.setItem(EMAIL_KEY, email);
  else authStorage?.removeItem(EMAIL_KEY);
}

/** Supabase's session storage: on the device when remembered, otherwise in memory. */
export const sessionStorageAdapter = {
  getItem(key: string) {
    return getRememberMe() ? (authStorage?.getItem(key) ?? null) : (memory.get(key) ?? null);
  },
  setItem(key: string, value: string) {
    if (getRememberMe()) authStorage?.setItem(key, value);
    else memory.set(key, value);
  },
  removeItem(key: string) {
    // Both, so a session saved before the setting changed can't linger.
    authStorage?.removeItem(key);
    memory.delete(key);
  },
};
