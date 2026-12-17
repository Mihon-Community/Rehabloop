import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useDemo } from '../../app/demoStore';
import { MetricCard } from '../../components/MetricCard';
import { oneDecimal, toSessionPoints } from '../../components/charts/points';
import { PageHeader } from '../../components/PageHeader';
import { PageSection } from '../../components/PageSection';
import { SimulatedBadge } from '../../components/SimulatedBadge';
import { Skeleton } from '@/components/ui/skeleton';
import { StateMessage } from '../../components/StateMessage';
import { StatusPill } from '../../components/StatusPill';
import { TrendChart } from '../../components/TrendChart';
import { ApiError } from '../../lib/api';
import {
  bandRangeLabels,
  demoPatients,
  demoProtocols,
  emptyProtocolDraft,
  filterEnabledExercises,
  isUuid,
  loadAssignedPatients,
  loadFollowUpOverview,
  loadExercises,
  loadPatientProtocol,
  loadProgress,
  newProtocolDraft,
  protocolDraftProblem,
  resolveProtocolExercise,
  saveProtocolVersion,
  withCatalogDefaults,
  withExercise,
} from '../../lib/data';
import { formatSessionDate } from '../../lib/format';
import { useAsync } from '../../lib/useAsync';
import type {
  DataResult,
  DataSource,
  DemoProtocol,
  FollowUpStatus,
  SessionRecord,
} from '../../types';
import {
  AlertTriangle,
  CalendarClock,
  ClipboardCheck,
  GitBranch,
  Gauge,
  Repeat,
  SlidersHorizontal,
  Stethoscope,
  Users,
} from '@/components/icon';
import { Badge, Button, Card, Input, Textarea } from '@/components/base';
import { inputVariants } from '@/components/ui/input';
import { SharedRecordsPanel } from './SharedRecordsPanel';
import { useSessionLinks } from '../sessions/sessionLinks';

/* Schedule wording only: when sessions were recorded against the interval the
   clinician set. It never describes the measurements or the patient. */
const FOLLOW_UP_STATUS_TEXT: Record<FollowUpStatus, string> = {
  overdue: 'No session within the set interval',
  no_sessions_recorded: 'No sessions recorded yet',
  no_interval_set: 'No follow-up interval set',
  within_interval: 'Within the set interval',
};

const FOLLOW_UP_INTERVAL_MIN_DAYS = 1;
const FOLLOW_UP_INTERVAL_MAX_DAYS = 365;
const SPARKLINE_SESSIONS = 8;

/** An empty interval is valid (not set); a set one must be a whole number of days in range. */
function intervalProblem(value: number | undefined): string | null {
  if (value === undefined) return null;
  if (
    !Number.isInteger(value) ||
    value < FOLLOW_UP_INTERVAL_MIN_DAYS ||
    value > FOLLOW_UP_INTERVAL_MAX_DAYS
  ) {
    return `Enter a whole number of days from ${FOLLOW_UP_INTERVAL_MIN_DAYS} to ${FOLLOW_UP_INTERVAL_MAX_DAYS}, or leave it empty.`;
  }
  return null;
}

function nameOrPlaceholder(name: string | null | undefined): string {
  return name && name.trim() ? name : 'Name not recorded';
}

function dayCount(days: number | null | undefined): string {
  if (days === null || days === undefined) return 'Not available';
  return `${days} day${days === 1 ? '' : 's'}`;
}

/** Screen 7 — patient list, protocol versioning, session review and trends. */

