import { AppState } from 'react-native';
import { createClient } from '@supabase/supabase-js';

import { sessionStorageAdapter } from '@/auth/rememberMe';

const url = process.env.EXPO_PUBLIC_SUPABASE_URL;
const key = process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

if (!url || !key) {
  throw new Error('Supabase is not configured. Copy .env.example to .env.local, fill it in, and restart Expo.');
}

export const supabase = createClient(url, key, {
  auth: {
    // Saved on the device, or kept in memory when "Remember me" is off (src/auth/rememberMe.ts).
    storage: sessionStorageAdapter,
    autoRefreshToken: true,
    persistSession: true,
    detectSessionInUrl: false,
  },
});

// Refresh tokens only while the app is in the foreground.
AppState.addEventListener('change', (state) => {
  if (state === 'active') supabase.auth.startAutoRefresh();
  else supabase.auth.stopAutoRefresh();
});
