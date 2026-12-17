# RehabLoop API contract — SHARED SOURCE OF TRUTH

Owner: **both developers**. Steve mocks against this document; Lennox implements
against it. **Any change to the HTTP endpoints, WebSocket events, error codes or
state names requires a PR that is explicitly approved by both Steve and Lennox.**
Update this file in the same PR as the code. See `GIT_WORKFLOW.md`.

This contract defines the current API. All paths are relative to the API base
URL (`VITE_API_BASE_URL`, default `http://localhost:8000`). All
protected routes require an authenticated user; the backend verifies role and
patient-clinician assignment on the server. The UI may hide controls but is
**never** an authorization control.

## Current implementation status (feature/lennox)

The `feature/lennox` branch implements the documented HTTP handlers and the
session WebSocket flow, including the transient `landmarks` on measurement and
quality_warning events and the optional `voice_cue` event. Fixture-derived
events carry `simulated: true`, and session summaries identify the fixture
model version; there is no placeholder success response. The live stream also
uses `movenet` for real CPU inference when both the backend and vision service
are set to that mode; `sapien`/Meta Sapiens2 is not a supported vision mode.
The branch's additive contract details (the landmark/audio details, the
`started_at`/`comparison`/`baseline`/`exercise_pattern` fields, the
multi-exercise catalog and the remaining additive surface) are collected under
**Additive v1 fields (accepted)** below; Steve approved that acceptance on
2026-12-17 (recorded by Lennox, see `TASK_TRACKER.md`). Merging into `develop`
still follows the change-control steps below.

## Vision modes and stream payload

- `VISION_MODE` is `fixture` or `movenet` only. `fixture` replays labelled synthetic keypoints (`simulated: true`, model version `fixture-*`); `movenet` runs real MoveNet SinglePose Lightning on CPU (`simulated: false`, model `movenet-singlepose-lightning`). `sapien`/Meta Sapiens2 is not a mode; the backend literal and vision service reject it.
- The backend's `VISION_MODE` labels the session/model version and must match the vision service. The default/dev stack is fixture; the CPU overlay sets both to movenet. The vision service fails closed if the model is missing/invalid; there is no fixture fallback.
- Measurement/quality_warning events add optional transient `landmarks` (selected hip/knee/ankle, normalized 0–1, `{x, y, confidence, valid}`) and optional `voice_cue` (fixed text plus `audio_url`). Landmarks are live-only and never persisted. Clients render landmarks over the live camera and must fetch `audio_url` with the session bearer token; captions are the fallback.

## HTTP endpoints

| Method / path | Purpose | Authorization | Body | Success |
|---|---|---|---|---|
| `GET /api/v1/me` | Current profile and role | Authenticated user | — | `{id, role, display_name}` |
| `GET /api/v1/patients/me/protocols` | Protocols assigned to the patient | Patient sees own assigned protocols | — | `Protocol[]` |
| `POST /api/v1/protocols` | Create a protocol | Clinician with active link to patient | `CreateProtocolRequest` | `Protocol` |
| `PATCH /api/v1/protocols/{id}` | New protocol version / status change | Assigned clinician only | `UpdateProtocolRequest` | `Protocol` |
| `POST /api/v1/sessions` | Create session in `draft` | Patient with assigned protocol, or clinician demo | `{protocol_id}` | `SessionSummary` |
| `POST /api/v1/sessions/{id}/start` | Confirm consent + setup, start | Session owner, valid consent required | `{consent_record_id, camera_checks_passed}` | `SessionSummary` |
| `WS /api/v1/sessions/{id}/stream` | Frames in, pose/metric events out | Short-lived session token bound to user + session | binary frame or `FrameEvent` | `MeasurementEvent` / `QualityWarningEvent` |
| `POST /api/v1/sessions/{id}/complete` | Finalize aggregates, stop worker | Session owner or authorized clinician | `{reason?}` | `SessionSummary` |
| `GET /api/v1/sessions/{id}` | Fetch session summary | Patient owner or assigned clinician | — | `SessionSummary` |
| `GET /api/v1/patients/{id}/progress` | Comparable session trends | Assigned clinician or patient owner | — | `{patient_id, sessions[]}` |
| `POST /api/v1/sessions/{id}/summary` | Generate / regenerate controlled summary | Patient owner or assigned clinician | `{regenerate?}` | `SummaryPayload` |
| `GET /api/v1/health` | Service health, no sensitive data | Public / internal | — | `{status, service, version, mode}` |

