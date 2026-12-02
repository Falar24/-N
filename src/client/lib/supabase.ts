import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL?.trim() ?? '';
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY?.trim() ?? '';

export const isSupabaseAuthEnabled = Boolean(supabaseUrl && supabaseAnonKey);

export const isDemoLoginEnabled =
  import.meta.env.VITE_ENABLE_DEMO_LOGIN === 'true' ||
  (!isSupabaseAuthEnabled && import.meta.env.VITE_ENABLE_DEMO_LOGIN !== 'false');

export const supabaseClient: SupabaseClient | null = isSupabaseAuthEnabled
  ? createClient(supabaseUrl, supabaseAnonKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
      },
    })
  : null;
