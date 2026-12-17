import { api, ApiError } from './api';
import {
  demoPatients,
  demoProtocols,
  demoSessionDetail,
  demoSessions,
  deterministicSummary,
} from './mocks/fixtures';
import type {
  AngleSample,
  AssignedPatient,
  DataResult,
  FollowUpOverview,
  FollowUpPatient,
  RepEventItem,
  ReviewRecord,
  SharedRecord,
  DemoProtocol,
  Protocol,
  SessionDetail,
  SessionRecord,
  SessionSummary,
  SummaryPayload,
} from '../types';

/**
 * Data-access boundary for the UI. It calls the contract endpoints first and
 * falls back to clearly labelled fixtures while the backend is in scaffold
 * phase (501) or unavailable. Callers MUST render `source === 'simulated'` as a
 * SIMULATED badge — fallback never means "pretend this is live data".
 *
 * Only "the backend cannot serve this at all" justifies that labelled demo
 * data. 401 and 409 are deliberately excluded: they mean the request itself
 * was refused (not signed in, or the session is not completed), and answering
 * those with fixtures would dress a real refusal up as data. Callers must
 * surface them instead — and must distinguish a rejection from a pending
 * request, or the screen hangs on its loading state forever.
 */
function unavailable(error: unknown): boolean {
  if (error instanceof ApiError) {
    return [404, 501, 502, 503].includes(error.status);
  }
  return true; // network/CORS failure: local demo mode
}

/**
 * The request never described a real resource — the backend rejected its shape
 * before any domain rule ran, so there is nothing live to show.
 *
 * Reachable from ordinary navigation: the scaffold routes
 * (`/sessions/session-demo-1/...`, wired into the sidebar, StepCards and
 * DemoProvider's defaults) are not UUIDs, while the routes declare
 * `session_id: UUID`.
 *
 * Matching on the `VALIDATION_ERROR` code and not on 422 alone is what keeps
 * this safe: a 422 carrying `UNPROCESSABLE` is a domain refusal (invalid
 * clinician protocol parameters, say) and must never be answered with a
 * fixture.
 */
function malformedRequest(error: unknown): boolean {
  return (
    error instanceof ApiError && error.status === 422 && error.body.code === 'VALIDATION_ERROR'
  );
}