Vision service (separate, private): `GET /health` and `POST /infer`. It is not a
public API and is called by the backend movement pipeline, not directly by the
browser in the production topology.

### Naming and versioning rules

- All business endpoints are prefixed `/api/v1`. Only `GET /api/v1/health` is public.
- IDs are UUIDs. Timestamps are UTC ISO-8601 in HTTP bodies and integer
  milliseconds since session start in WebSocket events.
- Record `model_version`, `keypoint_mapping_version` and `analytics_version` on
  every session. Never mix versions inside one session without a review flag.
- `raw_video_stored` is always `false` in the MVP.

## WebSocket event contract

Transport uses a session-specific streaming token. Do **not** put a service-role
key or a long-lived user token in the URL. Enforce sequence numbers and
timestamps to reject duplicate, stale or out-of-order frames; enforce per-user
frame-rate and concurrency limits. Use binary frames or a compact encoding in
the implementation; the JSON below is the logical contract.

### Client → server: frame

```json
{
  "type": "frame",
  "session_id": "uuid",
  "sequence": 41,
  "timestamp_ms": 12500,
  "image_b64": "<compressed-frame>"
}
```

### Server → client: valid measurement

```json
{
  "type": "measurement",
  "sequence": 41,
  "timestamp_ms": 12500,
  "projected_knee_angle_deg": 67.8,
  "rep_count": 3,
  "state": "RETURNING",
  "quality": {"usable": true, "reason": null, "confidence": 0.89},
  "model_version": "movenet-singlepose-lightning"
}
```

`state` is one of the repetition states below. Angles are **projected 2D
estimates**; the UI must label them as such and round them.

### Server → client: quality failure

```json
{
  "type": "quality_warning",
  "sequence": 42,
  "reason": "ANKLE_LANDMARK_LOW_CONFIDENCE",
  "message": "Move until the full lower leg is visible.",
  "rep_count": 3
}
```

### Simulated events (fixture mode only)

Fixture-derived events carry `"simulated": true` and `model_version` starting
with `fixture-`. The UI must show a visible "SIMULATED" badge. Never present
fixture output as real inference. Steve's mock events in
`frontend/src/lib/mocks/events.ts` follow this rule.

### Server → client: error

```json
{"type": "error", "code": "STREAM_ERROR", "message": "..."}
```

## Error contract

Every non-2xx HTTP response and every error event uses
`{"detail": string, "code": string}` (plus field details for 422 where needed).

| HTTP | Meaning | Client action |
|---|---|---|
| 400 | Invalid request or schema | Show field-specific validation message |
| 401 | Missing or expired authentication | Re-authenticate |
| 403 | Role or patient-assignment denied | Show access denied; log security event |
| 404 | Session/protocol not found or not visible | Show not available; do not reveal existence |
| 409 | Invalid session state transition | Refresh current state and explain |
| 422 | Frame / inference input not usable | Show camera framing or quality help |
| 429 | Rate limit / sampler overflow | Reduce capture rate and retry |
| 502 / 503 | Vision or NVIDIA dependency unavailable | Pause, or use deterministic summary fallback |
| 500 | Unexpected server error with a sanitized response | Retry later; do not display internal error details |
| 501 | Reserved for an endpoint not yet implemented; no current route returns it | Show unavailable; never fake a result |

Validation rules: validate every body with Pydantic and explicit size limits;
log model version, mapping version, duration and quality outcomes — **never**
log raw image content.

## Session state machine

| State | Meaning | Transition |
|---|---|---|
| `draft` | Record created, camera not active | Start after consent + setup checks |
| `ready` | Consent active, setup passed | Begin sampled-frame processing |
| `active` | Inference + analytics running | Pause, complete or abort |
| `paused` | Processing paused | Resume only after user action + quality check |
| `completed` | Ended, final metrics persisted | Summary may be generated |
| `aborted` | Stopped early | Store reason; never infer missing metrics |
| `review_required` | Quality or user-reported issue | Clinician reviews; no automated action |

Invalid transitions return **409**. The backend is authoritative for state.

## Repetition state machine

