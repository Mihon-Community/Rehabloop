import { Suspense, lazy, type ComponentType } from 'react';
import { Route, Routes, matchPath } from 'react-router-dom';
import { Skeleton } from '@/components/ui/skeleton';
import { LandingPage } from '@/features/landing/LandingPage';
import { RequireSession } from './RequireSession';
import { SessionWatcher } from './SessionWatcher';

type Loader = () => Promise<Record<string, unknown>>;

/**
 * Route pattern -> chunk loader. The lazy screens below and the nav prefetch
 * share these functions, so a prefetched chunk is the one the route renders.
 */
// eslint-disable-next-line react-refresh/only-export-components
export const routeLoaders = {
  '/home': () => import('../features/sessions/PatientHomeScreen'),
  '/protocols/:id': () => import('../features/protocols/ProtocolDetailScreen'),
  '/setup': () => import('../features/sessions/CameraSetupScreen'),
  '/sessions/:id/live': () => import('../features/sessions/LiveSessionScreen'),
  '/sessions/:id/result': () => import('../features/sessions/SessionResultScreen'),
  '/clinician': () => import('../features/protocols/ClinicianDashboardScreen'),
  '/follow-up': () => import('../features/follow-up/FollowUpScreen'),
  '/follow-up/:patientId': () => import('../features/follow-up/FollowUpScreen'),
  '/twin': () => import('../features/recovery-twin/RecoveryTwinScreen'),
  '/settings': () => import('../features/settings/SettingsScreen'),
  '/notifications': () => import('../features/notifications/NotificationsScreen'),
  '/demo': () => import('../features/sessions/AuthScreen'),
  '/sign-in': () => import('../features/auth/SignInScreen'),
  '/sign-up': () => import('../features/auth/SignUpScreen'),
  '/forgot-password': () => import('../features/auth/ForgotPasswordScreen'),
  '/reset-password': () => import('../features/auth/ResetPasswordScreen'),
} satisfies Record<string, Loader>;

/** Respect data-saver and very slow connections: no speculative downloads. */
function prefetchAllowed(): boolean {
  if (typeof navigator === 'undefined') return false;
  const connection = (
    navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }
  ).connection;
  if (!connection) return true;
  if (connection.saveData) return false;
  return !/(^|-)2g$/.test(connection.effectiveType ?? '');
}

/**
 * Warm the chunk for a nav destination on hover/focus. Best effort: a failed
 * prefetch is ignored and the route's own Suspense load retries on navigation.
 */
// eslint-disable-next-line react-refresh/only-export-components
export function prefetchRoute(to: string): void {
  if (!prefetchAllowed()) return;
  const pathname = to.split(/[?#]/)[0];
  for (const [pattern, load] of Object.entries(routeLoaders)) {
    if (matchPath(pattern, pathname)) {
      void load().catch(() => undefined);
      return;
    }
  }
}

const lazyNamed = <K extends string>(load: () => Promise<Record<K, ComponentType>>, name: K) =>
  lazy(() => load().then((m) => ({ default: m[name] })));

const AppShell = lazyNamed(() => import('@/components/layout/AppShell'), 'AppShell');
const SignInScreen = lazyNamed(routeLoaders['/sign-in'], 'SignInScreen');
const SignUpScreen = lazyNamed(routeLoaders['/sign-up'], 'SignUpScreen');
const ClinicianDashboardScreen = lazyNamed(routeLoaders['/clinician'], 'ClinicianDashboardScreen');
const ProtocolDetailScreen = lazyNamed(routeLoaders['/protocols/:id'], 'ProtocolDetailScreen');
const RecoveryTwinScreen = lazyNamed(routeLoaders['/twin'], 'RecoveryTwinScreen');
const FollowUpScreen = lazyNamed(routeLoaders['/follow-up'], 'FollowUpScreen');
const AuthScreen = lazyNamed(routeLoaders['/demo'], 'AuthScreen');
const CameraSetupScreen = lazyNamed(routeLoaders['/setup'], 'CameraSetupScreen');
const LiveSessionScreen = lazyNamed(routeLoaders['/sessions/:id/live'], 'LiveSessionScreen');
const PatientHomeScreen = lazyNamed(routeLoaders['/home'], 'PatientHomeScreen');
const SessionResultScreen = lazyNamed(routeLoaders['/sessions/:id/result'], 'SessionResultScreen');
const SettingsScreen = lazyNamed(routeLoaders['/settings'], 'SettingsScreen');

const NotificationsScreen = lazyNamed(routeLoaders['/notifications'], 'NotificationsScreen');
const ForgotPasswordScreen = lazyNamed(routeLoaders['/forgot-password'], 'ForgotPasswordScreen');
const ResetPasswordScreen = lazyNamed(routeLoaders['/reset-password'], 'ResetPasswordScreen');

/** Suspense per page so the shell (nav, header) paints while a screen chunk loads. */
const page = (Screen: ComponentType) => (
  <Suspense fallback={<PageFallback />}>
    <Screen />
  </Suspense>
);

/** One page-shaped fallback shared by every lazy route. */
function PageFallback() {
  return (
    <div role="status" aria-busy="true" aria-label="Loading page" className="w-full space-y-6">
      <Skeleton className="h-10 w-1/3" />
      <Skeleton className="h-4 w-2/3" />
      <div className="grid gap-4 md:grid-cols-3">
        <Skeleton className="h-40" />
        <Skeleton className="h-40" />
        <Skeleton className="h-40" />
      </div>
      <Skeleton className="h-64 w-full" />
    </div>
  );
}

/**
 * Public journey: landing -> sign in / sign up -> existing app screens.
 * Auth is a UI gate only, never authorization.
 */
export function AppRoutes() {
  return (
    <>
      <SessionWatcher />
      <Routes>
        <Route path="/" element={<LandingPage />} />
        <Route path="/sign-in" element={page(SignInScreen)} />
        <Route path="/sign-up" element={page(SignUpScreen)} />
        <Route path="/forgot-password" element={page(ForgotPasswordScreen)} />
        <Route path="/reset-password" element={page(ResetPasswordScreen)} />
        <Route path="/demo" element={page(AuthScreen)} />

        <Route element={<RequireSession />}>
          {/* The shell itself is a lazy chunk, so public pages never download
              the nav, topbar, dialogs or motion. */}
          <Route
            element={
              <Suspense fallback={<PageFallback />}>
                <AppShell />
              </Suspense>
            }
          >
            <Route path="/home" element={page(PatientHomeScreen)} />
            <Route path="/protocols/:id" element={page(ProtocolDetailScreen)} />
            <Route path="/setup" element={page(CameraSetupScreen)} />
            <Route path="/sessions/:id/live" element={page(LiveSessionScreen)} />
            <Route path="/sessions/:id/result" element={page(SessionResultScreen)} />
            <Route path="/clinician" element={page(ClinicianDashboardScreen)} />
            <Route path="/follow-up" element={page(FollowUpScreen)} />
            <Route path="/follow-up/:patientId" element={page(FollowUpScreen)} />
            <Route path="/twin" element={page(RecoveryTwinScreen)} />
            <Route path="/notifications" element={page(NotificationsScreen)} />
            <Route path="/settings" element={page(SettingsScreen)} />
          </Route>
        </Route>

        <Route path="*" element={<LandingPage />} />
      </Routes>
    </>
  );
}
