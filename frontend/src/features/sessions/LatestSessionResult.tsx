import { Link, Navigate } from 'react-router-dom';
import { StateMessage } from '../../components/StateMessage';
import { Button } from '../../components/base';
import { latestResultSessionId, useSessionLinks } from './sessionLinks';

/**
 * `/sessions/latest/result`: opens the signed-in patient's newest completed
 * session, the labelled fixture only in demo mode, and otherwise says plainly
 * that there is nothing to open rather than showing demonstration data.
 */
export function LatestSessionResult() {
  const links = useSessionLinks();
  const id = latestResultSessionId(links);

  if (links.mode === 'checking') {
    return <StateMessage kind="loading" title="Finding your latest session…" />;
  }
  if (id) return <Navigate to={`/sessions/${id}/result`} replace />;

  const patient = links.role === undefined || links.role === 'patient';
  return (
    <section className="card" aria-labelledby="latest-result-heading">
      <h1 id="latest-result-heading" className="font-display">
        Session result
      </h1>
      {patient ? (
        <StateMessage
          kind="empty"
          title="No completed session yet"
          action={
            <Button asChild>
              <Link to="/setup">Go to Camera Setup</Link>
            </Button>
          }
        >
          A result appears here once a session has been recorded and ended. No demonstration data is
          shown for a signed-in account.
        </StateMessage>
      ) : (
        <StateMessage
          kind="empty"
          title="Session results open from a patient record"
          action={
            <Button asChild>
              <Link to="/clinician">Open the clinician dashboard</Link>
            </Button>
          }
        >
          This shortcut opens a patient&rsquo;s own latest session. Results for patients assigned to
          you are reached from the clinician dashboard and follow-up record.
        </StateMessage>
      )}
    </section>
  );
}
