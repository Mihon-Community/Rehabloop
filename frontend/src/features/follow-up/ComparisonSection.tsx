import { SimulatedBadge } from '@/components/SimulatedBadge';
import { StateMessage } from '@/components/StateMessage';
import { StatusPill } from '@/components/StatusPill';
import { Badge } from '@/components/base';
import { ArrowLeftRight } from '@/components/icon';
import { formatSessionDate } from '@/lib/format';
import type { DataSource, SessionSummary, SummaryComparison } from '@/types';
import { buildComparison } from './comparison';

export type ComparisonLoad = 'loading' | 'ready' | 'error';

interface Props {
  current: Pick<
    SessionSummary,
    'session_id' | 'protocol_id' | 'protocol_version' | 'metrics' | 'quality_flags'
  > & { started_at?: string | null; persisted?: boolean };
  comparison: SummaryComparison | null | undefined;
  load: ComparisonLoad;
  source: DataSource;
  /** The summary response's own persisted flag, when it reported one. */
  summaryPersisted?: boolean;
  /** Heading id, so a screen can label the region itself. */
  headingId?: string;
}

/**
 * Session-to-session measurement comparison (docs/post_discharge_follow_up_frontend.md).
 *
 * A semantic table of recorded values, each with its date and unit. No
 * calculated change, no arrows, no good/bad wording and no colour carrying
 * meaning. A missing earlier session, or a comparison that failed to load, is a
 * neutral state that never hides the current record.
 */
export function ComparisonSection({
  current,
  comparison,
  load,
  source,
  summaryPersisted,
  headingId = 'comparison-heading',
}: Props) {
  const view = load === 'ready' ? buildComparison(current, comparison) : null;
  const currentDate = formatSessionDate(current.started_at);

  return (
    <section className="card" aria-labelledby={headingId}>
      <div className="card-chart-head flex-wrap">
        <span className="icon-chip" aria-hidden="true">
          <ArrowLeftRight className="size-4" />
        </span>
        <div className="min-w-0">
          <p className="section-kicker mb-0">Follow-up record</p>
          <h2 id={headingId} className="card-chart-title">
            Session-to-session measurement comparison
          </h2>
          <p className="card-chart-meta">
            Recorded values from two video sessions on the same protocol, for the physiotherapist to
            review.
          </p>
        </div>
        <SimulatedBadge source={source} />
      </div>

      {/* Session context first, as a record header: which session, which
          protocol version, and whether the record is stored or simulated. */}
      <dl className="detail-list detail-list-plain mb-4">
        <dt>Current video</dt>
        <dd>
          {currentDate} <Badge variant="record">{current.session_id}</Badge>
        </dd>
        <dt>Protocol</dt>
        <dd>
          <Badge variant="record">{current.protocol_id}</Badge> version {current.protocol_version}
        </dd>
        <dt>Record storage</dt>
        <dd>
          {source === 'simulated' ? (
            <StatusPill tone="neutral">Demonstration data — nothing was saved</StatusPill>
          ) : current.persisted === true ? (
            <StatusPill tone="good">Saved to the database</StatusPill>
          ) : current.persisted === false ? (
            <StatusPill tone="warn">Not saved — held in temporary memory</StatusPill>
          ) : (
            <StatusPill tone="neutral">Storage status was not reported</StatusPill>
          )}
        </dd>
      </dl>

      {load === 'loading' ? (
        <StateMessage kind="loading" title="Looking for an earlier session…">
          The current record above is already complete; this only adds the earlier one if there is
          one.
        </StateMessage>
      ) : null}

      {load === 'error' ? (
        <StateMessage kind="error" title="The comparison could not be loaded">
          The current session’s measurements are unaffected. Try again later.
        </StateMessage>
      ) : null}

      {view?.kind === 'none' ? (
        <StateMessage kind="empty" title="No earlier session to compare with">
          There is no earlier completed session on this protocol, so only the current session is
          shown. Sessions on a different protocol or protocol version are never compared, because
          their settings can differ.
        </StateMessage>
      ) : null}

      {view?.kind === 'incomparable' ? (
        <StateMessage kind="empty" title="Not comparable">
          {view.reason}
        </StateMessage>
      ) : null}

      {view?.kind === 'ready' ? (
        <>
          <div className="overflow-x-auto">
            <table className="data-table">
              <caption>
                Recorded values from the current video and the previous video on this protocol.
                Angles are rounded 2D projected estimates from one camera view. No change is
                calculated.
              </caption>
              <thead>
                <tr>
                  <th scope="col">Measure</th>
                  <th scope="col">Current video ({currentDate})</th>
                  <th scope="col">Previous video ({formatSessionDate(view.previousStartedAt)})</th>
                  <th scope="col">Quality / context</th>
                </tr>
              </thead>
              <tbody>
                {view.rows.map((row) => (
                  <tr key={row.id}>
                    <th scope="row">{row.measure}</th>
                    <td>{row.current}</td>
                    <td>{row.previous}</td>
                    <td>{row.context}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="meta">
            Previous video: <Badge variant="record">{view.previousSessionId}</Badge> — selected by
            the backend as the latest earlier completed session on the same protocol version.
          </p>
          {summaryPersisted === false ? (
            <p className="meta">This comparison was generated for this view and was not saved.</p>
          ) : null}
        </>
      ) : null}

      <p className="meta">
        This is a recorded video-session comparison for the physiotherapist to interpret alongside
        the patient’s full clinical context. It does not diagnose, judge recovery or recommend
        treatment.
      </p>
    </section>
  );
}
