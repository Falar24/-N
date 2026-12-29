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
const fragment = new URLSearchParams(typeof window === 'undefined' ? '' : window.location.hash.slice(1));
const callbackType = fragment.get('type');
export const passwordCallback = callbackType === 'invite' || callbackType === 'recovery';
export const invalidCallback = fragment.has('error') || fragment.has('error_code');
export const invitationCallback = passwordCallback || invalidCallback || callbackType === 'magiclink' || callbackType === 'signup';

export const supabaseClient: SupabaseClient | null = isSupabaseAuthEnabled
  ? createClient(supabaseUrl, supabaseAnonKey, {
      auth: {
        persistSession: !workSessionsEnabled,
        autoRefreshToken: !workSessionsEnabled,
        detectSessionInUrl: true,
      },
    })
  : null;