| State | Entry | Exit / action |
|---|---|---|
| `REST` | Stable position inside configured rest range | Angle beyond start threshold for min dwell → `EXTENDING` |
| `EXTENDING` | Movement in prescribed direction, landmarks valid | Configured target range reached → `TARGET_HOLD` or `RETURNING` |
| `TARGET_HOLD` | Angle inside target range | After hold duration → `RETURNING`; if not held → target not reached |
| `RETURNING` | Angle returns toward start range | Start range + dwell → **increment one valid rep**, back to `REST` |
| `INVALID` / `PAUSED` | Low confidence, person lost, gap, user pause | No rep counted; reset/resume only after signal recovers |

All thresholds are patient- and protocol-specific, approved by the treating
physiotherapist. There is no universal medical threshold.

## Example payloads

Session metrics object (all numbers are illustrative fixtures, not clinical
thresholds):

```json
{
  "session_id": "00000000-0000-0000-0000-000000000123",
  "protocol_id": "00000000-0000-0000-0000-000000000456",
  "protocol_version": 1,
  "model_version": "movenet-singlepose-lightning",
  "keypoint_mapping_version": "rehabloop-movenet-knee-map-1.0",
  "analytics_version": "knee-extension-engine-0.1.0",
  "status": "completed",
  "metrics": {
    "completed_reps": 6,
    "target_reps": 8,
    "projected_knee_angle_min_deg": 71.2,
    "projected_knee_angle_max_deg": 118.4,
    "projected_range_deg": 47.2,
    "target_range_hit_count": 5,
    "median_rep_duration_seconds": 4.8,
    "usable_frame_pct": 89.5
  },
  "quality_flags": ["CAMERA_SIDE_VIEW_ASSUMED"],
  "raw_video_stored": false
}
```

NVIDIA summary schema — explanatory text only; the UI renders the canonical
numbers above, **never** numbers copied from `observed_values`:

```json
{
  "headline": "Session measurements recorded",
  "what_was_measured": "The application measured projected knee movement and counted completed repetitions.",
  "observed_values": [
    "6 of 8 configured repetitions were counted.",
    "The projected angle range recorded was 71.2 to 118.4 degrees."
  ],
  "data_quality_note": "89.5% of sampled frames met the configured landmark quality checks.",
  "clinician_review_note": "The assigned physiotherapist can review this session alongside the patient's care plan.",
  "exercise_pattern": null
}
```

`exercise_pattern` is a shadow movement-pattern verdict for the session, or
`null`. The backend reads the vision service's shadow status (internal only)
at summary time and counts the windows recorded during this session
(`started_at`..`ended_at`) whose hint matches the session's exercise. Only
real-input windows count (`simulated_input: false`); replayed fixture
windows are excluded, so the field is `null` in fixture mode. Only the
shoulder-abduction family bundle exists today, so the field is also `null`
for every other exercise, and unless at least three matching windows were
recorded. Shape when present: `{pattern_class, n_windows, family_windows,
median_confidence}` — counts of analysed windows, how many matched the
pattern family, and the median confidence of the matching windows. When
present, one deterministic observed-values line states the counts. This is
pattern description over measured windows only; no clinical meaning is
attached. The read is best-effort: any failure yields `null`, never a
failed summary. Summaries cached before this field existed return
`exercise_pattern: null` until `regenerate: true` is requested. (Accepted
into the contract 2026-12-17 with Steve's approval; originally PROPOSED in
Phase 3c.)

Internal named-keypoint frame (vision service → movement engine):

```json
{
  "frame_id": "frame-000123",
  "timestamp_ms": 4100,
  "model": "movenet-singlepose-lightning",
  "mapping_version": "rehabloop-knee-map-1.0",
  "landmarks": {
    "selected_hip":   {"x": 0.48, "y": 0.39, "confidence": 0.91, "valid": true},
    "selected_knee":  {"x": 0.61, "y": 0.66, "confidence": 0.94, "valid": true},
    "selected_ankle": {"x": 0.78, "y": 0.69, "confidence": 0.89, "valid": true}
  },
  "inference_ms": 142
}
```

Coordinates are illustrative and do **not** define Meta keypoint indices.

## Change control

1. Open a PR describing the contract change and why.
2. Update this file, the Pydantic schemas, the frontend types/mocks, and both
   developer guides if behaviour changes.
3. Get explicit approval from Steve **and** Lennox before merging into `develop`.
4. Bump a version/field only through a new `/api/v2` prefix if it breaks
   existing clients; additive optional fields are fine in v1.

