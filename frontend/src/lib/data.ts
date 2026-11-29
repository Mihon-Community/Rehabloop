import { api, ApiError } from './api';
import {
  demoPatients,
  demoProtocols,
  demoSessionDetail,
  demoSessions,
  deterministicSummary,
} from './mocks/fixtures';
import type {
  DataResult,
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
export function toProtocolView(protocol: Protocol): DemoProtocol {
  const parameters = protocol.parameters ?? {};
  const side = readNonEmptyString(parameters, 'side');
  const holdMs = readFiniteNumber(parameters, 'hold_ms');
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
    camera_view: readNonEmptyString(parameters, 'camera') === 'side' ? 'side' : undefined,
  };
}

export async function loadProtocols(): Promise<DataResult<DemoProtocol[]>> {
  try {
    const data = await api.myProtocols();
    if (!Array.isArray(data) || !data.every((p) => p && typeof p.id === 'string')) {
      throw new Error('Unexpected protocol payload');
    }
    return { data: data.map(toProtocolView), source: 'live' };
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

export async function loadSession(id: string): Promise<DataResult<SessionDetail>> {
  try {
    const session = await api.getSession(id);
    const simulated = isFixtureModel(session.model_version);
    // The contract's SessionSummary has no trace yet; never invent one.
    return {
      data: { ...session, angle_trace: [], events: [], ...(simulated ? { simulated: true } : {}) },
      source: simulated ? 'simulated' : 'live',
    };
  } catch (error) {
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
 * Display protocol -> the flat `parameters` map the backend validates
 * (`_protocol_configuration`). Only values the clinician actually entered are
 * sent: a missing rest or target value is left out so the server's own 422
 * names it, rather than this mapper inventing a clinical setting.
 *
 * A PATCH replaces the whole `parameters` map on the server, so keys the editor
 * does not control (for example dwell or minimum-rep timing) fall back to the
 * backend defaults when a protocol is saved from here.
 */
export function toProtocolParameters(draft: DemoProtocol): Record<string, unknown> {
  const next: Record<string, unknown> = {};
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
}): Promise<ProtocolSaveResult> {
  const { patientId, draft } = args;
  // A real protocol id means "new version of this protocol"; anything else
  // (a fixture id) starts a new protocol for the patient.
  const saved = isUuid(draft.id)
    ? await api.updateProtocol(draft.id, { parameters: toProtocolParameters(draft) })
    : await api.createProtocol({
        patient_id: patientId,
        protocol_name: draft.name,
        parameters: toProtocolParameters(draft),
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

export { demoPatients, demoProtocols, demoSessions };
