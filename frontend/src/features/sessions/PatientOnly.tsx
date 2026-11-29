import { Link, Outlet } from 'react-router-dom';
import { StateMessage } from '../../components/StateMessage';
import { Button } from '../../components/base';
import { useSessionLinks } from './sessionLinks';

/**
 * Presentation-only guard for screens that call patient-only endpoints
 * (`/protocols/me`). A signed-in clinician would otherwise get the backend's
 * raw "Patient role required" refusal; this explains where to go instead. It
 * authorises nothing — the backend still refuses the request — and never
 * blocks demo mode.
 */
export function PatientOnly() {
  const links = useSessionLinks();

  if (links.mode === 'checking') {
    return <StateMessage kind="loading" title="Checking your account…" />;
  }
  if (links.mode === 'live' && links.role && links.role !== 'patient') {
    return (
      <section className="card" aria-labelledby="patient-only-heading">
        <h1 id="patient-only-heading" className="font-display">
          This page is for patients
        </h1>
        <StateMessage
          kind="empty"
          title={
            links.role === 'clinician'
              ? 'You are signed in with a clinician account'
              : 'You are not signed in with a patient account'
          }
          action={
            links.role === 'clinician' ? (
              <Button asChild>
                <Link to="/clinician">Open the clinician dashboard</Link>
              </Button>
            ) : undefined
          }
        >
          This screen shows a patient&rsquo;s own assigned protocol and sessions.
          {links.role === 'clinician'
            ? ' Patient records you are assigned to are on the clinician dashboard.'
            : ''}
        </StateMessage>
      </section>
    );
  }
  return <Outlet />;
}
