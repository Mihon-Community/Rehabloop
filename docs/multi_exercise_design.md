# Multi-exercise design (draft, for review)

Status: design only. No application code has changed for this document.

## 1. Problem

RehabLoop measures one exercise: seated knee extension from a hip–knee–ankle
projected angle. The movement engine, rep state machine, protocol validation,
vision mapping, voice cues, summary/review wording, stream events and frontend
all assume that one triplet and one angle direction. A clinician cannot assign
an elbow or shoulder exercise, and a patient cannot run one.

The goal is to keep the knee path output-identical while adding single-joint
exercises that use the same three-landmark projected-angle engine, rep counting,
voice cues, results, summary and follow-up.

## 2. Exercise catalog (backend source of truth)

`backend/app/services/exercise_catalog.py` is the only place that names an
exercise's measured joint, landmark triplet, camera view, direction and voice
cues. The backend exposes it read-only at `GET /api/v1/exercises`; the frontend
must not keep a second list.

COCO-17 indices come from the official MoveNet model card already cited in
`vision_service/config/movenet_keypoint_mapping.yaml`:

| joint | left | right |
|---|---|---|
| shoulder | 5 | 6 |
| elbow | 7 | 8 |
| wrist | 9 | 10 |
| hip | 11 | 12 |
| knee | 13 | 14 |
| ankle | 15 | 16 |

The mapping YAML records those indices and the model-card URL. The adapter fails
closed (`KeypointMappingError`) if any required index is a placeholder, missing
or out of range. The backend never guesses an index.

Must-have entries:

| exercise_type | measured joint | triplet (a–b–c, angle at b) | view | direction |
|---|---|---|---|---|
| knee_extension | knee | hip–knee–ankle | side | opens (existing) |
| elbow_flexion | elbow | shoulder–elbow–wrist | side | closes |
| shoulder_abduction | shoulder | hip–shoulder–elbow | front | closes |
| shoulder_flexion | shoulder | hip–shoulder–elbow | side | closes |

Both shoulder rows are `closes` with this triplet: at the shoulder, the hip
vector points down and the elbow vector starts down when the arm hangs, so the
interior angle is near 180°; abduction/flexion moves the elbow out or forward
and the angle falls. The overnight brief's table said `opens`; geometry with
this specified triplet says `closes`, so the catalog uses `closes` and the
direction-aware validation/mirroring. This is a correction of the exercise
direction, not an invented clinical threshold.

The stretch entries, only after the must-haves are gated and committed:

| exercise_type | measured joint | triplet | view | direction |
|---|---|---|---|---|
| mini_squat | knee | hip–knee–ankle | side | closes |
| seated_hip_flexion | hip | shoulder–hip–knee | side | closes |

These are not enabled until Phase 8 has passed; if they are not reached, the
docs must say they are unsupported, not partially working.

Excluded and why: wrist, ankle, neck, trunk rotation and bilateral work need
COCO-17 hand/foot/spine points, depth, or both sides; this pipeline is one
side, one 2D camera, one projected angle. They are listed as unsupported with
that reason in the docs.

Each catalog entry carries: id, display name, measured joint, per-side triplet,
required camera view, direction, visibility wording ("arm"/"leg"), cue ids, and
its own analytics/mapping version strings. `exercise_type` missing means
`knee_extension`; unknown means 422. The protocol `side` ("left"/"right") is
required for a new exercise; legacy knee protocols without it keep the old
default and are recorded with a `side=unknown` provenance so follow-up does not
guess. The protocol value wins over `MOVENET_TARGET_SIDE`; the env var remains
a fallback for old requests.

## 3. Protocol validation and direction

`exercise_type` lives inside the existing jsonb `parameters`; no Supabase DDL.

Missing bands or `target_reps` still return 422 exactly as today. The ordering
rule becomes direction-aware:

- opens: require `target_min_deg > rest_max_deg` (the existing rule, unchanged
  for knee).
- closes: require `target_max_deg < rest_min_deg`.

