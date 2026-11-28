import { Link } from 'react-router-dom';
import { SimulatedBadge } from '../../components/SimulatedBadge';
import { StateMessage } from '../../components/StateMessage';
import { StatusPill } from '../../components/StatusPill';
import { loadSharedRecords } from '../../lib/data';
import { formatSessionDate } from '../../lib/format';
import { useAsync } from '../../lib/useAsync';
import { FileText } from '@/components/icon';
import { Badge, Button, Card } from '@/components/base';

/**
 * Session records patients chose to share with this clinician. A share points
 * at a session the clinician can already read through the assignment; "New"
 * only means it has not been opened yet, never anything about the measurements.
 */
export function SharedRecordsPanel() {
  const shared = useAsync(() => loadSharedRecords(), []);
  const records = shared.status === 'ready' ? (shared.data ?? []) : [];
  const unviewed = records.filter((record) => !record.viewed_at).length;

  return (
    <Card role="region" aria-labelledby="shared-records-heading">
      <div className="card-chart-head flex-wrap">
        <span className="icon-chip" aria-hidden="true">
          <FileText className="size-4" />
        </span>
        <div className="min-w-0">
          <h2 id="shared-records-heading" className="card-chart-title">
            Shared with you
          </h2>
          <p className="card-chart-meta">
            Session records your assigned patients shared for review, newest first.
          </p>
        </div>
        {shared.status === 'ready' ? (
          <>
            {unviewed ? <Badge variant="secondary">{unviewed} new</Badge> : null}
            <SimulatedBadge source={shared.source ?? 'simulated'} />
          </>
        ) : null}
      </div>
      {shared.status === 'loading' ? (
        <StateMessage kind="loading" title="Loading shared records…" />
      ) : null}
      {shared.status === 'error' ? (
        <StateMessage
          kind="error"
          title="Could not load shared records"
          action={
            <Button variant="outline" size="sm" type="button" onClick={shared.reload}>
              Retry
            </Button>
          }
        />
      ) : null}
      {shared.status === 'ready' && records.length === 0 ? (
        <StateMessage kind="empty" title="No shared records yet">
          {shared.source === 'simulated'
            ? 'Demo mode: sign in with a clinician account to see records patients share.'
            : 'When a patient shares a session record with you, it appears here.'}
        </StateMessage>
      ) : null}
      {records.length > 0 ? (
        <div className="overflow-x-auto">
          <table className="data-table">
            <thead>
              <tr>
                <th scope="col">Patient</th>
                <th scope="col">Session video</th>
                <th scope="col">Shared</th>
                <th scope="col">Status</th>
                <th scope="col">
                  <span className="sr-only">Open</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {records.map((record) => (
                <tr key={`${record.session_id}-${record.shared_at}`}>
                  <td>{record.patient_display_name ?? 'Name not recorded'}</td>
                  <td>
                    {record.session_started_at
                      ? formatSessionDate(record.session_started_at)
                      : 'Not recorded'}
                  </td>
                  <td>{formatSessionDate(record.shared_at)}</td>
                  <td>
                    <StatusPill tone="neutral">{record.viewed_at ? 'Opened' : 'New'}</StatusPill>
                  </td>
                  <td>
                    <Link to={`/sessions/${record.session_id}/result`}>
                      Open record
                      <span className="sr-only">
                        {' '}
                        for {record.patient_display_name ?? 'this patient'}
                      </span>
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </Card>
  );
}
