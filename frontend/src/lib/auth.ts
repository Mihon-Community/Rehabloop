import { api } from './api';
import { getSupabase, supabaseConfigured } from './supabase';

const LOCAL_DEMO_TOKEN_KEY = 'rehabloop-local-demo-token';

/** Local demo tokens are synthetic and only offered by the development UI. */
export function getLocalDemoToken(): string | null {
  if (typeof window === 'undefined') return null;
  return window.sessionStorage.getItem(LOCAL_DEMO_TOKEN_KEY);
}

export function setLocalDemoToken(token: string): void {
  if (!import.meta.env.DEV) throw new Error('Local demo sign-in is only available in development.');
  window.sessionStorage.setItem(LOCAL_DEMO_TOKEN_KEY, token);
}

export function clearLocalDemoToken(): void {
  if (typeof window !== 'undefined') window.sessionStorage.removeItem(LOCAL_DEMO_TOKEN_KEY);
}

export function isLocalDemoSession(): boolean {
  return Boolean(getLocalDemoToken());
}

const DEMO_ACCESS_KEY = 'rehabloop-demo-access';

/**
 * Remembers, for this browser tab only, that someone chose display-only demo
 * access. It signs nobody in and grants nothing: it just stops the route guard
 * from bouncing a deliberate demo visit to the sign-in page.
 */
export function markDemoAccess(): void {
  if (typeof window !== 'undefined') window.sessionStorage.setItem(DEMO_ACCESS_KEY, '1');
}

export function hasDemoAccess(): boolean {
  return typeof window !== 'undefined' && window.sessionStorage.getItem(DEMO_ACCESS_KEY) === '1';
}

/** Real Supabase Auth only. Demo access is a separate, clearly labelled path. */
export async function signInWithPassword(email: string, password: string) {
  const supabase = await getSupabase();
  if (!supabase) throw new Error('Supabase Auth is not configured in this demo build.');
  const { data, error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) throw new Error(error.message);
  return data.user;
}

export async function signUpWithPassword(email: string, password: string) {
  const supabase = await getSupabase();
  if (!supabase) throw new Error('Supabase Auth is not configured in this demo build.');
  const { data, error } = await supabase.auth.signUp({ email, password });
  if (error) throw new Error(error.message);
  return data.user;
}

/**
 * Sends a password-reset email. Callers must show the same neutral message
 * whether or not the address has an account, so this never reveals which
 * emails are registered: only transport-level failures are thrown.
 */
export async function requestPasswordReset(email: string) {
  const supabase = await getSupabase();
  if (!supabase) throw new Error('Supabase Auth is not configured in this demo build.');
  const redirectTo = `${window.location.origin}/reset-password`;
  const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo });
  if (error) throw new Error(error.message);
}

/** Sets a new password for the recovery session opened from the emailed link. */
export async function updatePassword(newPassword: string) {
  const supabase = await getSupabase();
  if (!supabase) throw new Error('Supabase Auth is not configured in this demo build.');
  const { error } = await supabase.auth.updateUser({ password: newPassword });
  if (error) throw new Error(error.message);
}

/** True when a recovery (or any) session is present, e.g. after the emailed link. */
export async function hasRecoverySession(): Promise<boolean> {
  const supabase = await getSupabase();
  if (!supabase) return false;
  const { data } = await supabase.auth.getSession();
  return Boolean(data.session);
}

export async function signOut() {
  // Clear the browser-held markers first so a failed network call cannot leave
  // the tab looking signed in.
  clearLocalDemoToken();
  if (typeof window !== 'undefined') window.sessionStorage.removeItem(DEMO_ACCESS_KEY);
  const supabase = await getSupabase();
  if (supabase) await supabase.auth.signOut();
}

/** The backend remains authoritative for role; this is display/navigation only. */
export async function destinationAfterSignIn(): Promise<string> {
  try {
    const profile = await api.me();
    return profile.role === 'clinician' ? '/clinician' : '/home';
  } catch {
    return '/home';
  }
}

export { supabaseConfigured };
