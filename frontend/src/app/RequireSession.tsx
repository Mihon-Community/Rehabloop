import { useEffect, useState } from 'react';
import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { toast } from 'sonner';
import { hasDemoAccess, isLocalDemoSession } from '@/lib/auth';
import { getSupabase, supabaseConfigured } from '@/lib/supabase';

type SessionCheck = 'checking' | 'signed-in' | 'signed-out';

/**
 * Presentation-only route guard for the app shell. It decides which screen to
 * show, never what a caller may read: every request is still authorised by the
 * backend, and a determined user can bypass this in the browser.
 *
 * Let through without a Supabase session:
 *  - builds with no Supabase project configured (there is no session to check),
 *  - the development-only synthetic token, and
 *  - a deliberate display-only demo visit, which signs nobody in.
 * Everyone else is sent to sign in, including when a session expires or is
 * signed out in another tab.
 */
export function RequireSession() {
  const location = useLocation();
  // `supabaseConfigured` is false exactly when getSupabase() resolves to null,
  // so this stays a synchronous decision and never waits on the SDK chunk.
  const open = !supabaseConfigured || isLocalDemoSession() || hasDemoAccess();
  const [check, setCheck] = useState<SessionCheck>(open ? 'signed-in' : 'checking');

  useEffect(() => {
    if (open) return undefined;
    let cancelled = false;
    let unsubscribe: (() => void) | undefined;
    // Creating the client here also lets detectSessionInUrl consume an auth
    // redirect that lands on a protected route.
    getSupabase()
      .then((supabase) => {
        if (cancelled) return;
        // Fail closed: with no client there is no session to confirm.
        if (!supabase) {
          setCheck('signed-out');
          return;
        }
        const sessionRead = supabase.auth.getSession().then(({ data }) => {
          if (!cancelled) setCheck(data.session ? 'signed-in' : 'signed-out');
        });
        const { data: subscription } = supabase.auth.onAuthStateChange((_event, session) => {
          if (!cancelled) setCheck(session ? 'signed-in' : 'signed-out');
        });
        unsubscribe = () => subscription.subscription.unsubscribe();
        return sessionRead;
      })
      .catch(() => {
        // The SDK failed to load or the session read failed: treat as signed out.
        if (!cancelled) setCheck('signed-out');
      });
    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, [open]);

  const redirecting = !open && check === 'signed-out';
  useEffect(() => {
    if (redirecting) toast.info('Please sign in to continue.');
  }, [redirecting]);

  if (open || check === 'signed-in') return <Outlet />;
  if (check === 'checking') {
    return (
      <p role="status" className="p-6 text-sm text-[var(--muted-foreground)]">
        Checking your session…
      </p>
    );
  }
  return <Navigate to="/sign-in" replace state={{ from: location.pathname }} />;
}
