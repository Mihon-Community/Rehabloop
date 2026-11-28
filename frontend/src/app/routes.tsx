import { Suspense, lazy, type ComponentType } from 'react';
import { Route, Routes } from 'react-router-dom';
import { Skeleton } from '@/components/ui/skeleton';
import { AppShell } from '@/components/layout/AppShell';
import { SignInScreen } from '@/features/auth/SignInScreen';
import { SignUpScreen } from '@/features/auth/SignUpScreen';
import { LandingPage } from '@/features/landing/LandingPage';
import { RequireSession } from './RequireSession';
import { SessionWatcher } from './SessionWatcher';

const lazyNamed = <K extends string>(load: () => Promise<Record<K, ComponentType>>, name: K) =>
  lazy(() => load().then((m) => ({ default: m[name] })));

const ClinicianDashboardScreen = lazyNamed(
  () => import('../features/protocols/ClinicianDashboardScreen'),
  'ClinicianDashboardScreen',
);
const ProtocolDetailScreen = lazyNamed(
  () => import('../features/protocols/ProtocolDetailScreen'),
  'ProtocolDetailScreen',
);
const RecoveryTwinScreen = lazyNamed(
  () => import('../features/recovery-twin/RecoveryTwinScreen'),
  'RecoveryTwinScreen',
);
const FollowUpScreen = lazyNamed(
  () => import('../features/follow-up/FollowUpScreen'),
  'FollowUpScreen',
);
const AuthScreen = lazyNamed(() => import('../features/sessions/AuthScreen'), 'AuthScreen');
const CameraSetupScreen = lazyNamed(
  () => import('../features/sessions/CameraSetupScreen'),
  'CameraSetupScreen',
);
const LiveSessionScreen = lazyNamed(
  () => import('../features/sessions/LiveSessionScreen'),
  'LiveSessionScreen',
);
const PatientHomeScreen = lazyNamed(
  () => import('../features/sessions/PatientHomeScreen'),
  'PatientHomeScreen',
);
const LatestSessionResult = lazyNamed(
  () => import('../features/sessions/LatestSessionResult'),
  'LatestSessionResult',
);
const PatientOnly = lazyNamed(() => import('../features/sessions/PatientOnly'), 'PatientOnly');
const SessionResultScreen = lazyNamed(
  () => import('../features/sessions/SessionResultScreen'),
  'SessionResultScreen',
);
const SettingsScreen = lazyNamed(
  () => import('../features/settings/SettingsScreen'),
  'SettingsScreen',
);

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
        <Route path="/sign-in" element={<SignInScreen />} />
        <Route path="/sign-up" element={<SignUpScreen />} />
        <Route path="/demo" element={page(AuthScreen)} />

        <Route element={<RequireSession />}>
          <Route element={<AppShell />}>
            {/* These screens call patient-only endpoints; a signed-in
                clinician is pointed to the dashboard instead. */}
            <Route element={page(PatientOnly)}>
              <Route path="/home" element={page(PatientHomeScreen)} />
              <Route path="/protocols/:id" element={page(ProtocolDetailScreen)} />
              <Route path="/setup" element={page(CameraSetupScreen)} />
            </Route>
            <Route path="/sessions/:id/live" element={page(LiveSessionScreen)} />
            {/* Static segment, so it ranks above `:id` for links that cannot
                know the latest session id (the command palette). */}
            <Route path="/sessions/latest/result" element={page(LatestSessionResult)} />
            <Route path="/sessions/:id/result" element={page(SessionResultScreen)} />
            <Route path="/clinician" element={page(ClinicianDashboardScreen)} />
            <Route path="/follow-up" element={page(FollowUpScreen)} />
            <Route path="/follow-up/:patientId" element={page(FollowUpScreen)} />
            <Route path="/twin" element={page(RecoveryTwinScreen)} />
            <Route path="/settings" element={page(SettingsScreen)} />
          </Route>
        </Route>

        <Route path="*" element={<LandingPage />} />
      </Routes>
    </>
  );
}
