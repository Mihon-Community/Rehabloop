import { Suspense, lazy, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { toast } from 'sonner';
import { MetricCard } from '../../components/MetricCard';
import { PageSection } from '../../components/PageSection';
import { SimulatedBadge } from '../../components/SimulatedBadge';
import { StateMessage } from '../../components/StateMessage';
import { StatusPill } from '../../components/StatusPill';
import { api, ApiError } from '../../lib/api';
import { ComparisonSection } from '../follow-up/ComparisonSection';
import { isUuid, loadSession, loadSummary, type SummaryResult } from '../../lib/data';
import { useAsync } from '../../lib/useAsync';
import type { SessionBaseline, SessionDetail } from '../../types';
import { RepetitionsSection } from './RepetitionsSection';
import { SessionRecordActions } from './SessionRecordActions';
import { DEMO_SESSION_ID, useSessionLinks } from './sessionLinks';
import {
  ArrowLeftRight,
  ArrowRight,
  Box,
  CheckCircle2,
  ClipboardCheck,
  Gauge,
  ListChecks,
  MessageCircle,
  Repeat,
  TableProperties,
  Timer,
  Video,
} from '@/components/icon';
import { Alert, AlertDescription, AlertTitle, Badge, Button, Card } from '@/components/base';

const ReplayAvatar = lazy(() => import('../movement-replay/ReplayAvatar'));

type SummaryState =
  | { phase: 'loading' }
  | { phase: 'ready'; result: SummaryResult }
  | { phase: 'error'; message: string };

function metricValue(value: number | null | undefined): number | string {
  return value ?? 'Not recorded';
}

function summaryErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 409) {
      return 'This session was never completed, so there are no final measurements to explain. Record and finish a session first.';
    }
    return error.body.detail ?? `The summary request failed (${error.status}).`;
  }
  return 'The summary request could not be completed.';
}

/** What the backend says about whether a record outlives the server process. */
function storageLabel(session: SessionDetail): { tone: 'good' | 'warn' | 'neutral'; text: string } {
  if (session.simulated) {
    return { tone: 'neutral', text: 'Demonstration data — nothing was saved' };
  }
  if (session.persisted === true) return { tone: 'good', text: 'Saved to the database' };
  if (session.persisted === false) {
    return { tone: 'warn', text: 'Not saved — held in temporary memory and may be lost on reload' };
  }
  return { tone: 'neutral', text: 'Storage status was not reported' };
}

/**
 * Baseline table rows, in the backend's order and wording (session_baseline.py).
 * Labels are display text only; the values come from the structured field.
 */
const BASELINE_ROWS: ReadonlyArray<{
  key: keyof SessionBaseline['metrics'];
  label: (joint: string) => string;
  unit: string;
}> = [
  { key: 'completed_reps', label: () => 'Repetitions counted', unit: '' },
  { key: 'target_reps', label: () => 'Target repetitions', unit: '' },
  {
    key: 'projected_angle_min_deg',
    label: (joint) => `Lowest projected ${joint} angle`,
    unit: ' degrees',
  },
  {
    key: 'projected_angle_max_deg',
    label: (joint) => `Highest projected ${joint} angle`,
    unit: ' degrees',
  },
  { key: 'usable_frame_pct', label: () => 'Frames that passed quality checks', unit: '%' },
  {
    key: 'median_rep_duration_seconds',
    label: () => 'Median time per repetition',
    unit: ' seconds',
  },
];

