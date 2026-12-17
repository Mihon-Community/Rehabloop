/** Shared wire types. Keep in sync with docs/api_contract.md and backend schemas. */

export type SessionStatus =
  'draft' | 'ready' | 'active' | 'paused' | 'completed' | 'aborted' | 'review_required';

export type RepState = 'REST' | 'EXTENDING' | 'TARGET_HOLD' | 'RETURNING' | 'INVALID' | 'PAUSED';

export interface Quality {
  usable: boolean;
  reason: string | null;
  confidence: number | null;
}

/** Additive optional live landmark; normalized 0-1, transient, not persisted. */
export interface StreamLandmark {
  x: number;
  y: number;
  confidence: number;
  valid: boolean;
}

export interface FrameEvent {
  type: 'frame';
  session_id: string;
  sequence: number;
  timestamp_ms: number;
  image_b64: string;
}

export interface MeasurementEvent {
  type: 'measurement';
  sequence: number;
  timestamp_ms: number;
  projected_knee_angle_deg: number;
  /** Generic measured angle for non-knee exercises; null for knee rows. */
  projected_angle_deg?: number | null;
  exercise_type?: string;
  measured_joint?: string;
  side?: 'left' | 'right';
  camera_view?: 'side' | 'front';
  rep_count: number;
  state: RepState;
  quality: Quality;
  model_version: string;
  simulated?: boolean;
  landmarks?: Record<string, StreamLandmark>;
}

export interface QualityWarningEvent {
  type: 'quality_warning';
  sequence: number;
  timestamp_ms?: number;
  reason: string;
  message: string;
  rep_count: number;
  model_version?: string;
  simulated?: boolean;
  landmarks?: Record<string, StreamLandmark>;
}

export interface VoiceCueEvent {
  type: 'voice_cue';
  cue_id: string;
  text: string;
  audio_url: string | null;
  sequence: number;
  timestamp_ms: number;
  simulated: boolean;
}

export interface StreamErrorEvent {
  type: 'error';
  code: string;
  message: string;
}

export interface Profile {
  id: string;
  role: 'patient' | 'clinician' | 'admin';
  display_name: string;
}

