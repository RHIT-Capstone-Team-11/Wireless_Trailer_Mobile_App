import { createContext, use, useEffect, useMemo, useState, type PropsWithChildren } from 'react';
import type { Session } from '@supabase/supabase-js';

import { supabase } from '@/lib/supabase';

import { setRememberMe } from './rememberMe';

// Name, phone and preferences are stored in the Supabase account's user metadata, so they follow the account.
export type User = {
  name: string;
  email: string;
  /** Empty when not given. */
  phone: string;
  /** WARNING alerts notify on the phone (D18). CRITICAL and URGENT always do. */
  warningAlerts: boolean;
};

export type ProfileUpdate = Partial<Pick<User, 'name' | 'phone' | 'warningAlerts'>>;

type SignUpResult = {
  error: string | null;
  /** The account exists but can't sign in until the emailed link is opened. */
  confirmEmail: boolean;
};

type SessionContextValue = {
  user: User | null;
  isLoading: boolean;
  /** Resolves to an error message, or null on success. */
  /** `remember`: stay signed in after the app closes ("Remember me"). */
  signIn: (email: string, password: string, remember: boolean) => Promise<string | null>;
  signUp: (name: string, email: string, password: string, remember: boolean) => Promise<SignUpResult>;
  /** Resolves to an error message, or null on success. */
  signOut: () => Promise<string | null>;
  /** Resolves to an error message, or null on success. */
  signOutEverywhere: () => Promise<string | null>;
  /** Resolves to an error message, or null on success. */
  updateProfile: (update: ProfileUpdate) => Promise<string | null>;
  /** Resolves to an error message, or null on success. */
  changePassword: (currentPassword: string, newPassword: string) => Promise<string | null>;
  /** Deletes the account and everything saved with it, then signs out. Resolves to an error message, or null. */
  deleteAccount: () => Promise<string | null>;
};

const SessionContext = createContext<SessionContextValue | null>(null);

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_PATTERN = /^\+?[0-9 ()-]{7,20}$/;
const MIN_PASSWORD_LENGTH = 6;

function nameFromEmail(email: string) {
  return email
    .split('@')[0]
    .split(/[._-]+/)
    .filter(Boolean)
    .map((part) => part[0].toUpperCase() + part.slice(1))
    .join(' ');
}

function userFromSession(session: Session | null): User | null {
  if (!session) return null;
  const email = session.user.email ?? '';
  const { name, phone, warning_alerts } = (session.user.user_metadata ?? {}) as Record<string, unknown>;
  return {
    name: typeof name === 'string' && name ? name : nameFromEmail(email),
    email,
    phone: typeof phone === 'string' ? phone : '',
    warningAlerts: warning_alerts !== false,
  };
}

function validateCredentials(email: string, password: string) {
  if (!EMAIL_PATTERN.test(email)) return 'Enter a valid email address.';
  if (password.length < MIN_PASSWORD_LENGTH) return `Password must be at least ${MIN_PASSWORD_LENGTH} characters.`;
  return null;
}

async function signIn(email: string, password: string, remember: boolean) {
  const trimmed = email.trim().toLowerCase();
  const invalid = validateCredentials(trimmed, password);
  if (invalid) return invalid;

  // Before signing in, so the new session is saved on the device or kept in memory as chosen.
  setRememberMe(remember, trimmed);
  const { error } = await supabase.auth.signInWithPassword({ email: trimmed, password });
  return error?.message ?? null;
}

async function signUp(name: string, email: string, password: string, remember: boolean): Promise<SignUpResult> {
  const trimmedName = name.trim();
  const trimmedEmail = email.trim().toLowerCase();
  if (!trimmedName) return { error: 'Enter your name.', confirmEmail: false };
  const invalid = validateCredentials(trimmedEmail, password);
  if (invalid) return { error: invalid, confirmEmail: false };

  // Sign-up signs in straight away when email confirmation is off.
  setRememberMe(remember, trimmedEmail);
  const { data, error } = await supabase.auth.signUp({
    email: trimmedEmail,
    password,
    options: { data: { name: trimmedName } },
  });
  if (error) return { error: error.message, confirmEmail: false };
  return { error: null, confirmEmail: !data.session };
}

async function signOut() {
  const { error } = await supabase.auth.signOut();
  return error?.message ?? null;
}

async function signOutEverywhere() {
  const { error } = await supabase.auth.signOut({ scope: 'global' });
  return error?.message ?? null;
}

// The new values reach every screen through onAuthStateChange, which fires with the updated user.
async function updateProfile(update: ProfileUpdate) {
  const data: Record<string, unknown> = {};
  if (update.name !== undefined) {
    const name = update.name.trim();
    if (!name) return 'Enter your name.';
    data.name = name;
  }
  if (update.phone !== undefined) {
    const phone = update.phone.trim();
    if (phone && !PHONE_PATTERN.test(phone)) return 'Enter a valid phone number.';
    data.phone = phone;
  }
  if (update.warningAlerts !== undefined) data.warning_alerts = update.warningAlerts;

  const { error } = await supabase.auth.updateUser({ data });
  return error?.message ?? null;
}

async function changePassword(currentPassword: string, newPassword: string) {
  if (newPassword.length < MIN_PASSWORD_LENGTH) {
    return `New password must be at least ${MIN_PASSWORD_LENGTH} characters.`;
  }
  const { data } = await supabase.auth.getSession();
  const email = data.session?.user.email;
  if (!email) return 'Sign in again, then try again.';

  // Confirms the current password first, so an unlocked phone alone can't change it.
  const { error: checkError } = await supabase.auth.signInWithPassword({ email, password: currentPassword });
  if (checkError?.code === 'invalid_credentials') return 'Your current password is incorrect.';
  if (checkError) return checkError.message;

  const { error } = await supabase.auth.updateUser({ password: newPassword });
  return error?.message ?? null;
}

async function deleteAccount() {
  const { error } = await supabase.rpc('delete_my_account');
  if (error) return error.message;
  // The account is gone, so this only clears the session saved on this device.
  await supabase.auth.signOut({ scope: 'local' });
  return null;
}

export function initials(name: string) {
  return name
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0].toUpperCase())
    .join('');
}

export function useSession() {
  const value = use(SessionContext);
  if (!value) throw new Error('useSession must be used inside <SessionProvider />');
  return value;
}

export function SessionProvider({ children }: PropsWithChildren) {
  const [session, setSession] = useState<Session | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  // Fires once right away with the stored session, then on every sign-in, sign-out and refresh.
  useEffect(() => {
    const { data } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      setSession(nextSession);
      setIsLoading(false);
    });
    return () => data.subscription.unsubscribe();
  }, []);

  const value = useMemo<SessionContextValue>(
    () => ({
      user: userFromSession(session),
      isLoading,
      signIn,
      signUp,
      signOut,
      signOutEverywhere,
      updateProfile,
      changePassword,
      deleteAccount,
    }),
    [session, isLoading],
  );

  return <SessionContext value={value}>{children}</SessionContext>;
}