The engine validates the raw clinician bands, then, for a closing exercise,
mirrors each endpoint (`180 − band`) and swaps min/max before constructing the
analysis `RepConfig`, so the existing state machine's "target above rest" rule
is satisfied on the mirrored axis. For opening exercises the mirror is the
identity and the raw bands are used unchanged. The engine always reports the
real angle in events, metrics and rep events; the mirror is internal only. No
clinical numbers are copied from `docs/physiotherapy_rom_reference.md` or
anywhere else into code defaults.

## 4. Vision and mapping

The vision service returns named landmarks for every point the catalog needs on
both sides, in addition to the existing `selected_hip/knee/ankle`. Those
selected points keep their current meaning (the protocol's chosen side) for knee
sessions.

Mappings are versioned additively:

- knee fixture: `rehabloop-knee-map-1.0` (unchanged)
- knee MoveNet: `rehabloop-movenet-knee-map-1.0` (unchanged)
- multi fixture: `rehabloop-multi-map-1.0`
- multi MoveNet: `rehabloop-movenet-multi-map-1.0`

A new `multi_movenet_keypoint_mapping.yaml` carries the full COCO-17 side map
for both sides. The old knee YAML remains the knee contract. The fixture loader
accepts both labelled formats and requires the triplet named by the exercise/side.

`/infer` gains optional `exercise_type` (default `knee_extension`) and `side`
(default `left`) for fixture mode only. They are an internal backend-to-vision
hint, not part of the public `FrameEvent` (which stays `extra="forbid"`); the
backend resolves them from the protocol/catalog and sends them to the vision
service. They select the labelled synthetic sequence. MoveNet ignores them; the
model still returns all COCO-17 points and the backend selects the protocol
side. Old requests without the fields behave exactly as today: same default
sequence, same mapping version, same output. An unknown exercise/side fails
closed; there is no leg fallback for an arm request.

The backend passes the protocol's `exercise_type` and `side` to the vision
service. The session stores the effective exercise/side (new sessions) or derives
it from parameters where present, so follow-up can compare like with like.
Legacy sessions with no stored side are recorded as `unknown`, not guessed.

## 5. Engine

The state machine stays as is. `MovementEngine` gains the catalog triplet and
side, uses the mirrored analysis angle only for the state machine, and keeps a
parallel real-angle track. It reports the real angle as `projected_angle_deg`
and, for knee extension only, `projected_knee_angle_deg` plus the old
`projected_knee_angle_min/max_deg` metrics. New exercises add
`projected_angle_min/max_deg` and exercise/joint provenance. Rep events store
real min/max angles. The engine has instance landmark names (not the module
knee constant) and uses them for the confidence gate, angle unpack and jump
check. Knee identity is a hard requirement: a replay of the existing knee
fixtures must produce the same counts, states, metrics and rep-event min/max as
before. A regression test replays all nine existing knee fixtures and compares
to the recorded current outputs. If any knee output changes, the change is
reverted.

The engine still requires all three protocol landmarks to clear the confidence
gate on every frame, still rejects non-monotonic timestamps/gaps/person counts,
and still uses the same smoothing/dwell/hold/min-rep settings. A closing
exercise uses the same gates on the mirrored analysis angle.

Camera view is catalog metadata, not something inferred from 2D landmarks. The
engine records the catalog view and uses a separate view-confirmed flag; it does
not reuse `side_view_confirmed`, so the knee's existing `CAMERA_SIDE_VIEW_ASSUMED`
quality output stays byte-identical. The frontend/clinician checklist is what
asserts the actual camera orientation; the backend rejects an unsupported view
at protocol creation and labels non-knee sessions with `CAMERA_VIEW_ASSUMED`
rather than claiming a side-on view.

## 6. Voice, summary, review record and follow-up

Voice gets fixed, whitelisted per-exercise phrases, all checked against
`DISALLOWED_CLAIMS`. The `GuidanceFrame` carries the effective exercise, joint
and side so the selector cannot fall back to knee cues for an arm/shoulder
session. Knee ids/phrases remain valid; new ids (for example arm bend/raise and
arm return) are added to `all_cue_ids`, and unknown exercises fail closed rather
than using knee text. Examples: "Slowly bend your elbow.", "Slowly raise your
arm.", "I can't see your arm clearly, please adjust the camera." The prewarm
script synthesizes only the new fixed phrases and records the exact call count;
the 80-call cap is not raised. Every phrase is validated against
`DISALLOWED_CLAIMS` at import/test/prewarm time.

Summary and review-record wording name the measured joint from the catalog. Knee
output keeps its existing labels, rows and wording byte-for-byte; non-knee
sessions get the measured joint's angle row and the arm/leg visibility note, and
never emit knee values for a non-knee session. Follow-up compares only sessions
with the same effective `exercise_type` and `side`, in addition to the existing
protocol/model/mapping/analytics version gates. New sessions store exercise/side;
legacy sessions derive them from parameters when present and use `unknown` when
not, so old knee comparisons work where side is recorded and no side is guessed.
A knee session and an elbow session never compare. No difference is calculated
between sessions; values are listed next to the previous session.

The disclaimer and `clinician_review_note` remain fixed constants. A per-exercise
constant map is allowed; provider-generated text is not. `DISALLOWED_CLAIMS` is
not loosened.

## 7. Fixture data

`backend/scripts/generate_synthetic_fixtures.py` extends deterministically:
clean reps, partial reps, dropout, low confidence and variable speed for each
new exercise, with `simulated: true`, the correct mapping version, all required
landmarks for the catalog triplet, and an `expected_projected_angle_deg` per
frame. The old knee files keep their labels and remain the default when no
exercise hint is sent. The generator writes the exercise/side and the full
catalog triplet (or a dedicated subset) so the vision loader can select it
without guessing.

The vision service fails closed on a missing/unlabelled/malformed sequence and
on an unknown exercise/side; it never falls back to a leg sequence for an arm
request.

## 8. API contract additions (PROPOSED, needs Steve's review)

- `GET /api/v1/exercises` returns the catalog, read-only.
- Stream measurement/warning events add optional `projected_angle_deg`,
  `exercise_type`, `measured_joint` and `projected_angle_min/max_deg` where
  applicable; knee events keep `projected_knee_angle_deg` and the old keys. The
  knee key is never reused for a non-knee session.
- Session summaries/metrics add exercise/joint/side provenance while retaining
  old knee metric keys. The stream is not retyped; the generic fields are
  optional so old clients still parse knee events.
- No endpoint is removed or retyped; all additions are optional/backward
  compatible. Every addition is under a `PROPOSED (needs Steve's review)`
  heading until reviewed.

## 9. Frontend

The protocol editor gets an exercise selector populated from
`GET /api/v1/exercises`; its default name and camera text follow the selection.
The patient can choose among multiple active assigned protocols. Camera setup
checklist/guidance follows the exercise and view (side-on vs facing the camera;
which joints must be in frame). The live overlay draws the exercise's three
joints from the event/catalog, and the angle label/results/charts/follow-up name
the measured joint. For non-knee exercises the recovery twin shows "3D view is available for knee
extension only" instead of a knee rig; legacy sessions with no exercise/side
provenance use the knee rig only when their effective exercise is knee and their
side is known, and otherwise show the same unsupported state rather than a
wrong side rig. Demo/mock mode keeps working. Landing-page marketing copy is
left alone unless a factual statement becomes wrong.

Every frontend commit says "needs Steve's review". Frontend unit tests cover the
selector, per-exercise overlay joints, checklist text, labels, and the non-knee
twin state.

## 10. Phases and verification

Phase 0 baseline; Phase 1 design + fresh review; Phase 2 vision; Phase 3
fixtures; Phase 4 backend + knee-identity regression; Phase 5 voice/summary/
records; Phase 6 frontend; Phase 7 demo data + browser E2E; Phase 8 docs/final
3× gates. All gates in the task brief must be green for 3 consecutive full runs
before the stack is left running. The live WebSocket is the top open risk: a
previous run opened the stream and sent 86 frames but received 0 messages; this
must be reproduced and fixed before any browser E2E is trusted.

No real patient data, no raw video (`STORE_RAW_VIDEO` stays false), no clinical
threshold defaults, no TTS cap increase, no push/merge/rewrite, no AI
attribution. Fixtures are labelled simulated/synthetic.