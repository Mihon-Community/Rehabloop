# RehabLoop overnight: multi-exercise work — status

Modeled on `OVERNIGHT_VOICE_STATUS.md`. Update at the end of every phase and
whenever blocked. A fresh session should be able to resume from this file.

## 2026-12-13 — Phase 0: baseline (before code changes)

- Branch: `feature/lennox`. Clean work tree before this task (only the untracked
  historical blueprint PDF from the previous session).
- Stack: `rehabloop-backend-1`, `rehabloop-vision_service-1`,
  `rehabloop-frontend-1` all up/healthy. Backend env: `AUTH_MODE=supabase`,
  `APP_ENV=local`, `VISION_MODE=fixture`; vision: `VISION_MODE=fixture`.
  `.env` unchanged and not printed.
- Protocol used for live smoke: `0116b246-db24-4c27-8c0d-40b903e3a357`
  ("Voice smoke clean_8_reps", 110–125°, 8 reps). Demo protocol
  `00000000-0000-0000-0000-000000000101`.
- Backend baseline: pytest green (see `pytest -q` summary), `ruff check .` all
  passed, `ruff format --check .` 1 file would be reformatted / 57 formatted,
  `mypy app` no issues in 37 source files.
- Vision baseline: pytest green, `ruff check .` all passed, `ruff format --check .`
  17 files formatted, `mypy app` no issues in 9 source files.
- Frontend baseline: 203 tests, 202 passed + 1 flaky lazy-route heading failure
  on this run (the test retries a lazily loaded landing page); `npm run build`
  succeeded (4032 modules; chunk-size warning only). `npm run lint` reported
  4 warnings / 0 errors; `npm run format:check` reported 13 files that Prettier
  would reformat (pre-existing, not introduced here).
- Known open defect from the previous session: a real browser live stream opened
  the WebSocket and sent 86 frames over ~20 s but received 0 messages, while
  `/infer` returned 200 and voice audio URLs returned 200. Cause not established.
  This must be reproduced/fixed before browser E2E is trusted.
- Design doc written: `docs/multi_exercise_design.md` (catalog, versions, direction
  mirroring, fixture plan, contract additions, frontend). Independent review
  requested; revisions will follow its findings.

## 2026-12-13 — Phase 1/2/3/4 progress (working tree, uncommitted)

- Catalog: `backend/app/services/exercise_catalog.py` — 4 enabled exercises
  (knee_extension, elbow_flexion, shoulder_abduction, shoulder_flexion) plus
  2 disabled stretch entries (mini_squat, seated_hip_flexion). Knee keeps the
  exact version strings and cue ids. New entries use
  `rehabloop-multi-map-1.0` / `rehabloop-movenet-multi-map-1.0` and per-exercise
  analytics versions. GET /api/v1/exercises exists and returns the four enabled
  exercises only (stretches not offered).
- Engine: `backend/app/services/movement_engine.py` now takes a triplet,
  side, direction and mirror flag; closing exercises mirror internally for the
  state machine while events/metrics/rep events report real angles.
  `projected_knee_angle_deg` remains knee-only; generic
  `projected_angle_deg`, `exercise_type`, `measured_joint`, `side`,
  `camera_view` and min/max range keys are added. Knee metrics keep the old
  projected_knee_angle_* keys.
- Protocol validation: missing exercise_type defaults to knee_extension;
  unknown exercise_type or non-left/right side is 422; band validation is
  direction-aware (target above rest for opens, below rest for closes).
  Legacy knee protocols with no exercise_type/side still load and default side
  left with `unknown` provenance.
- Voice: added `bend_arm`, `raise_arm`, `return_arm`,
  `visibility_camera_arm`, `bend_leg`, `return_leg`, `visibility_camera_leg`
  to the fixed whitelist and phrases; `VoiceGuidanceSelector` now accepts
  per-exercise form cues/visibility id. `session_service` builds the selector
  from the catalog. Knee defaults unchanged.
- Fixtures: `backend/scripts/generate_synthetic_fixtures.py` generates 21
  labelled synthetic sequences (9 knee + 12 arm variants: clean, dropout,
  low_confidence, partial_reps). `_place_triplet` was rewritten to build the
  requested interior angle about the shoulder–elbow segment; the right-side
  elbow test now regenerates a true right-side fixture instead of mirroring
  x about 0.5 (which inverted the wrist/elbow order).
- New backend test file `backend/tests/test_multi_exercise_stream.py` (25
  tests): catalog/422/direction validation, per-side triplet, rep counting for
  all 12 arm fixture variants, real HTTP+WS stream for the three new exercises
  (8 reps, generic angle/provenance, no knee key), right-side elbow, per-exercise
  voice cue selection, arm voice cues in a real WebSocket session, and follow-up
  refusing a different side / different exercise / legacy-side derivation.
- Fixes this round: legacy follow-up returned None because the synthetic
  legacy record had only `completed_reps` in metrics (SessionMetrics requires
  the full key set) and its protocol lookup was not exercised; both fixed in
  the test fixture. The real WS voice test initially saw only
  start_position/visibility_camera_arm because frames were sent faster than the
  backend could consume; adding a 20 ms sleep between frames removed the
  `TEMPORAL_GAP`/INVALID transition and exposed bend_arm/hold/return_arm.
- Backend gates: `ruff check .` all passed, `ruff format --check .` 61 files
  formatted, `mypy app` no issues in 39 source files, `pytest -q` all pass
  (230 tests collected; no failures). One pre-existing StarletteDeprecation
  warning about httpx2.
- Frontend/vision not yet changed in this round: frontend work is Phase 6;
  vision service still has the pre-existing
  `test_multi_person_fixture_is_not_reported_as_one_detected_person` failure
  (fixture reports person_count 1). The real-browser WS 0-message defect is
  still unverified.

## Decisions taken so far

- Knee extension keeps its existing analytics/mapping version strings and output.
  New exercises get their own analytics and mapping versions.
- Closing exercises (elbow flexion, and stretch mini_squat/seated_hip_flexion)
  use an internal `180 − angle` mirror for the state machine and mirrored bands,
  while reporting real angles. Opening exercises use the identity transform.
- Fixture mode gains optional `exercise_type`/`side` on `/infer` to select a
  labelled synthetic sequence; MoveNet ignores them. Old requests without them
  use the current default and mapping version.
- No Supabase migration is planned: `exercise_type` goes in protocol jsonb
  parameters and new metric keys are additive in session_metrics.

## Needs Lennox

- None yet.

## Next step

Revise the design after the independent review, then Phase 2 (vision mapping and
fixture hint) and Phase 3 (fixtures), proving each with its own gate run.