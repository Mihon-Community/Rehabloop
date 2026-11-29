import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { PageHeader } from '@/components/PageHeader';
import { PageSection } from '@/components/PageSection';
import { SimulatedBadge } from '@/components/SimulatedBadge';
import { StateMessage } from '@/components/StateMessage';
import { StatusPill } from '@/components/StatusPill';
import { Alert, AlertDescription, AlertTitle, Badge, Button, Card } from '@/components/base';
import { Skeleton } from '@/components/ui/skeleton';
import { CalendarClock, ClipboardCheck, Info, RotateCcw } from '@/components/icon';
import {
  demoPatients,
  loadAssignedPatients,
  loadProgress,
  loadSession,
  loadSessions,
  loadSummary,
} from '@/lib/data';
import { formatSessionDate } from '@/lib/format';
import { demoSessionDetail } from '@/lib/mocks/fixtures';
import { useAsync } from '@/lib/useAsync';
import type { AssignedPatient, SessionDetail, SessionRecord, SummaryComparison } from '@/types';
import { ComparisonSection, type ComparisonLoad } from './ComparisonSection';
import { latestCompleted } from './comparison';
import { ReviewRecordActions } from './ReviewRecordActions';

type LatestState =
  | { phase: 'idle' }
  | { phase: 'loading' }
  | {
      phase: 'ready';
      session: SessionDetail;
      comparison: SummaryComparison | null | undefined;
      source: 'live' | 'simulated';
      summaryPersisted?: boolean;
    }
  | { phase: 'error' };

/** Newest first when dated; undated records keep the order the server gave. */
function newestFirst(sessions: SessionRecord[]): SessionRecord[] {
  const time = (s: SessionRecord) => (s.started_at ? Date.parse(s.started_at) : Number.NaN);
  return [...sessions].sort((a, b) => {
    const [ta, tb] = [time(a), time(b)];
    if (Number.isNaN(ta) || Number.isNaN(tb)) return 0;
    return tb - ta;
  });
}

/**
 * Follow-up record: the patient's (or, for a clinician, a selected patient's)
 * dated session history, plus the backend-selected comparison for the latest
 * completed session. No appointment, discharge or messaging features — it only
 * presents the session records RehabLoop already stores.
 */
