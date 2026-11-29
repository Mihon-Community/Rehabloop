import type { SupabaseClient } from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL ?? '';
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY ?? '';

/**
 * The anon key is public by design and is subject to RLS. The service-role key
 * must NEVER be referenced here or in any VITE_* variable.
 */
export const supabaseConfigured = Boolean(url && anonKey);

let clientPromise: Promise<SupabaseClient | null> | null = null;

/**
 * The Supabase client, created on first use so the SDK stays off pages that
 * never touch auth or the API (the landing page, demo builds).
 *
 * Resolves to null when no project is configured, exactly like the old eager
 * `supabase` export, so every caller keeps its fail-closed branch. If the SDK
 * chunk fails to load the promise rejects and the next call retries.
 */
export function getSupabase(): Promise<SupabaseClient | null> {
  if (!supabaseConfigured) return Promise.resolve(null);
  clientPromise ??= import('@supabase/supabase-js').then(
    ({ createClient }) =>
      createClient(url, anonKey, {
        auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
      }),
    (error: unknown) => {
      clientPromise = null;
      throw error;
    },
  );
  return clientPromise;
}

/**
 * True when the URL carries an auth redirect (email confirmation, magic link,
 * OAuth or recovery) that `detectSessionInUrl` has to consume: an implicit-flow
 * hash or a PKCE `?code=`.
 */
function hasAuthRedirectInUrl(): boolean {
  if (typeof window === 'undefined') return false;
  const { hash, search } = window.location;
  return (
    /[#&](access_token|refresh_token|error_description|error_code)=/.test(hash) ||
    /[?&]code=/.test(search)
  );
}

// The redirect target may be any route, including the landing page (the
// project's Site URL), so create the client straight away whenever there is a
// redirect to consume rather than waiting for a screen to ask for it.
if (supabaseConfigured && hasAuthRedirectInUrl()) {
  void getSupabase().catch(() => undefined);
}