## Additive v1 fields (accepted 2026-12-17)

The following additive v1 fields/events are implemented in the backend branch
and accepted with Steve's approval on 2026-12-17 (recorded by Lennox):

- Health adds storage_mode, with values memory or supabase.
- Protocol, session, progress, and summary responses add persisted. It is false
  for in-memory storage; those responses must not imply durable storage.
- Session start adds an optional stream_token in its response. The token is
  short-lived, bound to the patient and session, and is sent as the stream
  connection token. It is not a long-lived user JWT.
- Session start accepts only an unrevoked consent record for the patient with
  the scope metadata `purpose=camera_processing` and
  `consent_version=camera-processing-v1`. The frontend must write these markers
  only after acceptance of the approved camera-consent copy; they do not replace
  the consent text. The frontend writes these markers only through that
  acceptance flow.
- Summary responses retain generated_by and add source, model_id, a fixed
  non-clinical disclaimer, and persisted metadata.
- Measurement and quality_warning events add simulated. Fixture-generated
  events set it to true, with a fixture model version.
- Measurement and quality_warning events add landmarks: a map of named 2D
  points `{x, y, confidence, valid}` in normalized frame coordinates (0-1).
  The current stream carries the selected hip/knee/ankle points. Landmarks are
  transient live-only data and are never persisted in session aggregates.
  Clients should render them over the live camera (handling mirrored video if
  the camera is mirrored) and must not treat them as clinical measurements.
  The field is optional and additive; older clients can ignore it.
- The current stream implementation accepts JSON frame events with a maximum
  encoded frame length of 2,000,000 characters. It drops frames that exceed the
  configured server-side rate, rejects non-increasing sequence/timestamps, and
  emits RATE_LIMITED, BAD_FRAME_ORDER, UNPROCESSABLE, or VISION_UNAVAILABLE
  error events as applicable.
- Projected angles are rounded to one decimal place. Memory responses report
  persisted=false; only canonical numeric metrics, never frames or keypoints,
  can be sent to the NVIDIA summary service.
- Session responses (create, start, complete, get) and every item in
  `GET /api/v1/patients/{id}/progress` `sessions[]` add `started_at`: the
  session's existing UTC ISO-8601 start time, or `null` before it is started.
  It is the first start; resuming a paused session does not change it.
- Summary responses add `comparison`, the earlier session the backend compared
  against, or `null` when none is comparable. The backend selects it; the
  client cannot choose it. It is the same patient's latest completed session
  that started before the current one, with the same `protocol_id` and
  `protocol_version` and the same `model_version`, `keypoint_mapping_version`
  and `analytics_version` (sessions with missing or `unknown` versions are
  never compared). Shape:
  `{previous_session_id, previous_started_at, protocol_id, protocol_version,
  model_version, keypoint_mapping_version, analytics_version, metrics,
  quality_flags}`. `metrics` and `quality_flags` are that session's canonical
  stored values, identical to `GET /api/v1/sessions/{previous_session_id}`; no
  difference, rate or interpretation is computed. When a comparison exists,
  the generated or deterministic `observed_values` list current and previous
  values side by side. Summaries cached before this field existed return
  `comparison: null`, and a cached summary keeps the comparison it was
  generated with until `regenerate: true` is requested.
- Summary responses add `baseline`, the distribution of stored metrics over
  all of the patient's earlier comparable completed sessions (same selection
  identity as `comparison`, but every readable earlier session, not only the
  latest), or `null` when fewer than two exist. The backend selects it; the
  client cannot choose it. Shape: `{session_count, protocol_id,
  protocol_version, model_version, keypoint_mapping_version,
  analytics_version, metrics: {<metric_key>: {n, median, q1, q3, minimum,
  maximum}}}` for `completed_reps`, `target_reps`,
  `projected_angle_min_deg`, `projected_angle_max_deg`, `usable_frame_pct`
  and `median_rep_duration_seconds` where recorded. These are descriptive
  statistics over stored values only; no change over time is calculated or
  ranked, and no recovery/progression meaning is attached. When a baseline
  exists, deterministic lines describing the recorded distribution are
  appended to `observed_values` after the current/previous values.
  Summaries cached before this field existed return `baseline: null`, and a
  cached summary keeps the baseline it was generated with until
  `regenerate: true` is requested.