export function ClinicianDashboardScreen() {
  const links = useSessionLinks();
  const demoMode = links.mode === 'demo';
  const { role, setRole } = useDemo();
  const patients = useAsync(() => loadAssignedPatients(), []);
  const followUp = useAsync(() => loadFollowUpOverview(), []);
  // The catalog is the only source of exercise ids, names, joints, camera views
  // and band directions. Disabled entries are not selectable.
  const exercises = useAsync(loadExercises, []);
  const enabledExercises = useMemo(
    () => filterEnabledExercises(exercises.data ?? []),
    [exercises.data],
  );
  const [chosenPatientId, setPatientId] = useState<string | undefined>(undefined);
  const [noPatients, setNoPatients] = useState(false);
  const [revoked, setRevoked] = useState(false);
  const [draft, setDraft] = useState<DemoProtocol>(demoProtocols[0]);
  const [confirmed, setConfirmed] = useState(false);
  /* What the last save attempt actually did. 'local' is the fixture path: the
     backend only accepts real UUIDs, so nothing was sent and nothing was saved. */
  const [saveOutcome, setSaveOutcome] = useState<
    | { kind: 'local'; version: number }
    | { kind: 'saved'; version: number; persisted: boolean }
    | { kind: 'error'; message: string }
    | null
  >(null);
  const [saving, setSaving] = useState(false);
  const patientList = patients.status === 'ready' ? (patients.data ?? []) : [];
  // The clinician's choice while it is still in the list, otherwise the first record.
  const patientId =
    patientList.find((p) => p.patient_id === chosenPatientId)?.patient_id ??
    patientList[0]?.patient_id;
  const progress = useAsync<SessionRecord[]>(
    (): Promise<DataResult<SessionRecord[]>> =>
      // No patient selected yet means nothing was requested: the placeholder
      // must not mark the page simulated (the patient list decides that), or a
      // live dashboard briefly shows a SIMULATED badge while it loads.
      patientId ? loadProgress(patientId) : Promise.resolve({ data: [], source: 'live' }),
    [patientId],
  );
  // The editor versions the selected patient's real protocol; it never saves
  // demo values over a live patient's settings.
  const patientProtocol = useAsync<DemoProtocol | null>(
    (): Promise<DataResult<DemoProtocol | null>> =>
      patientId
        ? loadPatientProtocol(patientId)
        : Promise.resolve({ data: demoProtocols[0], source: 'simulated' }),
    [patientId],
  );
  // While the catalog loads, a patient with no protocol gets a blank new
  // placeholder. It is replaced by the first enabled exercise only while it is
  // still pristine, so a draft the clinician has started is never re-bound.
  const pristineNewDraft = useRef<DemoProtocol | null>(null);
  useEffect(() => {
    if (patientProtocol.status !== 'ready') return;
    setSaveOutcome(null);
    setConfirmed(false);
    if (patientProtocol.data) {
      pristineNewDraft.current = null;
      setDraft(patientProtocol.data);
      return;
    }
    const placeholder = emptyProtocolDraft();
    pristineNewDraft.current = placeholder;
    setDraft(placeholder);
  }, [patientProtocol.status, patientProtocol.data, patientId]);
  useEffect(() => {
    if (exercises.status !== 'ready') return;
    if (draft === pristineNewDraft.current) {
      const first = enabledExercises[0];
      if (!first) return;
      pristineNewDraft.current = newProtocolDraft(first, 'left');
      setDraft(pristineNewDraft.current);
      return;
    }
    const defaulted = withCatalogDefaults(draft, enabledExercises);
    if (defaulted !== draft) setDraft(defaulted);
  }, [draft, enabledExercises, exercises.status]);
  const selected = patientList.find((p) => p.patient_id === patientId);
  const selectedFollowUp = followUp.data?.patients.find((p) => p.patient_id === patientId);
  const patientName = nameOrPlaceholder(selected?.display_name);
  // Live protocol name from the follow-up overview; the demo record's own name otherwise.
  const protocolName =
    selectedFollowUp?.active_protocol?.protocol_name ??
    demoPatients.find((p) => p.id === patientId)?.protocol_name;
  const flaggedSessions = progress.data?.filter((s) => s.quality_flags.length > 0).length ?? 0;
  const recentPoints = toSessionPoints(progress.data ?? []).slice(-SPARKLINE_SESSIONS);
  const latestReps = [...recentPoints].reverse().find((point) => point.reps !== null)?.reps ?? null;
  const latestUsable =
    [...recentPoints].reverse().find((point) => point.usable !== null)?.usable ?? null;
  const noAssignedPatients =
    noPatients || (patients.status === 'ready' && patientList.length === 0);
  const showRecords = !noAssignedPatients && !revoked && patientId !== undefined;
  const pageSource: DataSource = [patients.source, followUp.source, progress.source].includes(
    'simulated',
  )
    ? 'simulated'
    : 'live';
  const intervalError = intervalProblem(draft.follow_up_interval_days);
  const resolvedExercise = resolveProtocolExercise(draft, enabledExercises);
  const bandLabels = bandRangeLabels(resolvedExercise?.direction ?? 'opens');
  const draftProblem = protocolDraftProblem(draft, enabledExercises);
  const catalogProblem = exercises.status === 'error' ? exercises.error : null;
  const saveBlocked = draftProblem !== null || catalogProblem !== null || intervalError !== null;

  function startNewProtocol() {
    const first = enabledExercises[0];
    const next = first ? newProtocolDraft(first, 'left') : emptyProtocolDraft();
    // A catalog-backed new draft is not pristine; a placeholder stays so the
    // catalog can bind it once it arrives.
    pristineNewDraft.current = first ? null : next;
    setDraft(next);
    setSaveOutcome(null);
    setConfirmed(false);
  }

  async function saveDraft() {
    if (!patientId || intervalError || draftProblem) return;
    setSaving(true);
    setSaveOutcome(null);
    try {
      if (!isUuid(patientId)) {
        // Fixture patient: never sent to the backend, so never described as saved.
        setDraft({ ...draft, version: draft.version + 1 });
        setSaveOutcome({ kind: 'local', version: draft.version + 1 });
        return;
      }
      const result = await saveProtocolVersion({ patientId, draft });
      setDraft(result.protocol);
      setSaveOutcome({
        kind: 'saved',
        version: result.protocol.version,
        persisted: result.persisted,
      });
    } catch (error) {
      // The server's own validation and ownership messages, not a generic one.
      setSaveOutcome({
        kind: 'error',
        message:
          error instanceof ApiError
            ? (error.body.detail ?? `The protocol could not be saved (${error.status}).`)
            : 'The protocol could not be saved.',
      });
    } finally {
      setConfirmed(false);
      setSaving(false);
    }
  }

  return (
    <div className="screen-stack">
      <PageHeader
        eyebrow="Clinician workspace"
        title="Clinician dashboard"
        description="Review assigned patients, session status and quality flags at a glance. Protocol changes require an explicit clinician action."
        icon={<Stethoscope className="size-5" aria-hidden="true" />}
        badge={<SimulatedBadge source={pageSource} />}
      />

      {/* Record context, kept above every panel so it is never ambiguous whose
          data — and which protocol version — is on screen. Hidden only while a
          simulated state says this account cannot see these patients at all. */}
      {showRecords ? (
        <div className="patient-banner">
          <span className="patient-banner-name">{patientName}</span>
          <Badge variant="record">{patientId}</Badge>
          {protocolName ? (
            <span className="patient-banner-field">
              Protocol <strong>{protocolName}</strong>
            </span>
          ) : null}
          <span className="patient-banner-field">
            Protocol version <strong>{draft.version}</strong>
          </span>
        </div>
      ) : null}

      <PageSection
        kicker="Overview"
        title="Your caseload at a glance"
        lead="Counts of stored sessions for the selected record. Review quality flags before interpretation."
      >
        <Card role="region" aria-labelledby="overview-heading">
          <div className="card-chart-head flex-wrap">
            <span className="icon-chip" aria-hidden="true">
              <Users className="size-4" />
            </span>
            <div className="min-w-0">
              <h2 id="overview-heading" className="card-chart-title">
                Patient overview
              </h2>
              <p className="card-chart-meta">
                Counts of stored sessions for the selected record. Review quality flags before
                interpretation.
              </p>
            </div>
          </div>
          {demoMode && role !== 'clinician' ? (
            <StateMessage
              kind="empty"
              title="Viewing the clinician demo while the patient role is selected"
              action={
                <Button variant="outline" size="sm" onClick={() => setRole('clinician')}>
                  Switch demo view to clinician
                </Button>
              }
            >
              The real backend verifies clinician role and patient assignment. This UI selection
              only changes what is displayed.
            </StateMessage>
          ) : null}
          {progress.status === 'ready' && progress.data?.length ? (
            <div className="metric-grid motion-stagger">
              <MetricCard
                label="Assigned patients"
                value={patientList.length}
                hint={patients.source === 'live' ? 'Active assignments' : 'Demo accounts'}
                icon={<Users className="size-4" aria-hidden="true" />}
              />
              <MetricCard
                label="Recorded sessions"
                value={progress.data.length}
                hint={patientName}
                icon={<CalendarClock className="size-4" aria-hidden="true" />}
              />
              <MetricCard
                label="Sessions with quality flags"
                value={flaggedSessions}
                hint="Review before interpretation"
                icon={<AlertTriangle className="size-4" aria-hidden="true" />}
              />
              <MetricCard
                label="Latest completed repetitions"
                value={latestReps ?? 'Not recorded'}
                unit={latestReps === null ? undefined : 'reps'}
                hint={`Line: last ${recentPoints.length} sessions, oldest first`}
                icon={<Repeat className="size-4" aria-hidden="true" />}
                sparkline={recentPoints.map((point) => point.reps)}
                sparklineFlags={recentPoints.map((point) => point.flagged)}
                sparklineLabel="Completed repetitions (count)"
              />
              <MetricCard
                label="Latest usable frames"
                value={latestUsable === null ? 'Not recorded' : oneDecimal(latestUsable)}
                unit={latestUsable === null ? undefined : '%'}
                hint={`Line: last ${recentPoints.length} sessions, oldest first`}
                icon={<Gauge className="size-4" aria-hidden="true" />}
                sparkline={recentPoints.map((point) => point.usable)}
                sparklineFlags={recentPoints.map((point) => point.flagged)}
                sparklineLabel="Usable frames (percent)"
              />
            </div>
          ) : null}
          {demoMode ? (
            <div className="button-row">
              <Button variant="outline" size="lg" onClick={() => setNoPatients((v) => !v)}>
                {noPatients ? 'Restore patient list' : 'Simulate no assigned patients'}
              </Button>
              <Button variant="outline" size="lg" onClick={() => setRevoked((v) => !v)}>
                {revoked ? 'Restore access' : 'Simulate revoked access'}
              </Button>
            </div>
          ) : null}
          {patients.status === 'loading' ? (
            <StateMessage kind="loading" title="Loading assigned patients…" />
          ) : null}
          {patients.status === 'error' ? (
            <StateMessage
              kind="error"
              title="Could not load assigned patients"
              action={
                <Button variant="outline" size="sm" onClick={patients.reload}>
                  Retry
                </Button>
              }
            >
              {patients.error}
            </StateMessage>
          ) : null}
          {noAssignedPatients ? (
            <StateMessage kind="empty" title="No assigned patients">
              There are no patients assigned to this account. No protocol or exercise is suggested.
            </StateMessage>
          ) : null}
          {revoked ? (
            <StateMessage kind="error" title="Access revoked">
              This account can no longer view these patients. The backend is authoritative; reload
              after access is restored.
            </StateMessage>
          ) : null}
        </Card>
      </PageSection>

      {showRecords ? (
        <>
          <PageSection
            kicker="Caseload"
            title="Choose a patient record"
            lead="Selecting a record changes only what is displayed below."
          >
            <Card role="region" aria-labelledby="patients-heading">
              <div className="card-chart-head flex-wrap">
                <span className="icon-chip" aria-hidden="true">
                  <ClipboardCheck className="size-4" />
                </span>
                <div className="min-w-0">
                  <h2 id="patients-heading" className="card-chart-title">
                    Assigned patients
                  </h2>
                  <p className="card-chart-meta">
                    Selecting a record changes only what is displayed below.
                  </p>
                </div>
                <Badge variant="outline">
                  {patientList.length} record{patientList.length === 1 ? '' : 's'}
                </Badge>
                <SimulatedBadge source={patients.source ?? 'simulated'} />
              </div>
              <ul className="item-list motion-stagger">
                {patientList.map((p) => (
                  <li key={p.patient_id} className="list-card">
                    <Button
                      type="button"
                      size="lg"
                      variant={p.patient_id === patientId ? 'secondary' : 'outline'}
                      aria-pressed={p.patient_id === patientId}
                      onClick={() => setPatientId(p.patient_id)}
                    >
                      {nameOrPlaceholder(p.display_name)}{' '}
                      {p.patient_id === patientId ? '(selected)' : ''}
                    </Button>
                    <span className="flex min-w-0 flex-wrap items-center gap-2">
                      <Badge variant="record">{p.patient_id}</Badge>
                      <Link to={`/follow-up/${p.patient_id}`}>Follow-up record</Link>
                    </span>
                  </li>
                ))}
              </ul>
            </Card>
          </PageSection>

          <SharedRecordsPanel />

          <PageSection
            band
            kicker="Follow-up"
            title="Recorded session activity"
            lead="Schedule status is measured against the interval set in each protocol; it does not describe the patient's condition."
          >
            <Card role="region" aria-labelledby="follow-up-heading">
              <div className="card-chart-head flex-wrap">
                <span className="icon-chip" aria-hidden="true">
                  <CalendarClock className="size-4" />
                </span>
                <div className="min-w-0">
                  <h2 id="follow-up-heading" className="card-chart-title">
                    Follow-up
                  </h2>
                  <p className="card-chart-meta">
                    When each patient last recorded a completed session, against the follow-up
                    interval set in their protocol. A schedule note only: it says nothing about the
                    measurements or the patient&rsquo;s condition.
                  </p>
                </div>
                {followUp.status === 'ready' ? (
                  <SimulatedBadge source={followUp.source ?? 'simulated'} />
                ) : null}
              </div>
              {followUp.status === 'loading' ? (
                <StateMessage kind="loading" title="Loading follow-up overview…" />
              ) : null}
              {followUp.status === 'error' ? (
                <StateMessage
                  kind="error"
                  title="Could not load the follow-up overview"
                  action={
                    <Button variant="outline" size="sm" onClick={followUp.reload}>
                      Retry
                    </Button>
                  }
                >
                  {followUp.error}
                </StateMessage>
              ) : null}
              {followUp.status === 'ready' && !followUp.data?.patients.length ? (
                <StateMessage kind="empty" title="No assigned patients to list">
                  The follow-up overview has no patients for this account.
                </StateMessage>
              ) : null}
              {followUp.status === 'ready' && followUp.data?.patients.length ? (
                <div className="overflow-x-auto">
                  <table className="data-table">
                    <caption>
                      Follow-up schedule per assigned patient, as of{' '}
                      {formatSessionDate(followUp.data.generated_at)}. Counts are completed
                      sessions; days are whole days since the last completed session started.
                    </caption>
                    <thead>
                      <tr>
                        <th scope="col">Patient</th>
                        <th scope="col">Schedule status</th>
                        <th scope="col">Completed sessions</th>
                        <th scope="col">Last session</th>
                        <th scope="col">Days since last session</th>
                        <th scope="col">Interval set</th>
                        <th scope="col">Record</th>
                      </tr>
                    </thead>
                    <tbody>
                      {followUp.data.patients.map((row) => (
                        <tr key={row.patient_id}>
                          <th scope="row">
                            {nameOrPlaceholder(row.display_name)}
                            <div>
                              <Badge variant="record">{row.patient_id}</Badge>
                            </div>
                          </th>
                          <td>
                            {/* Neutral for every status: a missed interval is a
                              schedule note, never an alarm. */}
                            <StatusPill tone="neutral">
                              {FOLLOW_UP_STATUS_TEXT[row.follow_up_status] ?? row.follow_up_status}
                            </StatusPill>
                          </td>
                          <td>{row.completed_session_count}</td>
                          <td className="whitespace-nowrap">
                            {row.last_completed_session
                              ? formatSessionDate(row.last_completed_session.started_at)
                              : 'None recorded'}
                          </td>
                          <td>{dayCount(row.days_since_last_session)}</td>
                          <td>
                            {row.active_protocol?.follow_up_interval_days != null
                              ? dayCount(row.active_protocol.follow_up_interval_days)
                              : 'Not set'}
                          </td>
                          <td>
                            <Link to={`/follow-up/${row.patient_id}`}>
                              Follow-up record
                              <span className="sr-only">
                                {' '}
                                for {nameOrPlaceholder(row.display_name)}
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
          </PageSection>

          <PageSection
            kicker="Protocol"
            title="Review protocol settings"
            lead="Saving creates a new version for the selected patient and requires an explicit clinician action."
          >
            <Card role="region" aria-labelledby="editor-heading">
              <div className="card-chart-head flex-wrap">
                <span className="icon-chip" aria-hidden="true">
                  <SlidersHorizontal className="size-4" />
                </span>
                <div className="min-w-0">
                  <h2 id="editor-heading" className="card-chart-title">
                    Protocol editor — {patientName}
                  </h2>
                  <p className="card-chart-meta">
                    Current version: {draft.version}. Saving creates version {draft.version + 1}.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button type="button" variant="outline" size="sm" onClick={startNewProtocol}>
                    New protocol
                  </Button>
                  <Badge variant="record">{draft.id}</Badge>
                </div>
              </div>
              <div className="form-grid">
                {draft.id === 'new-protocol' ? (
                  <>
                    <label>
                      Exercise
                      <select
                        className={inputVariants()}
                        value={draft.exercise_type ?? ''}
                        onChange={(event) => {
                          const next = enabledExercises.find(
                            (exercise) => exercise.id === event.target.value,
                          );
                          if (next) setDraft(withExercise(draft, next));
                        }}
                      >
                        <option value="" disabled>
                          {enabledExercises.length > 0
                            ? 'Choose an enabled exercise'
                            : 'No enabled exercises available'}
                        </option>
                        {enabledExercises.map((exercise) => (
                          <option key={exercise.id} value={exercise.id}>
                            {exercise.name} — {exercise.measured_joint} (
                            {exercise.direction === 'opens' ? 'opening' : 'closing'};{' '}
                            {exercise.camera_view === 'side' ? 'side' : 'front'} view)
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="full-width">
                      Protocol name
                      <Input
                        value={draft.name}
                        onChange={(event) => setDraft({ ...draft, name: event.target.value })}
                        aria-describedby="protocol-name-hint"
                      />
                      <span id="protocol-name-hint" className="meta">
                        Defaults to the exercise name; a new protocol can be renamed.
                      </span>
                    </label>
                  </>
                ) : (
                  <>
                    <label>
                      Exercise (fixed for this protocol)
                      <Input
                        readOnly
                        value={
                          resolvedExercise
                            ? `${resolvedExercise.name} — ${resolvedExercise.measured_joint}, ${
                                resolvedExercise.direction === 'opens' ? 'opening' : 'closing'
                              }`
                            : 'Not in the exercise catalog'
                        }
                      />
                    </label>
                    <label className="full-width">
                      Protocol name (fixed for this protocol)
                      <Input readOnly value={draft.name} />
                    </label>
                  </>
                )}
                <label>
                  Target side
                  <select
                    className={inputVariants()}
                    value={draft.side ?? ''}
                    onChange={(event) => {
                      const side = event.target.value;
                      setDraft({
                        ...draft,
                        side: side === 'left' || side === 'right' ? side : undefined,
                      });
                    }}
                  >
                    <option value="">Choose a side</option>
                    <option value="left">Left</option>
                    <option value="right">Right</option>
                  </select>
                </label>
                <label className="full-width">
                  Camera view (read-only)
                  <Input
                    readOnly
                    value={
                      draft.camera_view === 'side'
                        ? 'Side view'
                        : draft.camera_view === 'front'
                          ? 'Front view'
                          : 'Not set'
                    }
                  />
                  <span className="meta">
                    The exercise&rsquo;s camera view; included in the saved parameters.
                  </span>
                </label>
                <div className="full-width">
                  <p className="meta">{bandLabels.helpText}</p>
                </div>
                <label>
                  Target repetitions (count)
                  <Input
                    type="number"
                    min="1"
                    max="30"
                    value={draft.target_reps ?? ''}
                    onChange={(event) =>
                      setDraft({ ...draft, target_reps: Number(event.target.value) })
                    }
                  />
                </label>
                <label>
                  {bandLabels.targetRangeLabel} — minimum (° projected estimate)
                  <Input
                    type="number"
                    min="0"
                    max="180"
                    value={draft.target_angle_min_deg ?? ''}
                    onChange={(event) =>
                      setDraft({ ...draft, target_angle_min_deg: Number(event.target.value) })
                    }
                  />
                </label>
                <label>
                  {bandLabels.targetRangeLabel} — maximum (° projected estimate)
                  <Input
                    type="number"
                    min="0"
                    max="180"
                    value={draft.target_angle_max_deg ?? ''}
                    onChange={(event) =>
                      setDraft({ ...draft, target_angle_max_deg: Number(event.target.value) })
                    }
                  />
                </label>
                <label>
                  {bandLabels.restRangeLabel} — minimum (° projected estimate)
                  <Input
                    type="number"
                    min="0"
                    max="180"
                    value={draft.rest_angle_min_deg ?? ''}
                    onChange={(event) =>
                      setDraft({
                        ...draft,
                        rest_angle_min_deg:
                          event.target.value === '' ? undefined : Number(event.target.value),
                      })
                    }
                  />
                </label>
                <label>
                  {bandLabels.restRangeLabel} — maximum (° projected estimate)
                  <Input
                    type="number"
                    min="0"
                    max="180"
                    value={draft.rest_angle_max_deg ?? ''}
                    onChange={(event) =>
                      setDraft({
                        ...draft,
                        rest_angle_max_deg:
                          event.target.value === '' ? undefined : Number(event.target.value),
                      })
                    }
                  />
                </label>
                <label>
                  Hold duration (s)
                  <Input
                    type="number"
                    min="0"
                    max="30"
                    value={draft.hold_duration_seconds ?? 0}
                    onChange={(event) =>
                      setDraft({ ...draft, hold_duration_seconds: Number(event.target.value) })
                    }
                  />
                </label>
                <label>
                  Follow-up interval (days, optional)
                  <Input
                    type="number"
                    min={FOLLOW_UP_INTERVAL_MIN_DAYS}
                    max={FOLLOW_UP_INTERVAL_MAX_DAYS}
                    step="1"
                    inputMode="numeric"
                    aria-describedby="follow-up-interval-hint"
                    aria-invalid={intervalError ? true : undefined}
                    value={draft.follow_up_interval_days ?? ''}
                    onChange={(event) =>
                      setDraft({
                        ...draft,
                        follow_up_interval_days:
                          event.target.value === '' ? undefined : Number(event.target.value),
                      })
                    }
                  />
                  <span id="follow-up-interval-hint" className="meta">
                    {intervalError ??
                      'Whole days, 1–365. Leave empty for no interval. Used only to note when no session has been recorded within this many days.'}
                  </span>
                </label>
                <label className="full-width">
                  Clinician notes
                  <Textarea
                    rows={2}
                    value={draft.notes ?? ''}
                    onChange={(event) => setDraft({ ...draft, notes: event.target.value })}
                  />
                </label>
              </div>

              {/* The draft read back as labelled fields before it is committed, so
                the values being saved can be checked without re-reading the form.
                The spacing lives on this wrapper because `.section-kicker` sets
                its own margins and a `mt-*` utility would lose to them. */}
              <div className="mt-6">
                <p className="section-kicker">Draft parameters</p>
                <dl className="vitals-strip">
                  <div className="min-w-0">
                    <dt className="vitals-label">Target side</dt>
                    <dd className="vitals-value capitalize">{draft.side}</dd>
                  </div>
                  <div className="min-w-0">
                    <dt className="vitals-label">Exercise</dt>
                    <dd className="vitals-value">
                      {resolvedExercise?.name ?? draft.exercise_type ?? 'Not chosen'}
                    </dd>
                  </div>
                  <div className="min-w-0">
                    <dt className="vitals-label">Direction</dt>
                    <dd className="vitals-value">
                      {resolvedExercise
                        ? resolvedExercise.direction === 'opens'
                          ? 'Opening'
                          : 'Closing'
                        : 'Not set'}
                    </dd>
                  </div>
                  <div className="min-w-0">
                    <dt className="vitals-label">Target reps</dt>
                    <dd className="vitals-value">{draft.target_reps}</dd>
                  </div>
                  <div className="min-w-0">
                    <dt className="vitals-label">Target angle range</dt>
                    <dd className="vitals-value">
                      {draft.target_angle_min_deg}–{draft.target_angle_max_deg}°
                    </dd>
                  </div>
                  <div className="min-w-0">
                    <dt className="vitals-label">Follow-up interval</dt>
                    <dd className="vitals-value">
                      {draft.follow_up_interval_days !== undefined
                        ? dayCount(draft.follow_up_interval_days)
                        : 'Not set'}
                    </dd>
                  </div>
                  <div className="min-w-0">
                    <dt className="vitals-label">Version</dt>
                    <dd className="vitals-value">{draft.version}</dd>
                  </div>
                </dl>
                <p className="meta">Projected estimate, not a medical threshold.</p>
              </div>

              <label className="confirm-check">
                <input
                  type="checkbox"
                  checked={confirmed}
                  onChange={(event) => setConfirmed(event.target.checked)}
                />
                I confirm this protocol change is appropriate for this individual patient.
              </label>
              {draftProblem ? (
                <Card triage="caution" className="mt-4" role="status">
                  <p className="meta">{draftProblem}</p>
                </Card>
              ) : null}
              {catalogProblem ? (
                <Card triage="caution" className="mt-4" role="status">
                  <p className="meta">{catalogProblem}</p>
                </Card>
              ) : null}
              <div className="button-row">
                <Button
                  type="button"
                  variant="confirm"
                  size="lg"
                  disabled={!confirmed || saving || saveBlocked}
                  onClick={() => void saveDraft()}
                >
                  <ClipboardCheck aria-hidden="true" />
                  {saving ? 'Saving…' : 'Save as new version'}
                </Button>
              </div>
              <p className="meta">
                Saving a protocol change creates a new protocol version; earlier versions are kept
                unchanged.
              </p>
              {saveOutcome?.kind === 'local' ? (
                <Card triage="caution" className="mt-4" role="status">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                    <span className="icon-chip" aria-hidden="true">
                      <GitBranch className="size-4" />
                    </span>
                    <StatusPill tone="warn">Version {saveOutcome.version} — not saved</StatusPill>
                    <p className="meta min-w-0 flex-1">
                      Simulated record: this demo patient is not a real account, so nothing was sent
                      to the backend and the change is lost on reload.
                    </p>
                  </div>
                </Card>
              ) : null}
              {saveOutcome?.kind === 'saved' ? (
                <Card
                  triage={saveOutcome.persisted ? 'stable' : 'caution'}
                  className="mt-4"
                  role="status"
                >
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                    <span className="icon-chip" aria-hidden="true">
                      <GitBranch className="size-4" />
                    </span>
                    <StatusPill tone={saveOutcome.persisted ? 'good' : 'warn'}>
                      {saveOutcome.persisted
                        ? `Version ${saveOutcome.version} saved`
                        : `Version ${saveOutcome.version} created — not saved`}
                    </StatusPill>
                    <p className="meta min-w-0 flex-1">
                      {saveOutcome.persisted
                        ? 'Recorded as an explicit clinician action. No automatic change to the patient’s care plan.'
                        : 'The server is using temporary memory, so this version may be lost when it restarts.'}
                    </p>
                  </div>
                </Card>
              ) : null}
              {saveOutcome?.kind === 'error' ? (
                <StateMessage kind="error" title="Protocol was not saved">
                  {saveOutcome.message}
                </StateMessage>
              ) : null}
            </Card>
          </PageSection>

          {/* The caution spine appears only when this record actually carries
              quality flags, and never alone: the pill in the header states the
              count in words beside it. */}
          <PageSection
            band
            kicker="Session history"
            title={`Recorded sessions for ${patientName}`}
            lead="Stored values only. Review quality flags before interpretation."
          >
            <Card
              surface="paper"
              triage={flaggedSessions > 0 ? 'caution' : undefined}
              role="region"
              aria-labelledby="sessions-heading"
            >
              <div className="card-chart-head flex-wrap">
                <span className="icon-chip" aria-hidden="true">
                  <CalendarClock className="size-4" />
                </span>
                <div className="min-w-0">
                  <h2 id="sessions-heading" className="card-chart-title">
                    Sessions for {patientName}
                  </h2>
                  <p className="card-chart-meta">
                    Stored session values only. Review quality flags before interpretation.
                  </p>
                </div>
                {/* Same condition as the spine above, so the colour never arrives
                  without the words. */}
                {flaggedSessions > 0 ? (
                  <StatusPill tone="warn">{flaggedSessions} sessions flagged</StatusPill>
                ) : null}
              </div>
              {progress.status === 'loading' ? (
                <>
                  <StateMessage kind="loading" title="Loading patient progress…" />
                  <div className="mt-3 grid gap-2" aria-hidden="true">
                    <Skeleton className="h-10 w-full" />
                    <Skeleton className="h-10 w-full" />
                    <Skeleton className="h-10 w-full" />
                  </div>
                </>
              ) : null}
              {progress.status === 'error' ? (
                <StateMessage
                  kind="error"
                  title="Could not load progress"
                  action={
                    <Button variant="outline" size="sm" onClick={progress.reload}>
                      Retry
                    </Button>
                  }
                >
                  {progress.error}
                </StateMessage>
              ) : null}
              {progress.status === 'ready' && !progress.data?.length ? (
                <StateMessage kind="empty" title="No sessions to review" />
              ) : null}
              {progress.status === 'ready' && progress.data?.length ? (
                /* Seven columns of identifiers and stored values cannot be
                 squeezed onto a phone, so the table scrolls inside its card
                 rather than widening the page. */
                <div className="overflow-x-auto">
                  <table className="data-table">
                    <caption>
                      Recorded sessions for {patientName}. Repetitions are counts; usable frames is
                      a percentage of recorded frames.
                    </caption>
                    <thead>
                      <tr>
                        <th scope="col">Date</th>
                        <th scope="col">Session</th>
                        <th scope="col">Status</th>
                        <th scope="col">Reps</th>
                        <th scope="col">Usable frames</th>
                        <th scope="col">Quality flags</th>
                        <th scope="col">Review</th>
                      </tr>
                    </thead>
                    <tbody>
                      {progress.data.map((session) => (
                        <tr key={session.id}>
                          <th scope="row" className="whitespace-nowrap">
                            {formatSessionDate(session.started_at)}
                          </th>
                          <td>
                            <Badge variant="record">{session.id}</Badge>
                          </td>
                          <td>
                            <StatusPill tone={session.status === 'completed' ? 'good' : 'warn'}>
                              {session.status}
                            </StatusPill>
                          </td>
                          <td>{session.completed_reps ?? '—'}</td>
                          <td>
                            {session.usable_frame_pct != null
                              ? `${session.usable_frame_pct}%`
                              : '—'}
                          </td>
                          <td>
                            {session.quality_flags.length ? (
                              <StatusPill tone="warn">
                                {session.quality_flags.length} flagged
                              </StatusPill>
                            ) : (
                              'None'
                            )}
                          </td>
                          <td>
                            <Link to={`/sessions/${session.id}/result`}>Review session</Link>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : null}
            </Card>

            {progress.status === 'ready' && progress.data?.length ? (
              <TrendChart sessions={progress.data} source={progress.source ?? 'simulated'} />
            ) : null}
          </PageSection>
        </>
      ) : null}
    </div>
  );
}