/** Mirror of the backend's baseline number formatting (integer, else one decimal). */
function baselineValue(value: number): string {
  const rounded = Math.round(value * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

/** Screen 6 — canonical stored numbers first, explanation beside them. */
export function SessionResultScreen() {
  const { id } = useParams();
  const sessionState = useAsync(() => loadSession(id ?? DEMO_SESSION_ID), [id]);
  const [summaryState, setSummaryState] = useState<SummaryState>({ phase: 'loading' });

  useEffect(() => {
    let cancelled = false;
    if (!sessionState.data) return;
    setSummaryState({ phase: 'loading' });
    loadSummary(sessionState.data as SessionDetail)
      .then((result) => {
        if (!cancelled) setSummaryState({ phase: 'ready', result });
      })
      .catch((error: unknown) => {
        if (!cancelled) setSummaryState({ phase: 'error', message: summaryErrorMessage(error) });
      });
    return () => {
      cancelled = true;
    };
  }, [sessionState.data]);

  const session = sessionState.data;
  const summary = summaryState.phase === 'ready' ? summaryState.result : null;
  const pattern = summary?.data.exercise_pattern ?? null;
  const baseline = summary?.data.baseline ?? null;
  // Backend baseline lines are contiguous from their anchor line; when the
  // structured table below renders they are dropped from the plain list.
  const baselineLineStart =
    baseline && summary
      ? summary.data.observed_values.findIndex((value) =>
          value.startsWith('Earlier comparable sessions recorded'),
        )
      : -1;

  const links = useSessionLinks();
  const [sharing, setSharing] = useState(false);
  const realSessionId = session && isUuid(session.session_id) ? session.session_id : undefined;
  const isClinician = links.mode === 'live' && links.role === 'clinician';

  // A clinician opening a shared record marks it viewed (first view only; a
  // record that was never shared is simply not marked).
  useEffect(() => {
    if (isClinician && realSessionId)
      void api.markShareViewed(realSessionId).catch(() => undefined);
  }, [isClinician, realSessionId]);

  async function shareRecord() {
    if (!realSessionId || links.mode !== 'live') {
      toast.info('Demo session — nothing was sent.', {
        description: 'Sign in with a patient account to share a recorded session.',
      });
      return;
    }
    if (session?.status !== 'completed') {
      toast.info('Finish the session before sharing it.');
      return;
    }
    setSharing(true);
    try {
      const result = await api.shareSession(realSessionId);
      const names = result.shared_with
        .map((clinician) => clinician.display_name ?? 'your assigned clinician')
        .join(', ');
      toast.success(`Shared with ${names}`, {
        description: result.persisted
          ? 'They can open it from the "Shared with you" list on their dashboard.'
          : 'Local demo storage: the share is held in memory only and was not saved.',
      });
    } catch (error) {
      toast.error('The record was not shared.', {
        description: error instanceof ApiError ? error.message : 'Please try again.',
      });
    } finally {
      setSharing(false);
    }
  }
  const isKnee = session?.exercise_type === 'knee_extension';
  const jointLabel = session?.measured_joint ?? (isKnee ? 'knee' : 'joint');
  const exerciseLabel = session?.exercise_type?.replace(/_/g, ' ') ?? 'Knee extension';
  const kneeMax = session?.metrics.projected_knee_angle_max_deg;
  const kneeMin = session?.metrics.projected_knee_angle_min_deg;
  const genericMax = session?.metrics.projected_angle_max_deg;
  const genericMin = session?.metrics.projected_angle_min_deg;
  // Knee sessions keep the historical keys; non-knee sessions use the generic
  // keys, which the backend omits for knee extension rather than zero-filling.
  const peakAngle = isKnee ? (kneeMax ?? genericMax) : (genericMax ?? kneeMax);
  const minAngle = isKnee ? (kneeMin ?? genericMin) : (genericMin ?? kneeMin);
  const baselineRows = baseline
    ? BASELINE_ROWS.flatMap(({ key, label, unit }) => {
        const metric = baseline.metrics[key];
        return metric ? [{ key, label: label(jointLabel), unit, metric }] : [];
      })
    : [];

  return (
    <div className="screen-stack">
      <section className="card" aria-labelledby="result-heading">
        <header className="mb-4 flex flex-wrap items-start gap-3">
          <span className="icon-chip icon-chip-lg mt-0.5" aria-hidden="true">
            <ClipboardCheck className="size-5" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="section-kicker">Capture pipeline · result</p>
            <div className="screen-title-row">
              <h1 id="result-heading">6. Session result</h1>
              {/* Only label what was actually shown: no badge while loading or on an error. */}
              {sessionState.status === 'ready' ? (
                <SimulatedBadge source={sessionState.source ?? 'simulated'} />
              ) : null}
            </div>
            <p className="screen-intro mb-0">
              The recorded numbers come first. The plain-language explanation sits beside them and
              never replaces them.
            </p>
          </div>
        </header>
        {sessionState.status === 'loading' ? (
          <StateMessage kind="loading" title="Loading session record…" />
        ) : null}
        {sessionState.status === 'error' ? (
          <StateMessage
            kind="error"
            title="Session could not be loaded"
            action={
              <Button variant="outline" size="sm" onClick={sessionState.reload}>
                Retry
              </Button>
            }
          >
            {sessionState.error}
          </StateMessage>
        ) : null}
        {sessionState.status === 'ready' && !session ? (
          <StateMessage kind="empty" title="No session available" />
        ) : null}
        {session ? (
          /* The record header a clinical screen carries: which session, which
             protocol version and which model produced these numbers, as
             labelled fields rather than one run of text. The identifiers are
             record badges so a transcribed reference reads as a reference. */
          <div className="patient-banner">
            <span className="patient-banner-name">Session record</span>
            <Badge variant="record">{session.session_id}</Badge>
            <span className="patient-banner-field">
              Protocol version <strong>{session.protocol_version}</strong>
            </span>
            <StatusPill tone={session.status === 'completed' ? 'good' : 'neutral'}>
              {session.status}
            </StatusPill>
            <span className="patient-banner-field">
              Exercise <strong>{exerciseLabel}</strong>
            </span>
            <span className="patient-banner-field">
              Measured joint <strong>{jointLabel}</strong>
            </span>
            <span className="patient-banner-field">
              Side <strong>{session.side ?? 'unknown'}</strong>
            </span>
            <span className="patient-banner-field">
              Model <Badge variant="record">{session.model_version}</Badge>
            </span>
            <span className="patient-banner-field">
              Keypoint mapping <Badge variant="record">{session.keypoint_mapping_version}</Badge>
            </span>
          </div>
        ) : null}
      </section>

      {session ? (
        <PageSection
          kicker="Recorded values"
          title="Session measurements"
          lead="These stored values are shown before any plain-language explanation. Angles are projected estimates from one camera view."
        >
          {/* The canonical numbers, on the ECG-paper surface reserved for panels
            whose subject is a measurement — and ahead of any explanation. */}
          <Card surface="paper">
            <div className="card-chart-head">
              <span className="icon-chip" aria-hidden="true">
                <Gauge className="size-4" />
              </span>
              <div className="min-w-0">
                <p className="section-kicker mb-0">Stored values, first</p>
                <h2 className="card-chart-title">Recorded measurements</h2>
                <p className="card-chart-meta">
                  These are the canonical stored values. All angles are projected {jointLabel}
                  angle estimates from one camera view, not validated anatomical measurements.
                </p>
              </div>
            </div>
            <div className="metric-grid motion-stagger">
              <MetricCard
                label="Completed repetitions"
                value={metricValue(session.metrics.completed_reps)}
                unit={
                  session.metrics.target_reps == null
                    ? undefined
                    : `of ${session.metrics.target_reps}`
                }
                hint={
                  session.metrics.target_reps == null
                    ? 'Target not recorded'
                    : 'Against the configured target'
                }
                icon={<Repeat className="size-4" aria-hidden="true" />}
              />
              <MetricCard
                label={`Projected ${jointLabel} angle estimate — min`}
                value={metricValue(minAngle)}
                unit="°"
                icon={<Gauge className="size-4" aria-hidden="true" />}
              />
              <MetricCard
                label={`Projected ${jointLabel} angle estimate — max`}
                value={metricValue(peakAngle)}
                unit="°"
                icon={<Gauge className="size-4" aria-hidden="true" />}
              />
              <MetricCard
                label="Projected range estimate"
                value={metricValue(session.metrics.projected_range_deg)}
                unit="°"
                icon={<ArrowLeftRight className="size-4" aria-hidden="true" />}
              />
              <MetricCard
                label="Target range hits"
                value={metricValue(session.metrics.target_range_hit_count)}
                unit="times"
                icon={<CheckCircle2 className="size-4" aria-hidden="true" />}
              />
              <MetricCard
                label="Median repetition duration"
                value={metricValue(session.metrics.median_rep_duration_seconds)}
                unit="s"
                hint="Timing cue only, not clinical tempo"
                icon={<Timer className="size-4" aria-hidden="true" />}
              />
              <MetricCard
                label="Usable frames"
                value={metricValue(session.metrics.usable_frame_pct)}
                unit="%"
                icon={<Video className="size-4" aria-hidden="true" />}
              />
            </div>

            {/* Provenance of the readings above, as record fields: a flag is a
              stated condition of the data, not a footnote. */}
            <dl className="detail-list mt-4">
              <dt>Data-quality flags</dt>
              <dd className="flex flex-wrap gap-1">
                {session.quality_flags.length ? (
                  session.quality_flags.map((flag) => (
                    <StatusPill key={flag} tone="warn">
                      {flag}
                    </StatusPill>
                  ))
                ) : (
                  <StatusPill tone="good">No quality flags recorded</StatusPill>
                )}
              </dd>
              <dt>Record storage</dt>
              <dd>
                <StatusPill tone={storageLabel(session).tone}>
                  {storageLabel(session).text}
                </StatusPill>
              </dd>
              <dt>Raw video stored</dt>
              <dd>no ({String(session.raw_video_stored)})</dd>
            </dl>
          </Card>
        </PageSection>
      ) : null}

      {session ? (
        <PageSection
          band
          kicker="Previous session"
          title="Compare recorded values"
          lead="Only sessions with matching protocol and measurement versions are compared. Differences are not interpreted as recovery."
        >
          <ComparisonSection
            current={session}
            comparison={summary?.data.comparison}
            load={
              summaryState.phase === 'ready'
                ? 'ready'
                : summaryState.phase === 'error'
                  ? 'error'
                  : 'loading'
            }
            source={sessionState.source ?? 'simulated'}
            summaryPersisted={summary?.data.persisted}
          />
        </PageSection>
      ) : null}

      {session ? (
        <PageSection
          kicker="Rep events"
          title="Counted repetitions"
          lead="Timing and projected angle ranges for repetitions stored by the session."
        >
          <RepetitionsSection
            sessionId={session.session_id}
            status={session.status}
            qualityFlags={session.quality_flags}
          />
        </PageSection>
      ) : null}

      {session ? (
        <PageSection
          kicker="Schematic replay"
          title="View the recorded angle"
          lead="This drawing uses a measurement already shown above; it is not a second reading."
        >
          <section className="card">
            <div className="card-chart-head">
              <span className="icon-chip" aria-hidden="true">
                <Box className="size-4" />
              </span>
              <div className="min-w-0">
                <h2 className="card-chart-title">Schematic replay</h2>
                <p className="card-chart-meta">
                  A drawing of one number already recorded above — not a second reading.
                </p>
              </div>
            </div>
            <div className="replay-preview">
              <Suspense
                fallback={
                  <p className="meta" role="status">
                    Loading schematic preview…
                  </p>
                }
              >
                {peakAngle == null ? (
                  <p className="meta">
                    A schematic preview is unavailable because no valid angle was recorded.
                  </p>
                ) : (
                  <ReplayAvatar angle={peakAngle} variant="primary" />
                )}
              </Suspense>
              {peakAngle != null ? (
                <p className="meta" style={{ marginTop: 0 }}>
                  Schematic replay at this session&rsquo;s peak projected {jointLabel} angle
                  estimate — the same number shown above, not an additional measurement.
                </p>
              ) : null}
            </div>
          </section>
        </PageSection>
      ) : null}

      {session ? (
        <PageSection
          band
          kicker="Explanation"
          title="Plain-language explanation"
          lead="A constrained explanation of stored values. It does not diagnose, prescribe, or assess recovery."
        >
          <section className="card" aria-labelledby="explanation-heading">
            <div className="card-chart-head">
              <span className="icon-chip" aria-hidden="true">
                <MessageCircle className="size-4" />
              </span>
              <div className="min-w-0">
                <p className="section-kicker mb-0">Written report, second</p>
                <h2 id="explanation-heading" className="card-chart-title">
                  Session report
                </h2>
                <p className="card-chart-meta">
                  The headline, measurement lines and data-quality note are written by RehabLoop
                  from the stored values above.
                </p>
              </div>
              <SimulatedBadge source={summary?.source ?? sessionState.source ?? 'simulated'} />
            </div>
            {summaryState.phase === 'loading' ? (
              <StateMessage kind="loading" title="Preparing written report…">
                Requesting a constrained summary; numbers below come only from the stored session.
              </StateMessage>
            ) : null}
            {summaryState.phase === 'error' ? (
              <StateMessage kind="error" title="No written report available">
                {summaryState.message} The stored measurements above are unaffected.
              </StateMessage>
            ) : null}
            {summary ? (
              <>
                {summary.fallback ? (
                  <StateMessage
                    kind="empty"
                    title="Language model unavailable — deterministic fallback used"
                  >
                    {summary.reason ?? 'Unavailable'}. The text below is generated from the stored
                    numbers by a fixed template, not by a language model.
                  </StateMessage>
                ) : null}
                <h3>{summary.data.headline}</h3>
                <div className="mt-2">
                  {summary.data.source === 'nvidia' ? (
                    <p className="meta mb-1 flex flex-wrap items-center gap-2">
                      <Badge variant="outline">AI-written overview</Badge>
                      Only this overview paragraph was written by a language model, from the stored
                      numbers.
                    </p>
                  ) : null}
                  <p>{summary.data.what_was_measured}</p>
                </div>
                <h4 className="mt-4 mb-2">Measurements</h4>
                <ul className="mb-4 list-disc space-y-2 pl-5">
                  {summary.data.observed_values
                    // The backend's baseline and pattern lines are superseded by
                    // the structured sections below; never show both.
                    .filter((value, index) => {
                      if (pattern && value.startsWith('Shadow pattern check:')) return false;
                      if (
                        baselineLineStart >= 0 &&
                        index >= baselineLineStart &&
                        !value.startsWith('Shadow pattern check:')
                      ) {
                        return false;
                      }
                      return true;
                    })
                    .map((value) => (
                      <li key={value}>{value}</li>
                    ))}
                </ul>
                {baseline ? (
                  <>
                    <h4 className="mt-4 mb-2">Earlier comparable sessions</h4>
                    <table className="data-table">
                      <caption>
                        Recorded over {baseline.session_count} earlier comparable sessions on this
                        protocol. Each value is the median of the stored measurements, with the
                        middle half and the recorded range.
                      </caption>
                      <thead>
                        <tr>
                          <th scope="col">Measure</th>
                          <th scope="col" className="num">
                            Median
                          </th>
                          <th scope="col" className="num">
                            Middle half
                          </th>
                          <th scope="col" className="num">
                            Recorded range
                          </th>
                          <th scope="col" className="num">
                            Sessions
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {baselineRows.map(({ key, label, unit, metric }) => (
                          <tr key={key}>
                            <th scope="row">{label}</th>
                            <td className="num">
                              {baselineValue(metric.median)}
                              {unit}
                            </td>
                            <td className="num">
                              {baselineValue(metric.q1)}
                              {unit} to {baselineValue(metric.q3)}
                              {unit}
                            </td>
                            <td className="num">
                              {baselineValue(metric.minimum)}
                              {unit} to {baselineValue(metric.maximum)}
                              {unit}
                            </td>
                            <td className="num">{metric.n}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </>
                ) : null}
                {pattern ? (
                  <>
                    <h4 className="mt-4 mb-2">Movement pattern</h4>
                    <p className="mb-4">
                      {pattern.family_windows} of {pattern.n_windows} analysed movement windows
                      recorded during this session matched the{' '}
                      {pattern.pattern_class.replace(/_/g, ' ')}.
                      {pattern.median_confidence != null
                        ? ` Median confidence of the matching windows: ${pattern.median_confidence.toFixed(2)}.`
                        : ''}
                    </p>
                  </>
                ) : null}
                <p className="meta">Data quality: {summary.data.data_quality_note}</p>
                <p className="meta">Clinician review: {summary.data.clinician_review_note}</p>
                {summary.data.disclaimer ? <p className="meta">{summary.data.disclaimer}</p> : null}
                {summary.data.persisted === false ? (
                  <p className="meta">This report was generated for this view and was not saved.</p>
                ) : null}
                <p className="meta">
                  <StatusPill tone="warn">No clinical advice</StatusPill> This report does not
                  diagnose, prescribe or say whether an exercise is safe.
                </p>
              </>
            ) : null}
          </section>
        </PageSection>
      ) : null}

      {session?.events.length ? (
        <PageSection
          kicker="Event log"
          title="Recorded events"
          lead="Measurement and quality-warning events from this session, in sequence order."
        >
          <section className="card" aria-labelledby="events-heading">
            <div className="card-chart-head">
              <span className="icon-chip" aria-hidden="true">
                <TableProperties className="size-4" />
              </span>
              <div className="min-w-0">
                <h2 id="events-heading" className="card-chart-title">
                  Recorded events
                </h2>
                <p className="card-chart-meta">
                  {session.events.length} stored events, in sequence order
                </p>
              </div>
              <SimulatedBadge source="simulated" />
            </div>
            {/* Four columns of readings cannot be squeezed onto a phone without
              becoming unreadable, so the table scrolls sideways in the card. */}
            <div className="overflow-x-auto">
              <table className="data-table">
                <caption>
                  Measurement and quality-warning events stored for this session, oldest first.
                </caption>
                <thead>
                  <tr>
                    <th scope="col">Sequence</th>
                    <th scope="col">Time (ms)</th>
                    <th scope="col">Event</th>
                    <th scope="col">Detail</th>
                  </tr>
                </thead>
                <tbody>
                  {session.events.map((event) => (
                    <tr key={`${event.type}-${event.sequence}`}>
                      <td>{event.sequence}</td>
                      <td>{event.type === 'measurement' ? event.timestamp_ms : '—'}</td>
                      <td>
                        {event.type === 'measurement'
                          ? 'measurement'
                          : event.type === 'voice_cue'
                            ? 'voice_cue'
                            : 'quality_warning'}
                      </td>
                      <td>
                        {event.type === 'measurement'
                          ? `${event.state} · ${Math.round((event.projected_knee_angle_deg ?? event.projected_angle_deg ?? 0) * 10) / 10}° projected ${jointLabel} · ${event.quality.usable ? 'usable' : 'not usable'}`
                          : event.type === 'voice_cue'
                            ? event.text
                            : event.message}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </PageSection>
      ) : null}

      {session ? (
        <SessionRecordActions
          sessionId={session.session_id}
          status={session.status}
          startedAt={session.started_at}
        />
      ) : null}

      {session ? (
        <Alert variant="info" icon={<ListChecks className="size-5" />}>
          <AlertTitle>What to do next</AlertTitle>
          <AlertDescription>
            Share this record with your physiotherapist at your next visit. They decide what any
            result means for your care plan — this app does not change it.
          </AlertDescription>
        </Alert>
      ) : null}

      <div className="button-row">
        <Button size="lg" asChild>
          <Link to="/home">
            Return home <ArrowRight aria-hidden="true" />
          </Link>
        </Button>
        {isClinician ? null : (
          <Button
            variant="outline"
            size="lg"
            type="button"
            disabled={sharing}
            onClick={() => void shareRecord()}
          >
            {sharing ? 'Sharing…' : 'Share with assigned clinician'}
          </Button>
        )}
        <Button variant="outline" size="lg" asChild>
          <Link to="/follow-up">View follow-up record</Link>
        </Button>
        <Button variant="ghost" size="lg" asChild>
          <Link to="/replay">View Movement Replay</Link>
        </Button>
      </div>
    </div>
  );
}