- `GET /api/v1/clinicians/me/patients` (clinician only; other roles get 403)
  returns `{clinician_id, patients: [{patient_id, display_name}], persisted}`
  for the caller's `active` `clinician_patient_links` rows only. It never lists
  another clinician's assignments and has no path or query parameters.
- `POST /api/v1/sessions/{id}/abort` (patient owner or assigned clinician)
  moves a `draft`, `ready`, `active` or `paused` session to `aborted`, with a
  409 response for any other state. It returns `SessionSummary`. Aborted sessions
  cannot be started, summarized or used as a comparison. The backend also
  aborts unfinished sessions with no activity for `SESSION_IDLE_TIMEOUT_SECONDS`
  (default 7200).
- New `quality_flags` values: `PROCESSING_STATE_LOST` means the session was
  completed after a backend restart lost its in-progress processing state.
  Its metrics are the last stored checkpoint (written every few seconds while
  streaming and on stream close), not the full session. A session in that state
  cannot be restarted (409); complete or abort it and start a new one.
  `REP_EVENTS_NOT_STORED` means per-repetition events could not be saved
  because the `20261128213609_backend_rep_events` migration has not been
  applied. The session's aggregate metrics are unaffected.
- Summary field semantics: `headline`, `observed_values` and
  `data_quality_note` are always generated by the backend from the stored
  metrics and quality flags, in a fixed order. Quality flags are explained in
  plain words, never as raw codes. Only `what_was_measured` is model-written,
  and only when `source` is `nvidia`; it never contains numbers. The response
  shape is unchanged.
- `GET /api/v1/clinicians/me/follow-up` (clinician only; 403 for other roles,
  401 unauthenticated). It takes no parameters and lists only the caller's
  active patient assignments. Response:
  `{clinician_id, generated_at, persisted, patients: [...]}`, where each patient
  is `{patient_id, display_name, completed_session_count, last_completed_session:
  {session_id, started_at, protocol_id, protocol_version, quality_flags} | null,
  days_since_last_session: int | null, active_protocol: {protocol_id,
  protocol_name, version, approved_at, follow_up_interval_days} | null,
  follow_up_status}`. `follow_up_status` is one of `overdue`,
  `no_sessions_recorded`, `no_interval_set` or `within_interval`. It describes
  only when sessions were recorded relative to a clinician-set schedule, never
  the measurements or the patient's clinical status. `active_protocol` is the
  most recently approved active protocol. Patients are sorted `overdue` first,
  then `no_sessions_recorded`, then the rest, each group by display name.
- New optional protocol parameter `follow_up_interval_days` (in `parameters` on
  `POST /protocols` and `PATCH /protocols/{id}`): an integer from 1 to 365,
  in whole days. A bool, float, string or null value gets a 422. If it is
  absent, nothing is flagged and no default is assumed. `overdue` means the
  last completed session started more than that many whole UTC days ago or,
  with no completed sessions, the protocol was approved more than that many
  days ago.
- `GET /api/v1/sessions/{session_id}/rep-events` (patient owner or assigned
  clinician; 401 unauthenticated; 404 for unknown or unauthorized sessions; 422
  for a non-UUID id). Read-only. Response: `{session_id, session_status,
  rep_events: [{rep_index, start_ms, end_ms, projected_angle_min_deg,
  projected_angle_max_deg}], simulated, persisted}`. Events are stored only when
  a session completes, so `rep_events` is `[]` for any other status (never a
  409) and for completed sessions flagged `REP_EVENTS_NOT_STORED`. Only counted
  repetitions are listed, ordered by `rep_index`. `start_ms`/`end_ms` use the
  stream's frame clock (the frames' `timestamp_ms`). Angles are projected 2D
  estimates from a single camera view, rounded to 0.1 degree. `simulated` is
  true for `model_version: "fixture-simulated"` or a `SIMULATED_INPUT` flag.
  Sent with `Cache-Control: no-store`.