function readFiniteNumber(parameters: Record<string, unknown>, key: string): number | undefined {
  const value = parameters[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function readNonEmptyString(parameters: Record<string, unknown>, key: string): string | undefined {
  const value = parameters[key];
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

export interface Exercise {
  id: string;
  name: string;
  measured_joint: string;
  landmarks: Record<'left' | 'right', [string, string, string]>;
  camera_view: 'side' | 'front';
  direction: 'opens' | 'closes';
  visibility: string;
  cue_ids: string[];
  mapping_version: string;
  movenet_mapping_version: string;
  analytics_version: string;
  enabled: boolean;
}

/**
 * Load the backend catalog. The frontend must not duplicate the landmark
 * triplets or camera views: this is the read-only source of truth.
 */
export async function loadExercises(): Promise<DataResult<Exercise[]>> {
  try {
    const data = await api.getExercises();
    if (!Array.isArray(data) || !data.every((e) => e && typeof e.id === 'string')) {
      throw new Error('Unexpected exercise payload');
    }
    return { data, source: 'live' };
  } catch (error) {
    if (!unavailable(error)) throw error;
    return { data: [], source: 'simulated' };
  }
}

/**
 * The three landmark names for an exercise/side, or null when the catalog
 * does not know the exercise. Callers must fail closed rather than guess a
 * leg triplet for an arm exercise.
 */
export function exerciseTriplet(
  exercise: Exercise | null | undefined,
  side: 'left' | 'right',
): [string, string, string] | null {
  if (!exercise) return null;
  return exercise.landmarks[side] ?? null;
}

/**
 * Map a backend `Protocol` onto the flattened display shape.
 *
 * The parameter keys read here must stay in step with the ones
 * `backend/app/services/session_service.py::_protocol_configuration` validates
 * (`target_min_deg`/`target_max_deg`/`rest_*`/`target_reps`). A protocol whose
 * parameters use some other spelling will render perfectly but still be
 * rejected with 422 at session start, so a mismatch here is invisible until a
 * patient tries to begin.
 *
 * `approved` requires both an approval timestamp and an active row: an archived
 * protocol that was once approved must not re-open the clinical gate.
 */
export function toProtocolView(protocol: Protocol, exercise?: Exercise | null): DemoProtocol {
  const parameters = protocol.parameters ?? {};
  const side = readNonEmptyString(parameters, 'side');
  const holdMs = readFiniteNumber(parameters, 'hold_ms');
  // Optional whole-day schedule interval; anything else is treated as not set.
  const intervalDays = readFiniteNumber(parameters, 'follow_up_interval_days');
  return {
    id: protocol.id,
    name: protocol.protocol_name,
    side: side === 'left' || side === 'right' ? side : undefined,
    target_reps: readFiniteNumber(parameters, 'target_reps'),
    target_angle_min_deg: readFiniteNumber(parameters, 'target_min_deg'),
    target_angle_max_deg: readFiniteNumber(parameters, 'target_max_deg'),
    rest_angle_min_deg: readFiniteNumber(parameters, 'rest_min_deg'),
    rest_angle_max_deg: readFiniteNumber(parameters, 'rest_max_deg'),
    hold_duration_seconds: holdMs === undefined ? undefined : holdMs / 1000,
    version: protocol.version,
    approved: protocol.approved_at !== null && protocol.active,
    exercise_type: readNonEmptyString(parameters, 'exercise_type') ?? exercise?.id ?? undefined,
    // The catalog is authoritative for new exercises; legacy protocol
    // parameters may still carry the joint and camera view.
    measured_joint: exercise?.measured_joint ?? readNonEmptyString(parameters, 'measured_joint'),
    camera_view: (() => {
      if (exercise?.camera_view) return exercise.camera_view;
      const camera = readNonEmptyString(parameters, 'camera');
      const view = readNonEmptyString(parameters, 'camera_view');
      if (camera === 'side' || view === 'side') return 'side' as const;
      if (view === 'front') return 'front' as const;
      return undefined;
    })(),
    follow_up_interval_days:
      intervalDays !== undefined && Number.isInteger(intervalDays) ? intervalDays : undefined,
  };
}

export async function loadProtocols(): Promise<DataResult<DemoProtocol[]>> {
  try {
    const [data, exercises] = await Promise.all([
      api.myProtocols(),
      api.getExercises().catch(() => [] as Exercise[]),
    ]);
    if (!Array.isArray(data) || !data.every((p) => p && typeof p.id === 'string')) {
      throw new Error('Unexpected protocol payload');
    }
    const catalog = new Map(exercises.map((exercise) => [exercise.id, exercise]));
    return {
      data: data.map((protocol) => {
        const parameters = protocol.parameters ?? {};
        const exerciseType = readNonEmptyString(parameters, 'exercise_type');
        return toProtocolView(protocol, exerciseType ? (catalog.get(exerciseType) ?? null) : null);
      }),
      source: 'live',
    };
  } catch (error) {
    if (!unavailable(error)) throw error;
    return { data: demoProtocols, source: 'simulated' };
  }
}

/**
 * The backend marks fixture inference by prefixing the model version with
 * `fixture-` (docs/api_contract.md). A successful response is "the API answered",
 * not "a real model measured this": fixture output must keep its SIMULATED label
 * even when it arrives over a live connection.
 */
export function isFixtureModel(modelVersion: string | undefined): boolean {
  return typeof modelVersion === 'string' && modelVersion.startsWith('fixture-');
}

/**
 * Build the replay trace from the metrics the backend stored at
 * completion (`metrics.angle_trace`, additive and PROPOSED in
 * docs/api_contract.md). Malformed entries are dropped, never invented;
 * sessions completed before traces were stored simply yield [].
 * Engine states map onto the replay's three-state sample shape:
 * TARGET_HOLD reads as EXTENDING (it is the far end of the movement),
 * anything else unusable reads as REST with its recorded usability.
 */
export function toAngleTrace(metrics: unknown): AngleSample[] {
  const raw = (metrics as { angle_trace?: unknown } | null)?.angle_trace;
  if (!Array.isArray(raw)) return [];
  const trace: AngleSample[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const sample = item as Record<string, unknown>;
    const timestampMs = sample.timestamp_ms;
    if (typeof timestampMs !== 'number' || !Number.isFinite(timestampMs)) continue;
    const angleDeg = sample.angle_deg;
    trace.push({
      timestamp_ms: timestampMs,
      angle_deg: typeof angleDeg === 'number' && Number.isFinite(angleDeg) ? angleDeg : null,
      usable: sample.usable === true,
      rep_count:
        typeof sample.rep_count === 'number' && Number.isFinite(sample.rep_count)
          ? Math.max(0, Math.floor(sample.rep_count))
          : 0,
      state:
        sample.state === 'RETURNING'
          ? 'RETURNING'
          : sample.state === 'EXTENDING' || sample.state === 'TARGET_HOLD'
            ? 'EXTENDING'
            : 'REST',
    });
  }
  return trace;
}

export async function loadSession(id: string): Promise<DataResult<SessionDetail>> {
  try {
    const session = await api.getSession(id);
    const simulated = isFixtureModel(session.model_version);
    return {
      data: {
        ...session,
        angle_trace: toAngleTrace(session.metrics),
        events: [],
        ...(simulated ? { simulated: true } : {}),
      },
      source: simulated ? 'simulated' : 'live',
    };
  } catch (error) {
    // A real session id the backend answers 404 for is unknown or not this
    // user's: show that, never the fixture dressed up as their session.
    if (isUuid(id) && error instanceof ApiError && error.status === 404) throw error;
    if (!unavailable(error) && !malformedRequest(error)) throw error;
    return { data: demoSessionDetail, source: 'simulated' };
  }
}

/**
 * Map one backend progress item onto the flattened display record.
 *
 * `started_at` is deliberately left unset: the API does not return it yet, and a
 * fabricated date on a clinical record is worse than an honest gap.
 */
export function toSessionRecord(item: SessionSummary): SessionRecord {
  const metrics = (item.metrics ?? {}) as Partial<SessionSummary['metrics']>;
  const finite = (value: unknown): number | undefined =>
    typeof value === 'number' && Number.isFinite(value) ? value : undefined;
  return {
    id: item.session_id,
    protocol_id: item.protocol_id,
    protocol_version: item.protocol_version,
    // Present once the backend supplies it; otherwise left unset, never invented.
    started_at: typeof item.started_at === 'string' ? item.started_at : undefined,
    status: item.status,
    completed_reps: finite(metrics.completed_reps),
    target_reps: finite(metrics.target_reps),
    usable_frame_pct: finite(metrics.usable_frame_pct),
    projected_range_deg: finite(metrics.projected_range_deg),
    projected_knee_angle_min_deg: finite(metrics.projected_knee_angle_min_deg),
    projected_knee_angle_max_deg: finite(metrics.projected_knee_angle_max_deg),
    projected_angle_min_deg: finite(metrics.projected_angle_min_deg),
    projected_angle_max_deg: finite(metrics.projected_angle_max_deg),
    exercise_type: metrics.exercise_type,
    measured_joint: metrics.measured_joint,
    quality_flags: Array.isArray(item.quality_flags) ? item.quality_flags : [],
  };
}

function isProgressItem(value: unknown): value is SessionSummary {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { session_id?: unknown }).session_id === 'string'
  );
}

/**
 * The signed-in patient's own history, from the progress endpoint.
 *
 * Demo mode (no sign-in, backend unreachable, or a fixture identity that is not
 * a UUID) keeps the labelled fixtures. A refusal such as 401 is rethrown rather
 * than answered with fixtures.
 */
export async function loadSessions(): Promise<DataResult<SessionRecord[]>> {
  try {
    const me = await loadMe();
    if (me.source === 'simulated' || me.data.role !== 'patient') {
      return { data: demoSessions, source: 'simulated' };
    }
    return await loadProgress(me.data.id);
  } catch (error) {
    if (!unavailable(error) && !malformedRequest(error)) throw error;
    return { data: demoSessions, source: 'simulated' };
  }
}

export interface SummaryResult extends DataResult<SummaryPayload> {
  /** True when the deterministic fallback was used instead of the LLM. */
  fallback: boolean;
  reason?: string;
}

/** Plain-language reason for a backend deterministic summary; never the raw code. */
const BACKEND_FALLBACK_REASON = 'The language-model provider was not used for this summary';

export async function loadSummary(session: SessionDetail): Promise<SummaryResult> {
  try {
    const data = await api.createSummary(session.session_id);
    // A response that carries `source` says who wrote the words. The backend
    // answers successfully even when it used its own fixed template, so
    // "API responded" must not be read as "AI explained it".
    const templated = data.source === 'deterministic_fallback';
    return {
      data,
      source: session.simulated || isFixtureModel(session.model_version) ? 'simulated' : 'live',
      fallback: templated,
      ...(templated ? { reason: BACKEND_FALLBACK_REASON } : {}),
    };
  } catch (error) {
    // A fixture session's id is not one the backend can look up, so there is
    // no live summary to wait for — describe its stored numbers deterministically
    // rather than surfacing a path-validation message to a patient.
    if (!unavailable(error) && !malformedRequest(error)) throw error;
    const reason =
      error instanceof ApiError ? (error.body.code ?? error.body.detail) : 'Unavailable';
    return {
      data: deterministicSummary(session),
      source: 'simulated',
      fallback: true,
      reason,
    };
  }
}

export async function loadProgress(patientId: string): Promise<DataResult<SessionRecord[]>> {
  try {
    const result = await api.progress(patientId);
    if (typeof result !== 'object' || result === null || !Array.isArray(result.sessions)) {
      throw new Error('Unexpected progress payload');
    }
    const items = result.sessions.filter(isProgressItem);
    // Newest first is not guaranteed without a date; keep the order the API gave.
    return { data: items.map(toSessionRecord), source: 'live' };
  } catch (error) {
    // Fixture patient ids are not UUIDs, so the backend rejects them as a
    // malformed request: that means "no real record to show", not a failure.
    if (!unavailable(error) && !malformedRequest(error)) throw error;
    const patient = demoPatients.find((p) => p.id === patientId) ?? demoPatients[0];
    return { data: patient.sessions, source: 'simulated' };
  }
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: string): boolean {
  return UUID_PATTERN.test(value);
}

/**
 * Keep only catalog entries the backend accepts for a new or edited protocol.
 *
 * The catalog can carry disabled entries (retired or not-yet-live exercises);
 * the editor must not offer them, and a draft built on one must not save.
 */
export function filterEnabledExercises(exercises: Exercise[]): Exercise[] {
  return exercises.filter((exercise) => exercise.enabled === true);
}

/**
 * The exercise a draft belongs to, resolved through the catalog.
 *
 * A new draft carries the exercise explicitly. An existing protocol whose
 * parameters predate `exercise_type` is read by the backend as knee extension
 * (its default), so the editor resolves that rather than blocking the edit.
 * An unknown id fails closed: the caller shows the problem and disables save
 * instead of guessing a joint or a band direction.
 */
export function resolveProtocolExercise(
  draft: DemoProtocol,
  exercises: Exercise[],
): Exercise | undefined {
  const exerciseType = draft.exercise_type ?? (isUuid(draft.id) ? 'knee_extension' : undefined);
  return exercises.find((exercise) => exercise.id === exerciseType);
}

/**
 * Fill the fields a catalog-backed draft is missing without overwriting anything
 * the clinician or the stored protocol already says. Used when the catalog
 * arrives after the draft (or after an older protocol row without
 * `exercise_type`/camera), so the editor shows the real exercise and camera.
 */
export function withCatalogDefaults(draft: DemoProtocol, exercises: Exercise[]): DemoProtocol {
  // A new draft is never silently bound to the first exercise: the screen
  // adopts the catalog entry explicitly when it creates the draft.
  if (draft.id === 'new-protocol') return draft;
  if (!isUuid(draft.id)) return draft;
  const exercise = resolveProtocolExercise(draft, exercises);
  if (!exercise) return draft;
  if (draft.exercise_type && draft.camera_view && draft.measured_joint) return draft;
  return {
    ...draft,
    exercise_type: draft.exercise_type ?? exercise.id,
    camera_view: draft.camera_view ?? exercise.camera_view,
    measured_joint: draft.measured_joint ?? exercise.measured_joint,
  };
}

/** A blank new-protocol draft before the catalog is available. */
export function emptyProtocolDraft(): DemoProtocol {
  return { id: 'new-protocol', name: 'New protocol', version: 0, approved: false };
}

/**
 * A new-protocol draft bound to one catalog entry: the exercise is fixed, the
 * name defaults to the exercise name and the camera to the exercise's view.
 * No clinical bands are invented here — the clinician supplies them.
 */
export function newProtocolDraft(
  exercise: Exercise,
  side: 'left' | 'right' = 'left',
): DemoProtocol {
  return {
    id: 'new-protocol',
    name: exercise.name,
    side,
    version: 0,
    approved: false,
    camera_view: exercise.camera_view,
    exercise_type: exercise.id,
    measured_joint: exercise.measured_joint,
  };
}

/**
 * Bind a draft to a different catalog exercise, used when the clinician picks a
 * new one for a protocol that does not exist yet. The name and camera are the
 * exercise's defaults; band values are left as the clinician entered them.
 */
export function withExercise(draft: DemoProtocol, exercise: Exercise): DemoProtocol {
  return {
    ...draft,
    exercise_type: exercise.id,
    measured_joint: exercise.measured_joint,
    camera_view: exercise.camera_view,
    name: exercise.name,
  };
}

/** Direction-specific wording for the two band pairs. */
export interface BandRangeLabels {
  restRangeLabel: string;
  targetRangeLabel: string;
  helpText: string;
}

/**
 * The rest range is the start position; the target range is the full range.
 * Whether that is the lower or the higher angle depends on the exercise's
 * direction, so the labels cannot be shared across exercises: for an opening
 * movement the target is the larger angle, for a closing movement it is the
 * smaller one.
 */
export function bandRangeLabels(direction: Exercise['direction']): BandRangeLabels {
  return direction === 'opens'
    ? {
        restRangeLabel: 'Rest range — start (lower angles)',
        targetRangeLabel: 'Target range — full (higher angles)',
        helpText:
          'Opening exercise: the target range is the larger (full) angle and the rest range is the smaller (start) angle.',
      }
    : {
        restRangeLabel: 'Rest range — start (higher angles)',
        targetRangeLabel: 'Target range — full (lower angles)',
        helpText:
          'Closing exercise: the target range is the smaller (full) angle and the rest range is the larger (start) angle.',
      };
}

/**
 * Client-side guard for the editor: every required value must be present and
 * the target band must lie beyond the rest band in the direction the exercise
 * moves. Returns a user-facing message, or null when the draft is savable.
 *
 * The backend re-checks this with 422; the UI disables save so the clinician
 * gets the reason instead of a failed request. Direction is read from the
 * catalog, never inferred from the numbers.
 */
export function protocolDraftProblem(draft: DemoProtocol, exercises: Exercise[]): string | null {
  const exercise = resolveProtocolExercise(draft, exercises);
  if (!draft.exercise_type) {
    return isUuid(draft.id)
      ? 'The exercise for this protocol is not in the catalog; choose it again.'
      : 'Choose an enabled exercise for this protocol.';
  }
  if (!exercise) return 'The exercise is not in the catalog; choose it again.';
  if (!draft.side) return 'Choose the target side (left or right).';
  if (draft.target_reps === undefined) return 'Enter the target repetitions.';
  if (draft.target_angle_min_deg === undefined || draft.target_angle_max_deg === undefined) {
    return 'Enter both the target range minimum and maximum.';
  }
  if (draft.rest_angle_min_deg === undefined || draft.rest_angle_max_deg === undefined) {
    return 'Enter both the rest range minimum and maximum.';
  }
  if (draft.target_angle_min_deg >= draft.target_angle_max_deg) {
    return 'The target range minimum must be lower than its maximum.';
  }
  if (draft.rest_angle_min_deg >= draft.rest_angle_max_deg) {
    return 'The rest range minimum must be lower than its maximum.';
  }
  if (exercise.direction === 'opens') {
    if (draft.target_angle_min_deg <= draft.rest_angle_max_deg) {
      return 'For this opening exercise, the target range must start above the rest range.';
    }
  } else if (draft.target_angle_max_deg >= draft.rest_angle_min_deg) {
    return 'For this closing exercise, the target range must end below the rest range.';
  }
  return null;
}

/**
 * Display protocol -> the flat `parameters` map the backend validates
 * (`_protocol_configuration`). Only values the clinician actually entered are
 * sent: a missing rest or target value is left out so the server's own 422
 * names it, rather than this mapper inventing a clinical setting.
 *
 * `exercise_type` and `side` are always part of the contract: without them the
 * server would fall back to knee_extension/left, silently converting an elbow
 * protocol. When `currentParameters` is supplied (the stored parameters of the
 * protocol being versioned) they are the base, so a key this editor does not
 * know about is not dropped; the backend also merges the patch into the stored
 * map and rejects a different `exercise_type`.
 */
export function toProtocolParameters(
  draft: DemoProtocol,
  currentParameters: Record<string, unknown> = {},
): Record<string, unknown> {
  const next: Record<string, unknown> = { ...currentParameters };
  if (draft.exercise_type) next.exercise_type = draft.exercise_type;
  if (draft.side) next.side = draft.side;
  if (draft.rest_angle_min_deg !== undefined) next.rest_min_deg = draft.rest_angle_min_deg;
  if (draft.rest_angle_max_deg !== undefined) next.rest_max_deg = draft.rest_angle_max_deg;
  if (draft.target_reps !== undefined) next.target_reps = draft.target_reps;
  if (draft.target_angle_min_deg !== undefined) next.target_min_deg = draft.target_angle_min_deg;
  if (draft.target_angle_max_deg !== undefined) next.target_max_deg = draft.target_angle_max_deg;
  if (draft.hold_duration_seconds !== undefined) {
    next.hold_ms = Math.round(draft.hold_duration_seconds * 1000);
  }
  if (draft.camera_view) next.camera = draft.camera_view;
  // Optional schedule interval: sent only when the clinician entered one.
  if (draft.follow_up_interval_days !== undefined) {
    next.follow_up_interval_days = draft.follow_up_interval_days;
  }
  return next;
}

export interface ProtocolSaveResult {
  /** The row the backend returned, mapped for display. */
  protocol: DemoProtocol;
  /** False for in-memory storage: the UI must not say the change was saved. */
  persisted: boolean;
}

/**
 * Save a clinician's edit as a new protocol version through the real endpoints.
 * Only call this with a real patient UUID (and, when updating, a real protocol
 * UUID): fixture ids would be rejected by the backend and must stay local.
 * Validation (422) and ownership (404/403) errors propagate to the caller.
 */
export async function saveProtocolVersion(args: {
  patientId: string;
  draft: DemoProtocol;
  /**
   * The stored parameters of the protocol being versioned, when the caller has
   * them. They are the base of the patch so a key this editor does not know
   * about is not dropped client-side; the backend merge is the real guard.
   */
  currentParameters?: Record<string, unknown>;
}): Promise<ProtocolSaveResult> {
  const { patientId, draft, currentParameters } = args;
  // A real protocol id means "new version of this protocol"; anything else
  // (a fixture id) starts a new protocol for the patient.
  const saved = isUuid(draft.id)
    ? await api.updateProtocol(draft.id, {
        parameters: toProtocolParameters(draft, currentParameters),
      })
    : await api.createProtocol({
        patient_id: patientId,
        protocol_name: draft.name,
        parameters: toProtocolParameters(draft, currentParameters),
      });
  return { protocol: toProtocolView(saved), persisted: saved.persisted === true };
}

export async function loadMe(): Promise<
  DataResult<{ id: string; role: string; display_name: string | null }>
> {
  try {
    return { data: await api.me(), source: 'live' };
  } catch (error) {
    if (!unavailable(error)) throw error;
    return {
      data: { id: 'demo-user', role: 'patient', display_name: 'Demo user' },
      source: 'simulated',
    };
  }
}

// ---------------------------------------------------------------------------
// Additive endpoints (docs/api_contract.md, accepted 2026-12-17). Same rules as
// `loadSessions`: demo mode (no sign-in, backend unreachable, or the wrong
// role) keeps labelled fixtures; a real refusal is rethrown, never masked.
// ---------------------------------------------------------------------------

async function signedInAs(role: 'patient' | 'clinician'): Promise<boolean> {
  const me = await loadMe();
  return me.source === 'live' && me.data.role === role;
}

function demoAssignedPatients(): AssignedPatient[] {
  return demoPatients.map((p) => ({ patient_id: p.id, display_name: p.display_name }));
}

/** The signed-in clinician's active patient assignments. */
export async function loadAssignedPatients(): Promise<DataResult<AssignedPatient[]>> {
  try {
    if (!(await signedInAs('clinician')))
      return { data: demoAssignedPatients(), source: 'simulated' };
    const result = await api.assignedPatients();
    if (!result || !Array.isArray(result.patients)) throw new Error('Unexpected patient list');
    return { data: result.patients, source: 'live' };
  } catch (error) {
    if (!unavailable(error) && !malformedRequest(error)) throw error;
    return { data: demoAssignedPatients(), source: 'simulated' };
  }
}

/** Demo overview derived only from the labelled fixtures; no interval is invented. */
function demoFollowUpOverview(): FollowUpOverview {
  const now = Date.now();
  const patients: FollowUpPatient[] = demoPatients.map((p) => {
    const completed = p.sessions.filter(
      (session) => session.status === 'completed' && session.started_at,
    );
    const last = completed.reduce<(typeof completed)[number] | undefined>(
      (latest, session) =>
        !latest || Date.parse(session.started_at!) > Date.parse(latest.started_at!)
          ? session
          : latest,
      undefined,
    );
    return {
      patient_id: p.id,
      display_name: p.display_name,
      completed_session_count: completed.length,
      last_completed_session: last
        ? {
            session_id: last.id,
            started_at: last.started_at!,
            protocol_id: last.protocol_id ?? '',
            protocol_version: last.protocol_version ?? 1,
            quality_flags: last.quality_flags ?? [],
          }
        : null,
      days_since_last_session: last
        ? Math.max(0, Math.floor((now - Date.parse(last.started_at!)) / 86_400_000))
        : null,
      active_protocol: null,
      follow_up_status: last ? 'no_interval_set' : 'no_sessions_recorded',
    };
  });
  return {
    clinician_id: 'demo-clinician',
    generated_at: new Date(now).toISOString(),
    patients,
    persisted: false,
  };
}

/** Who has recorded sessions recently, against the clinician-set interval. */
export async function loadFollowUpOverview(): Promise<DataResult<FollowUpOverview>> {
  try {
    if (!(await signedInAs('clinician')))
      return { data: demoFollowUpOverview(), source: 'simulated' };
    const result = await api.followUpOverview();
    if (!result || !Array.isArray(result.patients)) throw new Error('Unexpected follow-up payload');
    return { data: result, source: 'live' };
  } catch (error) {
    if (!unavailable(error) && !malformedRequest(error)) throw error;
    return { data: demoFollowUpOverview(), source: 'simulated' };
  }
}

/**
 * The dated review record for one completed session. `null` in demo mode or
 * for a fixture session id: there is no stored record, and none is invented.
 */
export async function loadReviewRecord(
  sessionId: string,
): Promise<DataResult<ReviewRecord | null>> {
  if (!isUuid(sessionId)) return { data: null, source: 'simulated' };
  try {
    const record = await api.reviewRecord(sessionId);
    return { data: record, source: record.context.simulated ? 'simulated' : 'live' };
  } catch (error) {
    if (!unavailable(error) && !malformedRequest(error)) throw error;
    return { data: null, source: 'simulated' };
  }
}

/** Printable markdown of the same record; throws when it cannot be produced. */
export async function loadReviewRecordMarkdown(sessionId: string): Promise<string> {
  return api.reviewRecordMarkdown(sessionId);
}

/** Stored per-repetition events; an empty list in demo mode or for fixture ids. */
export async function loadRepEvents(sessionId: string): Promise<DataResult<RepEventItem[]>> {
  if (!isUuid(sessionId)) return { data: [], source: 'simulated' };
  try {
    const result = await api.repEvents(sessionId);
    return {
      data: Array.isArray(result.rep_events) ? result.rep_events : [],
      source: result.simulated ? 'simulated' : 'live',
    };
  } catch (error) {
    if (!unavailable(error) && !malformedRequest(error)) throw error;
    return { data: [], source: 'simulated' };
  }
}

/**
 * Newest completed live session for the signed-in patient, so navigation can
 * open a real record instead of the `session-demo-1` fixture. `undefined` in
 * demo mode or when nothing has been completed yet.
 */
export async function loadLatestCompletedSessionId(): Promise<string | undefined> {
  try {
    const sessions = await loadSessions();
    if (sessions.source !== 'live') return undefined;
    const dated = sessions.data.filter(
      (session) => session.status === 'completed' && session.started_at,
    );
    dated.sort((a, b) => Date.parse(b.started_at!) - Date.parse(a.started_at!));
    return dated[0]?.id;
  } catch {
    return undefined;
  }
}

/**
 * The protocol the clinician editor should version for this patient: their most
 * recently approved active protocol. `null` for a live patient with none, so the
 * editor starts empty instead of pre-filling demo angles as if they were a
 * clinician's settings. Fixture patients keep the demo protocol.
 */
export async function loadPatientProtocol(
  patientId: string,
): Promise<DataResult<DemoProtocol | null>> {
  if (!isUuid(patientId)) return { data: demoProtocols[0], source: 'simulated' };
  try {
    const protocols = await api.patientProtocols(patientId);
    const approvedAt = (p: Protocol) => (p.approved_at ? Date.parse(p.approved_at) || 0 : 0);
    const active = protocols
      .filter((p) => p.active)
      .sort((a, b) => approvedAt(b) - approvedAt(a) || b.version - a.version);
    return { data: active[0] ? toProtocolView(active[0]) : null, source: 'live' };
  } catch (error) {
    if (!unavailable(error) && !malformedRequest(error)) throw error;
    return { data: demoProtocols[0], source: 'simulated' };
  }
}

/**
 * Records patients shared with the signed-in clinician, newest first. Demo mode
 * has none: no share is invented for fixture data.
 */
export async function loadSharedRecords(): Promise<DataResult<SharedRecord[]>> {
  try {
    if (!(await signedInAs('clinician'))) return { data: [], source: 'simulated' };
    const result = await api.sharedRecords();
    return { data: Array.isArray(result.records) ? result.records : [], source: 'live' };
  } catch (error) {
    if (!unavailable(error) && !malformedRequest(error)) throw error;
    return { data: [], source: 'simulated' };
  }
}

export { demoPatients, demoProtocols, demoSessions };
