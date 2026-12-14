// "Remember me": where the Supabase session is kept.
const mockStore = new Map<string, string>();
jest.mock('@/lib/authStorage', () => ({
  authStorage: {
    getItem: (key: string) => mockStore.get(key) ?? null,
    setItem: (key: string, value: string) => mockStore.set(key, value),
    removeItem: (key: string) => mockStore.delete(key),
  },
}));

import { getRememberedEmail, getRememberMe, sessionStorageAdapter, setRememberMe } from '@/auth/rememberMe';

const TOKEN = 'sb-project-auth-token';

beforeEach(() => mockStore.clear());

describe('remember me', () => {
  it('is on by default', () => {
    expect(getRememberMe()).toBe(true);
    expect(getRememberedEmail()).toBe('');
  });

  it('saves the session and email on the device when on', () => {
    setRememberMe(true, 'driver@example.com');
    sessionStorageAdapter.setItem(TOKEN, 'session');
    expect(mockStore.get(TOKEN)).toBe('session');
    expect(sessionStorageAdapter.getItem(TOKEN)).toBe('session');
    expect(getRememberedEmail()).toBe('driver@example.com');
  });

  it('keeps the session in memory only, and forgets the email, when off', () => {
    setRememberMe(true, 'driver@example.com');
    setRememberMe(false, 'driver@example.com');
    sessionStorageAdapter.setItem(TOKEN, 'session');
    expect(mockStore.has(TOKEN)).toBe(false);
    expect(sessionStorageAdapter.getItem(TOKEN)).toBe('session');
    expect(getRememberedEmail()).toBe('');

    sessionStorageAdapter.removeItem(TOKEN);
    expect(sessionStorageAdapter.getItem(TOKEN)).toBeNull();
  });
});