- `GET /api/v1/sessions/{session_id}/review-record` (same authorization; 409
  `INVALID_STATE` unless the session is `completed`). A read-only, dated
  measurement record for the assigned physiotherapist, built only from stored
  data; no language model is involved. JSON fields: `schema_version`
  (`rehabloop-review-record-1.0`), `context` (session, patient, protocol
  `{id, name, version}`, current start and end times, `persisted`,
  `simulated`, measurement versions), `previous` (`{session_id, started_at,
  ended_at, quality_flags, quality_notes}` or null), `measures` (fixed, ordered
  rows `{key, label, unit, note, current: {value, display}, previous: {value,
  display} | null}` for `completed_reps`, `target_reps`, the min and max
  projected knee angle, `usable_frame_pct`, `median_rep_duration_seconds` and
  `session_duration_seconds`), `quality` (`{usable_frame_pct, notes, flags}`),
  `rep_count_stored`, and `review_context` (`{statement, comparison_note,
  clinician_review_note, disclaimer}`). `previous` uses the same selection
  rule as `summary.comparison`, and clients cannot choose it. Values are the
  stored metrics, with null shown as "not available"; no difference, percentage
  or direction is calculated. The response contains no display names.
  `?format=markdown` returns the same record as `text/markdown` with a
  `| Measure | Current video (YYYY-MM-DD) | Previous video (YYYY-MM-DD) | Notes |`
  table. Dates are the UTC date of each `started_at`, and stored text is
  escaped. Any other `format` value gets a 422. Sent with `Cache-Control:
  no-store`.
- `GET /api/v1/patients/{patient_id}/protocols` (the patient themself, or a
  clinician with an active assignment; 404 for anyone else, 401
  unauthenticated). Returns `Protocol[]`, the patient's active protocols. The
  clinician editor uses it to create a new version of the patient's real
  protocol rather than starting from demo values.
- Record sharing (patient to assigned clinician). Backed by the new
  `session_shares` table, migration `20261128234119_session_shares.sql`. A
  share points at a session; it copies no measurements, frames or video.
  - `POST /api/v1/sessions/{id}/share`: the patient owner only (403 for others,
    404 if invisible), for completed sessions only (409 otherwise). It goes to
    every clinician with an ACTIVE link to the patient; the client cannot
    choose recipients. If there is none it returns 409 "No assigned clinician
    to share with". Re-sharing refreshes `shared_at` and clears `viewed_at`.
    Response: `{session_id, shared_at, shared_with: [{clinician_id,
    display_name}], persisted}`.
  - `GET /api/v1/clinicians/me/shared-records`: clinician only. Shares
    addressed to the caller from patients they are still actively assigned to,
    newest first: `{clinician_id, records: [{session_id, patient_id,
    patient_display_name, session_started_at, session_status, shared_at,
    viewed_at}], unviewed_count, persisted}`.
  - `POST /api/v1/sessions/{id}/share/viewed`: clinician only. Records the
    first time the clinician opened a shared record; returns `{session_id,
    viewed}`.

- Voice guidance (ElevenLabs, backend-only, optional). Cue selection is
  deterministic; no language model sees frames or keypoints and only fixed
  phrases are ever sent to the provider. On each state change the stream may
  emit a new event, in addition to `measurement`, `quality_warning` and
  `error`:
  - `voice_cue`: `{"type":"voice_cue","cue_id":str,"text":str,"audio_url":str|null,"sequence":int,"timestamp_ms":int,"simulated":bool}`.
    `cue_id` is one of the fixed whitelist ids (`start_position`,
    `straighten_knee`, `hold`, `lower_slowly`, `rep_1`..`rep_N` up to the
    configured bound, `visibility_low`, `one_person`, `session_complete`).
    `text` is that id's fixed phrase. `audio_url` is a same-session,
    same-authorization GET on the cue audio (below) or null when synthesis is
    disabled, uncached, capped off, or failed; the text is authoritative and
    clients must caption it regardless. The client must fetch `audio_url` with
    the session bearer token in the Authorization header and play the returned
    MP3 (an `<audio>` element cannot attach that header); on any fetch or play
    failure, keep the caption. `simulated` mirrors the engine frame
    (true in fixture mode). Cues are debounced (minimum gap, per-cue cooldown,
    consecutive-frame confirmation) and rep-count cues win over form cues.
    Whitelisted phrases are neutral movement instructions only; they contain
    no praise, diagnosis, injury, clinical-status, treatment or numeric-target
    language, and every phrase is checked against the existing
    `DISALLOWED_CLAIMS` filter in tests. No protocol or angle threshold is
    read or changed by the cue layer.
  - `GET /api/v1/sessions/{session_id}/voice/{cue_id}` (same authorization as
    the other session routes: patient owner or assigned clinician; 401
    unauthenticated, 404 otherwise, including unknown cue ids, so the route
    cannot be used to probe session existence). Serves the cached MP3 for the
    fixed phrase as `audio/mpeg` with a long private cache header, or 404 when
    the phrase has not been synthesized. `cue_id` is validated against the
    whitelist and the path is derived from a hash of the fixed phrase, so
    traversal is impossible. This is why `audio_url` is safe to hand to a
    client: it exposes only cached, non-personal audio.
  - Cost and failure behaviour: synthesis is cached on disk keyed by
    sha256(phrase|voice|model|format) and is capped at 80 real provider calls
    per process (counter file, no secrets). Any provider error, timeout, or a
    missing key fails soft: the cue is still sent with `audio_url: null` and
    the session keeps running. No cue data is persisted.

