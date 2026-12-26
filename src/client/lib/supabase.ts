import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL?.trim() ?? '';
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY?.trim() ?? '';

export const expectedRuntime = import.meta.env.VITE_ENABLE_PRODUCTION_WORK_SESSIONS === 'true' ? 'production-work'
  : import.meta.env.VITE_ENABLE_LOCAL_WORK_SESSIONS === 'true' ? 'local-work' : 'legacy';
export const workSessionsEnabled = expectedRuntime !== 'legacy';

export const isSupabaseAuthEnabled = Boolean(supabaseUrl && supabaseAnonKey);

export const isDemoLoginEnabled =
  import.meta.env.VITE_ENABLE_DEMO_LOGIN === 'true' ||
  (!isSupabaseAuthEnabled && import.meta.env.VITE_ENABLE_DEMO_LOGIN !== 'false');

// The SDK removes the fragment during initialization. This is only a UI hint.
export const invitationCallback = typeof window !== 'undefined' &&
  new URLSearchParams(window.location.hash.slice(1)).get('type') === 'invite';

export const supabaseClient: SupabaseClient | null = isSupabaseAuthEnabled
  ? createClient(supabaseUrl, supabaseAnonKey, {
      auth: {
        persistSession: !workSessionsEnabled,
        autoRefreshToken: !workSessionsEnabled,
        detectSessionInUrl: true,
      },
    })
  : null;
