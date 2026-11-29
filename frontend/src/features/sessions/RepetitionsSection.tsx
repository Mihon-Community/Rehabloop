import { SimulatedBadge } from '../../components/SimulatedBadge';
import { StateMessage } from '../../components/StateMessage';
import { Button } from '../../components/base';
import { Repeat } from '@/components/icon';
import { isUuid, loadRepEvents } from '../../lib/data';
import { useAsync } from '../../lib/useAsync';
import type { SessionStatus } from '../../types';

const NOT_AVAILABLE = 'not available';

/** Frame-clock milliseconds as seconds, one decimal; a missing value stays missing. */
function repSeconds(ms: number | null): string {
  return ms === null || !Number.isFinite(ms) ? NOT_AVAILABLE : (ms / 1000).toFixed(1);
}

/** Stored angles are already rounded to 0.1°; printed at that precision, never recomputed. */
function repAngle(value: number | null): string {
  return value === null || !Number.isFinite(value) ? NOT_AVAILABLE : `${value.toFixed(1)}°`;
}

/** Why a session has no stored repetition events, in plain terms. */
function emptyReason(sessionId: string, status: SessionStatus, flags: string[]): string {
  if (!isUuid(sessionId)) {
    return 'This is a demonstration session that was never stored, so it has no repetition events.';
  }
  if (status !== 'completed') {
    return 'Repetition events are stored only when a session is completed.';
  }
  if (flags.includes('REP_EVENTS_NOT_STORED')) {
    return 'Per-repetition events could not be stored for this session. The totals above are unaffected.';
  }
  return 'No counted repetitions were stored for this session.';
}

interface Props {
  sessionId: string;
  status: SessionStatus;
  qualityFlags: string[];
}

/** Stored per-repetition events (GET /sessions/{id}/rep-events), in repetition order. */
export function RepetitionsSection({ sessionId, status, qualityFlags }: Props) {
  const reps = useAsync(() => loadRepEvents(sessionId), [sessionId]);
  const events = reps.data ?? [];

  return (
    <section className="card" aria-labelledby="repetitions-heading">
      <div className="card-chart-head">
        <span className="icon-chip" aria-hidden="true">
          <Repeat className="size-4" />
        </span>
        <div className="min-w-0">
          <h2 id="repetitions-heading" className="card-chart-title">
            Repetitions
          </h2>
          <p className="card-chart-meta">
            Each counted repetition as stored. Angles are rounded projected 2D estimates from a
            single camera view, not clinical measurements.
          </p>
        </div>
        {reps.status === 'ready' ? <SimulatedBadge source={reps.source ?? 'simulated'} /> : null}
      </div>

      {reps.status === 'loading' ? (
        <StateMessage kind="loading" title="Loading stored repetitions…" />
      ) : null}
      {reps.status === 'error' ? (
        <StateMessage
          kind="error"
          title="Repetitions could not be loaded"
          action={
            <Button variant="outline" size="sm" onClick={reps.reload}>
              Retry
            </Button>
          }
        >
          {reps.error} The stored totals above are unaffected.
        </StateMessage>
      ) : null}
      {reps.status === 'ready' && events.length === 0 ? (
        <StateMessage kind="empty" title="No repetitions to list">
          {emptyReason(sessionId, status, qualityFlags)}
        </StateMessage>
      ) : null}
      {reps.status === 'ready' && events.length > 0 ? (
        <div className="overflow-x-auto">
          <table className="data-table">
            <caption>
              {events.length} counted {events.length === 1 ? 'repetition' : 'repetitions'}. Times
              are seconds on the session&rsquo;s frame clock; angles are rounded 2D estimates from a
              single camera view.
            </caption>
            <thead>
              <tr>
                <th scope="col">Repetition</th>
                <th scope="col">Start → end (s)</th>
                <th scope="col">Projected angle range estimate</th>
              </tr>
            </thead>
            <tbody>
              {events.map((event) => (
                <tr key={event.rep_index}>
                  <td>{event.rep_index}</td>
                  <td>
                    {repSeconds(event.start_ms)} → {repSeconds(event.end_ms)}
                  </td>
                  <td>
                    {repAngle(event.projected_angle_min_deg)} –{' '}
                    {repAngle(event.projected_angle_max_deg)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </section>
  );
}