### Multi-exercise catalog (additive, accepted 2026-12-17)

- `GET /api/v1/exercises` (public to an authenticated patient or clinician; no
  parameters) returns the enabled catalog entries. Each entry:
  `{id, name, measured_joint, landmarks: {left: [coco names], right: [...]},
  camera_view: 'side' | 'front', direction: 'opens' | 'closes', visibility,
  cue_ids: string[], mapping_version, movenet_mapping_version, analytics_version,
  enabled}`. The landmark names are the COCO-17 names from the model card, not
  guessed indices; the backend fails closed if a name is unresolved. Unknown
  `exercise_type` or a missing `side` on a non-knee protocol is a 422; legacy
  knee protocols without `exercise_type` default to `knee_extension` and report
  `side: "unknown"` rather than inferring a side.
- Protocol parameters may carry `exercise_type` and `side`. `side` is required
  for every exercise except legacy knee extension, which defaults to `left` for
  engine configuration but records `unknown` provenance. Bands are always
  clinician-supplied; the engine has no built-in angle bands and rejects a
  missing target/rest pair with 422. Closing exercises are mirrored internally
  for the state machine but always report real measured angles. The shoulder
  exercises are opening movements (arm at the side is a small
  hip–shoulder–elbow angle that opens as the arm rises) and are not mirrored.
- `PATCH /api/v1/protocols/{id}` merges the supplied parameters into the
  current parameters instead of replacing them wholesale: a missing
  `exercise_type` or `side` keeps the current value, and keys the editor does
  not control (for example dwell/timing or unknown extras) survive. Supplying a
  different `exercise_type` is rejected with 422 — the exercise is fixed for a
  protocol; create a new protocol to change it. Changing `side` is allowed and
  creates the new version.
- `GET /api/v1/sessions/{id}`, the start/complete responses and each
  `progress.sessions[]` item add `exercise_type`, `measured_joint`, `side` and
  `camera_view`. Session metrics add generic `projected_angle_min_deg`,
  `projected_angle_max_deg` and `projected_range_deg`; the knee-specific
  `projected_knee_angle_*` keys remain for knee extension only. No response
  zeroes a missing generic key for a knee session.
- Repetition events for a non-knee session use the generic projected angle
  keys in the same shape as the knee rep-events response; the angles remain
  projected 2D estimates from one camera view.
- Completed sessions store an additive `metrics.angle_trace` array (capped
  at 3600 samples) of per-frame `{timestamp_ms, angle_deg, rep_count,
  state, usable}` records for the movement replay. Angles are the same
  projected estimates as the live stream; no frames or keypoints are
  stored. Sessions completed before this key existed have no trace. The
  frontend maps engine states onto its three-state replay shape
  (`TARGET_HOLD` → `EXTENDING`).
- The `/infer` exercise/side hint is an internal backend-to-vision request.
  Clients must not send it. In fixture mode the vision service uses the hint to
  select the labelled synthetic sequence for that exercise and side. In MoveNet
  mode the hint selects the mapping and the landmarks returned for the
  requested side: knee extension uses the knee mapping
  (`rehabloop-movenet-knee-map-1.0`, selected hip/knee/ankle); elbow flexion
  uses the multi mapping (`rehabloop-movenet-multi-map-1.0`) and returns
  shoulder/elbow/wrist; shoulder abduction and flexion use the multi mapping
  and return hip/shoulder/elbow. A request without the hint behaves exactly as
  before (knee extension at `MOVENET_TARGET_SIDE`). An unknown exercise or side
  fails closed with 503 `VISION_UNAVAILABLE`. The response `mapping_version`
  always reports the mapping actually used, and a backend parity test pins it
  to the catalog version recorded for the session in both modes.
