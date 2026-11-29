import { useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { SESSION_REJECTED_EVENT } from '@/lib/api';
// Static on purpose: lib/api already imports lib/auth, so a dynamic import here
// would not split anything (Vite warns). lib/auth no longer pulls in the SDK.
import { signOut } from '@/lib/auth';

/** Routes that are meant to be visited while signed out. */
const PUBLIC_PATHS = ['/', '/sign-in', '/sign-up', '/forgot-password', '/reset-password', '/demo'];

/**
 * Turns "the API rejected the credential this browser holds" into a clear next
 * step: clear the stale credential, say so, and go to sign-in. Without it an
 * expired session just makes every screen fail with a raw error.
 *
 * Presentation only. The 401 is the backend's decision; this component never
 * decides who is signed in.
 */
export function SessionWatcher() {
  const navigate = useNavigate();
  const { pathname } = useLocation();

  useEffect(() => {
    let handling = false;
    const onRejected = () => {
      if (handling || PUBLIC_PATHS.includes(pathname)) return;
      handling = true;
      void signOut()
        .catch(() => undefined)
        .finally(() => {
          toast.warning('Your session has expired. Please sign in again.');
          navigate('/sign-in', { replace: true, state: { from: pathname } });
        });
    };
    window.addEventListener(SESSION_REJECTED_EVENT, onRejected);
    return () => window.removeEventListener(SESSION_REJECTED_EVENT, onRejected);
  }, [navigate, pathname]);

  return null;
}