export function FollowUpScreen() {
  const { patientId } = useParams();
  const history = useAsync(
    () => (patientId ? loadProgress(patientId) : loadSessions()),
    [patientId],
  );
  // Banner name only: the clinician's own assignment list (labelled demo list in
  // demo mode). Access to the record itself is still decided by the server.
  const assigned = useAsync<AssignedPatient[]>(
    () => (patientId ? loadAssignedPatients() : Promise.resolve({ data: [], source: 'simulated' })),
    [patientId],
  );
  const [latest, setLatest] = useState<LatestState>({ phase: 'idle' });

  const sessions = history.status === 'ready' ? newestFirst(history.data ?? []) : [];
  const source = history.source ?? 'simulated';
  const target = history.status === 'ready' ? latestCompleted(sessions) : undefined;
  const demoPatient = patientId ? demoPatients.find((p) => p.id === patientId) : undefined;
  const assignedName = patientId
    ? assigned.data?.find((p) => p.patient_id === patientId)?.display_name
    : undefined;
  const bannerName = assignedName ?? demoPatient?.display_name ?? 'Patient record';

  useEffect(() => {
    if (!target) {
      setLatest({ phase: 'idle' });
      return undefined;
    }
    // Demo history only has one fixture record with a full detail and a synthetic
    // earlier session; any other demo record has nothing real to open.
    if (source === 'simulated' && target.id !== demoSessionDetail.session_id) {
      setLatest({ phase: 'idle' });
      return undefined;
    }
    let cancelled = false;
    setLatest({ phase: 'loading' });
    loadSession(target.id)
      .then(async (detail) => {
        const summary = await loadSummary(detail.data);
        if (cancelled) return;
        setLatest({
          phase: 'ready',
          session: detail.data,
          comparison: summary.data.comparison,
          source:
            detail.source === 'simulated' || summary.source === 'simulated' ? 'simulated' : 'live',
          summaryPersisted: summary.data.persisted,
        });
      })
      .catch(() => {
        if (!cancelled) setLatest({ phase: 'error' });
      });
    return () => {
      cancelled = true;
    };
  }, [target?.id, source]); // eslint-disable-line react-hooks/exhaustive-deps

  const load: ComparisonLoad =
    latest.phase === 'ready' ? 'ready' : latest.phase === 'error' ? 'error' : 'loading';

  return (
    <div className="screen-stack">
      <PageHeader
        eyebrow={patientId ? 'Clinician review' : 'Patient workspace'}
        title="Follow-up record"
        description="Your video sessions in date order, with the latest one set beside the previous video on the same protocol. These are recorded measurements for your physiotherapist to review."
        icon={<CalendarClock className="size-5" aria-hidden="true" />}
        badge={<SimulatedBadge source={source} />}
      />

      <Alert variant="info" icon={<Info className="size-5" />}>
        <AlertTitle>What this record is</AlertTitle>
        <AlertDescription>
          A dated list of the sessions RehabLoop recorded and a side-by-side of recorded values. It
          is not a discharge record, an appointment or a clinical progress note, and it does not say
          whether anything has improved. Your physiotherapist interprets it with your full clinical
          context.
        </AlertDescription>
      </Alert>

      {patientId ? (
        <div className="patient-banner">
          <span className="patient-banner-name">{bannerName}</span>
          <Badge variant="record">{patientId}</Badge>
          <span className="patient-banner-field">
            Access to a real record is decided by the server, not by this page.
          </span>
        </div>
      ) : null}

      {history.status === 'loading' ? (
        <>
          <StateMessage kind="loading" title="Loading session history…" />
          <div className="grid gap-2" aria-hidden="true">
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
          </div>
        </>
      ) : null}

      {history.status === 'error' ? (
        <StateMessage
          kind="error"
          title="Could not load session history"
          action={
            <Button variant="outline" size="sm" onClick={history.reload}>
              <RotateCcw aria-hidden="true" />
              Retry
            </Button>
          }
        >
          {history.error}
        </StateMessage>
      ) : null}

      {history.status === 'ready' && sessions.length === 0 ? (
        <StateMessage kind="empty" title="No sessions recorded yet">
          Complete a video session on your assigned protocol and it will appear here.
        </StateMessage>
      ) : null}

      {history.status === 'ready' && sessions.length > 0 && !target ? (
        <StateMessage kind="empty" title="No completed, dated session to compare">
          A comparison needs a completed session with a recorded start date. The sessions below are
          listed as the server returned them.
        </StateMessage>
      ) : null}

      {history.status === 'ready' && target && latest.phase !== 'idle' ? (
        <PageSection
          kicker="Latest comparison"
          title="Newest session beside the previous one"
          lead="Recorded values from two videos on the same protocol version."
        >
          <ComparisonSection
            current={
              latest.phase === 'ready'
                ? latest.session
                : {
                    session_id: target.id,
                    protocol_id: target.protocol_id,
                    protocol_version: target.protocol_version,
                    started_at: target.started_at,
                    metrics: {} as SessionDetail['metrics'],
                    quality_flags: target.quality_flags,
                  }
            }
            comparison={latest.phase === 'ready' ? latest.comparison : null}
            load={load}
            source={latest.phase === 'ready' ? latest.source : source}
            summaryPersisted={latest.phase === 'ready' ? latest.summaryPersisted : undefined}
            headingId="follow-up-comparison-heading"
          />
        </PageSection>
      ) : null}

      {history.status === 'ready' && target ? (
        <ReviewRecordActions key={target.id} sessionId={target.id} startedAt={target.started_at} />
      ) : null}

      {history.status === 'ready' && target && latest.phase === 'idle' ? (
        <StateMessage kind="empty" title="No comparison is available for this demo record">
          Only the main demonstration record has a synthetic earlier session to compare with.
        </StateMessage>
      ) : null}

      {history.status === 'ready' && sessions.length > 0 ? (
        <PageSection
          band
          kicker="History"
          title="Every recorded session"
          lead="Dated sessions in order, with their quality flags."
        >
          {history.status === 'ready' && sessions.length > 0 ? (
            <Card surface="paper" role="region" aria-labelledby="follow-up-history-heading">
              <div className="card-chart-head flex-wrap">
                <span className="icon-chip" aria-hidden="true">
                  <ClipboardCheck className="size-4" />
                </span>
                <div className="min-w-0">
                  <h2 id="follow-up-history-heading" className="card-chart-title">
                    Session history
                  </h2>
                  <p className="card-chart-meta">
                    {sessions.length} recorded session{sessions.length === 1 ? '' : 's'}, newest
                    first when dated. Stored values only.
                  </p>
                </div>
              </div>
              <div className="overflow-x-auto">
                <table className="data-table">
                  <caption>
                    Recorded sessions. Repetitions are counts; usable frames is the percentage of
                    sampled frames that passed the quality checks.
                  </caption>
                  <thead>
                    <tr>
                      <th scope="col">Video date</th>
                      <th scope="col">Protocol version</th>
                      <th scope="col">Status</th>
                      <th scope="col">Completed repetitions</th>
                      <th scope="col">Usable frames</th>
                      <th scope="col">Quality flags</th>
                      <th scope="col">Record</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sessions.map((session) => (
                      <tr key={session.id}>
                        <th scope="row" className="whitespace-nowrap">
                          {formatSessionDate(session.started_at)}
                        </th>
                        <td>{session.protocol_version}</td>
                        <td>
                          <StatusPill tone={session.status === 'completed' ? 'good' : 'neutral'}>
                            {session.status}
                          </StatusPill>
                        </td>
                        <td>{session.completed_reps ?? 'Not recorded'}</td>
                        <td>
                          {session.usable_frame_pct != null
                            ? `${session.usable_frame_pct}%`
                            : 'Not recorded'}
                        </td>
                        <td>
                          {session.quality_flags.length ? (
                            <span className="flag-chips">
                              {session.quality_flags.map((flag) => (
                                <span key={flag} className="flag-chip">
                                  {flag}
                                </span>
                              ))}
                            </span>
                          ) : (
                            <span className="meta">None recorded</span>
                          )}
                        </td>
                        <td>
                          <Link to={`/sessions/${session.id}/result`}>Open result</Link>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          ) : null}
        </PageSection>
      ) : null}
    </div>
  );
}