export interface Protocol {
  id: string;
  patient_id: string;
  clinician_id: string;
  protocol_name: string;
  version: number;
  parameters: Record<string, unknown>;
  approved_at: string | null;
  active: boolean;
  persisted?: boolean;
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

export interface SessionSummary {
  session_id: string;
  protocol_id: string;
  protocol_version: number;
  model_version: string;
  keypoint_mapping_version: string;
  analytics_version: string;
  status: SessionStatus;
  metrics: {
    completed_reps: number;
    target_reps: number;
    projected_knee_angle_min_deg: number;
    projected_knee_angle_max_deg: number;
    /** Generic measured-angle keys; present for non-knee sessions. */
    projected_angle_min_deg?: number;
    projected_angle_max_deg?: number;
    exercise_type?: string;
    measured_joint?: string;
    side?: 'left' | 'right';
    camera_view?: 'side' | 'front';
    projected_range_deg: number;
    target_range_hit_count: number;
    median_rep_duration_seconds: number;
    usable_frame_pct: number;
  };
  quality_flags: string[];
  raw_video_stored: false;
  persisted?: boolean;
  stream_token?: string | null;
  /** First start time (UTC ISO-8601), or null before the session starts. */
  started_at?: string | null;
  /** Exercise catalog id and measured joint, when the backend supplies them. */
  exercise_type?: string;
  measured_joint?: string;
  side?: 'left' | 'right' | 'unknown';
  camera_view?: 'side' | 'front';
}

export interface SummaryPayload {
  headline: string;
  what_was_measured: string;
  observed_values: string[];
  data_quality_note: string;
  clinician_review_note: string;
  /** Provenance, added by the backend. Absent on local fixture summaries. */
  source?: 'nvidia' | 'deterministic_fallback';
  model_id?: string | null;
  /** Fixed non-clinical disclaimer written by the backend, never by the model. */
  disclaimer?: string;
  persisted?: boolean;
  /** null: no comparable earlier session, or a summary cached before this existed. */
  comparison?: SummaryComparison | null;
  /** null: fewer than two earlier comparable sessions, or a summary cached before this existed. */
  baseline?: SessionBaseline | null;
  /** null: no shadow pattern verdict for this session (see ExercisePatternSummary). */
  exercise_pattern?: ExercisePatternSummary | null;
}

/**
 * The earlier session a summary compared against. The backend chooses it (same
 * patient, completed, earlier, same protocol id/version and measurement
 * versions); the client never picks one. Metrics are that session's canonical
 * stored values. No difference or interpretation is computed anywhere.
 */
export interface SummaryComparison {
  previous_session_id: string;
  previous_started_at: string;
  protocol_id: string;
  protocol_version: number;
  model_version: string;
  keypoint_mapping_version: string;
  analytics_version: string;
  metrics: Partial<SessionSummary['metrics']>;
  quality_flags: string[];
}

/**
 * Shadow movement-pattern verdict for a session. Counts over the vision
 * service's shadow-classifier windows recorded during the session: how
 * many windows were analysed, how many matched the pattern family, and
 * the median confidence of the matching windows. Pattern description
 * only — no clinical meaning is attached. Null for simulated-input
 * sessions, exercises without a family bundle, and summaries cached
 * before this field existed.
 */
export interface ExercisePatternSummary {
  pattern_class: string;
  n_windows: number;
  family_windows: number;
  median_confidence: number | null;
}

/** One metric's distribution over earlier comparable sessions. */
export interface MetricBaseline {
  n: number;
  median: number;
  q1: number;
  q3: number;
  minimum: number;
  maximum: number;
}

/** Metric keys the backend summarises into a baseline (docs/api_contract.md). */
export type BaselineMetricKey =
  | 'completed_reps'
  | 'target_reps'
  | 'projected_angle_min_deg'
  | 'projected_angle_max_deg'
  | 'usable_frame_pct'
  | 'median_rep_duration_seconds';

/**
 * Distribution of stored metrics over all of the patient's earlier
 * comparable completed sessions (same selection identity as the
 * comparison, but every readable earlier session). Descriptive
 * statistics over stored values only; no change over time is calculated
 * or ranked. Null with fewer than two earlier sessions, and for older
 * cached summaries generated before baseline metadata was recorded.
 */
export interface SessionBaseline {
  session_count: number;
  protocol_id: string;
  protocol_version: number;
  model_version: string;
  keypoint_mapping_version: string;
  analytics_version: string;
  metrics: Partial<Record<BaselineMetricKey, MetricBaseline>>;
}

/** GET /patients/{id}/progress. Items omit the session start time (not in the API yet). */
export interface ProgressResponse {
  patient_id: string;
  sessions: SessionSummary[];
  persisted?: boolean;
}

/** Body for POST /protocols; parameters use the flat keys the backend validates. */
export interface CreateProtocolRequest {
  patient_id: string;
  protocol_name: string;
  parameters: Record<string, unknown>;
}

export interface UpdateProtocolRequest {
  parameters?: Record<string, unknown>;
  active?: boolean;
}

export interface ApiErrorBody {
  detail: string;
  code?: string;
}

export type Role = 'patient' | 'clinician';

/**
 * Flattened display shape for the screens that render a protocol. Live rows are
 * mapped from `Protocol` above by `toProtocolView` in `lib/data.ts`; demo
 * fixtures supply the same shape directly.
 *
 * Everything the clinician configures is optional because it lives in
 * `Protocol.parameters`, a free-form map the backend does not type. Screens must
 * therefore handle absence rather than assume a field is present — rendering
 * `undefined` as if it were data is what previously hid a real protocol.
 * `instructions`, `stop_instructions` and `notes` have no backend equivalent at
 * all and are only ever set by fixtures; never synthesise them for live data,
 * since that would be inventing clinical text.
 */
export interface DemoProtocol {
  id: string;
  name: string;
  side?: 'left' | 'right';
  target_reps?: number;
  target_angle_min_deg?: number;
  target_angle_max_deg?: number;
  /** Starting-position range; the backend requires it to start a session. */
  rest_angle_min_deg?: number;
  rest_angle_max_deg?: number;
  hold_duration_seconds?: number;
  instructions?: string;
  stop_instructions?: string;
  version: number;
  approved: boolean;
  camera_view?: 'side' | 'front';
  /** Exercise catalog id; absent on legacy rows, which default to knee extension. */
  exercise_type?: string;
  measured_joint?: string;
  notes?: string;
  /** Optional clinician-set schedule interval (whole days, 1–365); never defaulted. */
  follow_up_interval_days?: number;
}

export interface SessionRecord {
  id: string;
  protocol_id: string;
  protocol_version: number;
  /**
   * Optional: the backend does not return a session start time yet, and a date
   * must never be invented. Use formatSessionDate() to display it.
   */
  started_at?: string;
  status: SessionStatus;
  completed_reps?: number;
  /** Configured target recorded with the session, when the API supplies it. */
  target_reps?: number;
  usable_frame_pct?: number;
  projected_range_deg?: number;
  /** Generic measured-angle keys; present for non-knee sessions. */
  projected_angle_min_deg?: number;
  projected_angle_max_deg?: number;
  /** Rounded projected 2D estimates from one camera view. */
  projected_knee_angle_min_deg?: number;
  projected_knee_angle_max_deg?: number;
  exercise_type?: string;
  measured_joint?: string;
  quality_flags: string[];
}

export interface AngleSample {
  timestamp_ms: number;
  angle_deg: number | null;
  usable: boolean;
  rep_count: number;
  state: 'REST' | 'EXTENDING' | 'RETURNING';
}

export type SessionEvent = MeasurementEvent | QualityWarningEvent | VoiceCueEvent;

/** GET /sessions/{id} plus the recorded angle trace used by the Movement Replay. */
export interface SessionDetail extends SessionSummary {
  angle_trace: AngleSample[];
  events: SessionEvent[];
  simulated?: boolean;
}

/** Where a screen's data came from — drives the SIMULATED badge. */
export type DataSource = 'live' | 'simulated';

export interface DataResult<T> {
  data: T;
  source: DataSource;
}

// ---------------------------------------------------------------------------
// PROPOSED backend additions (docs/api_contract.md, pending review).
// ---------------------------------------------------------------------------

/** GET /api/v1/clinicians/me/patients — the caller's active assignments. */
export interface AssignedPatient {
  patient_id: string;
  display_name: string | null;
}

export interface AssignedPatientsResponse {
  clinician_id: string;
  patients: AssignedPatient[];
  persisted: boolean;
}

/**
 * When sessions were recorded relative to a clinician-set interval. Never a
 * statement about the measurements or the patient's clinical status.
 */
export type FollowUpStatus =
  'overdue' | 'no_sessions_recorded' | 'no_interval_set' | 'within_interval';

export interface FollowUpPatient {
  patient_id: string;
  display_name: string | null;
  completed_session_count: number;
  last_completed_session: {
    session_id: string;
    started_at: string;
    protocol_id: string;
    protocol_version: number;
    quality_flags: string[];
  } | null;
  days_since_last_session: number | null;
  active_protocol: {
    protocol_id: string;
    protocol_name: string;
    version: number;
    approved_at: string | null;
    follow_up_interval_days: number | null;
  } | null;
  follow_up_status: FollowUpStatus;
}

/** GET /api/v1/clinicians/me/follow-up */
export interface FollowUpOverview {
  clinician_id: string;
  generated_at: string;
  patients: FollowUpPatient[];
  persisted: boolean;
}

/** GET /api/v1/sessions/{id}/rep-events — counted repetitions only. */
export interface RepEventItem {
  rep_index: number;
  /** Stream frame clock (frame timestamp_ms), in milliseconds. */
  start_ms: number | null;
  end_ms: number | null;
  /** Rounded 2D projected estimates from a single camera view. */
  projected_angle_min_deg: number | null;
  projected_angle_max_deg: number | null;
}

export interface RepEventsResponse {
  session_id: string;
  session_status: string;
  rep_events: RepEventItem[];
  simulated: boolean;
  persisted: boolean;
}

export interface ReviewMeasureValue {
  value: number | null;
  display: string;
}

export interface ReviewMeasureRow {
  key: string;
  label: string;
  unit: string;
  note: string;
  current: ReviewMeasureValue;
  previous: ReviewMeasureValue | null;
}

/** GET /api/v1/sessions/{id}/review-record — built only from stored data. */
export interface ReviewRecord {
  schema_version: string;
  context: {
    session_id: string;
    patient_id: string;
    protocol: { id: string; name: string | null; version: number };
    current_started_at: string | null;
    current_ended_at: string | null;
    persisted: boolean;
    simulated: boolean;
    model_version: string;
    keypoint_mapping_version: string;
    analytics_version: string;
  };
  previous: {
    session_id: string;
    started_at: string;
    ended_at: string | null;
    quality_flags: string[];
    quality_notes: string[];
  } | null;
  measures: ReviewMeasureRow[];
  quality: { usable_frame_pct: number | null; notes: string[]; flags: string[] };
  rep_count_stored: number;
  review_context: {
    statement: string;
    comparison_note: string;
    clinician_review_note: string;
    disclaimer: string;
  };
}

/** POST /api/v1/sessions/{id}/share — patient shares a completed session. */
export interface ShareResponse {
  session_id: string;
  shared_at: string;
  shared_with: { clinician_id: string; display_name: string | null }[];
  persisted: boolean;
}

/** One record a patient shared with the calling clinician. */
export interface SharedRecord {
  session_id: string;
  patient_id: string;
  patient_display_name: string | null;
  session_started_at: string | null;
  session_status: string | null;
  shared_at: string;
  viewed_at: string | null;
}

/** GET /api/v1/clinicians/me/shared-records */
export interface SharedRecordsResponse {
  clinician_id: string;
  records: SharedRecord[];
  unviewed_count: number;
  persisted: boolean;
}
