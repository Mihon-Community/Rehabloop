# Backend integration status

Updated: 2026-12-13 (status log appended; original 2026-11-25/26 sections retained)
Branch: `feature/lennox`

## Implemented

- Protocol, session, progress, summary, and WebSocket flows use server-side
  authorization. UUID inputs are validated at the route boundary.
- Local demo authentication is available only with `APP_ENV=local`. Supabase
  access tokens use JWKS verification for asymmetric signing or Supabase Auth
  remote verification for legacy HS256 tokens. Application roles are loaded
  from trusted profile rows; anonymous users are rejected.
- Session completion and protocol version changes use transactional Postgres
  functions. The repository uses supported PostgREST write paths, and saved
  summaries are reused unless regeneration is requested.
- Streaming reuses an async vision client, enforces frame order/rate limits,
  and keeps image frames transient. `STORE_RAW_VIDEO` remains false.
- The CPU vision path is MoveNet SinglePose Lightning through LiteRT. Its model
  file lives in `C:/movenet-host`, outside the repository, and is mounted read-only.
  The ignored root `.env` selects MoveNet; no `.env` values are recorded here.
- Backend session metadata records the MoveNet model and COCO-17 mapping
  version. The vision service maps official left/right hip, knee and ankle
  indices into normalized source-frame coordinates.
- Fixture and MoveNet CPU are the only supported vision modes. Unused model
  runners, mappings, and dependencies were removed.
- Shared API examples and smoke-test docs describe MoveNet. Contract and
  Compose changes need Steve's review before merge.

## Validation

- Vision pytest: 8 passed. Backend pytest: 39 passed, 1 opt-in live test skipped.
  Ruff, Ruff format, and mypy passed for both services.
- FastAPI health, mapping and `/infer` requests passed with the downloaded CPU
  model and a generated 640x480 synthetic seated figure. It detected the person,
  marked all three selected-side landmarks valid, and returned them in 14.8 ms.
  This is a wiring smoke test, not pose-accuracy or clinical validation.
- The CPU vision and backend images built successfully. Both containers reached
  `healthy`; backend `/api/v1/health` returned `ok`.
- The same synthetic HTTP smoke test passed inside the CPU container: MoveNet
  detected the figure and returned all three selected-side landmarks as valid
  in 35.3 ms.
- Supabase MCP applied `20261125090352_backend_write_boundaries.sql`
  (remote version `20261125090352`) and
  `20261125090508_backend_atomic_session_writes_and_service_grants.sql`
  (remote version `20261125090508`). Live ACL checks confirmed anonymous
  access is removed, signed-in session writes are denied, and the backend role
  has only the repository's required table operations.
- A live synthetic RLS and RPC smoke test passed for two patients, an assigned
  clinician, an unassigned clinician, and an admin. It checked cross-patient
  reads, consent grant/revocation, derived session rows, audit visibility, and
  both atomic write functions. All synthetic rows were rolled back; a follow-up
  query confirmed no test fixtures remained.
- Post-migration security advisories show leaked-password protection disabled.
  Performance advisories report 11 unused indexes and 4 pairs of permissive
  read policies; those indexes and ownership-specific policies were retained.
- A generated synthetic seated-figure overlay was manually inspected on
  2026-11-25; hip, knee, and ankle points were placed on the expected joints.
  This checks visual wiring only, not pose accuracy or clinical suitability.
- NVIDIA model discovery and a live synthetic numeric-summary check passed;
  the validated model is pinned in the ignored local `.env`. The provider
  received only generated numeric metrics.
- `.env` remains git-ignored. No environment values were printed or committed.

## Limits and follow-up

- MoveNet is Apache-2.0 licensed. This does not replace consent, privacy,
  data-protection, manual quality review, or clinical validation before patient-
  facing use. SinglePose does not reliably select among multiple people.
- Both corrective Supabase migrations have been applied and verified through
  the authorized workflow.
- Local migration filenames match the remote ledger versions. They were
  reconciled on 2026-11-29 by renaming the local files to the versions
  `list_migrations` reports; contents are unchanged. The MCP `apply_migration`
  assigns its own version, so after applying a new migration, rename the local
  file to the version `list_migrations` reports for it.
- Leaked-password protection needs an Auth settings change in Supabase; the
  connected MCP exposes no Auth settings update operation.
- MoveNet clinical accuracy, consent/privacy/legal review, and readiness for
  patient-facing use remain pending. Steve's review of proposed API changes
  also remains pending.

## 2026-11-26 — no-camera test harness, two live bugs found and fixed

- Added a local, camera-free test harness so the vision/backend pipeline can
  be validated without a webcam: `vision_service/scripts/video_file_replay.py`
  (video → MoveNet, reports keypoint-detection stats) and
  `backend/scripts/replay_video_session.py` (video → vision service →
  movement engine, reports rep-count/angle metrics). Both read a local video
  file only (never committed; see `fixtures/approved_test_frames/README.md`
  and `docs/model-smoke-test.md`); no footage was fetched from the web.
  `vision_service/scripts/generate_synthetic_test_video.py` produces a fully
  synthetic test clip from the existing validated seated-figure frame so the
  harness can be exercised with zero licensing/consent questions.
- **Fixed a real bug**: `vision_service/app/inference.py` always reported the
  MoveNet YAML's `mapping_version` even in fixture/simulated mode, while the
  backend's `Settings.keypoint_mapping_version` expected a different value for
  fixture sessions. Every real frame through the default local dev stack
  (`VISION_MODE=fixture`) failed `MAPPING_VERSION_MISMATCH` — fixture-mode
  sessions produced zero usable measurements end-to-end, even though isolated
  unit tests passed (they stub the vision client, so the real-HTTP mismatch
  never showed up). Fixed by giving fixture output its own mapping-version
  identity; added a regression test
  (`test_fixture_mapping_version_is_distinct_from_movenet_mapping`). Verified
  live: before the fix, a 40-frame streamed session returned 40
  `quality_warning` events and `usable_frame_pct=0`; after, 40 `measurement`
  events and `usable_frame_pct=100`.
- **Fixed a safety gap**: `backend/app/services/nvidia_summary.py`'s
  `clinician_review_note` was provider-generated text validated only against
  `DISALLOWED_CLAIMS` (diagnosis/recovery/treatment wording). A live NVIDIA
  call returned `"No review required"` for this field — it matches no banned
  word, so it passed validation, but it directly contradicts the app's own
  disclaimer that a clinician must interpret the data. This field is now a
  fixed constant (`CLINICIAN_REVIEW_NOTE`), the same treatment the disclaimer
  already got, never provider-controlled regardless of what the model
  returns. Added a regression test
  (`test_clinician_review_note_is_never_provider_controlled`).
- **Fixed stale demo seed data**: `supabase/seed/001_synthetic_demo.sql`'s
  protocol `parameters` used array keys (`target_range_deg`/`rest_range_deg`)
  that no longer match `SessionService._protocol_configuration`'s required
  flat keys (`rest_min_deg`/`target_min_deg`/etc.) — creating a session from
  that seeded protocol would have 422'd. Fixed in the repo only; **not**
  applied to the live Supabase project (seed application stays a deliberate,
  separate step, same as migrations).
- Re-verified both services clean after all fixes: vision pytest 9 passed
  (was 8), backend pytest 42 passed / 1 opt-in live test skipped (was 39/1);
  Ruff, Ruff format, and mypy clean for both.
- **Re-verified independently 2026-11-26 night**: vision pytest still 9
  passed, matching this doc exactly. Backend pytest actually collects 40
  passed / 1 skipped (41 total), not 42/1 as recorded just above — `git log
  --stat` shows only additions to `backend/tests/` since this doc was
  written, no deletions, so the discrepancy isn't a regression from missing
  tests; the "42" figure above was most likely inaccurate when first
  recorded. Ruff/ruff-format/mypy still clean on both services. Treat the
  per-file breakdown as authoritative going forward: test_auth 4,
  test_health 5, test_movement_engine 11, test_nvidia_live 1 (skipped),
  test_nvidia_summary 7, test_session_api 8, test_stream_api 3,
  test_vision_client 2 = 41 backend tests total.
- **Added 2026-11-26 night**: three more synthetic fixtures/tests closing
  gaps in the mission's "Robust Testing" edge-case list —
  `camera_drift.json` (confirms the engine's angle math is genuinely
  translation-invariant: 8/8 reps despite a steady per-frame coordinate
  drift), `persistent_partial_visibility.json` (sustained, not transient,
  low ankle confidence for a whole sequence — 0 reps, `LANDMARK_CONFIDENCE_LOW`,
  confirming the engine gates hip/knee/ankle identically with no
  graceful-degradation path for any single joint), `variable_speed.json`
  (same rep shape at 50ms/200ms/400ms sample intervals — 2 of 3 cycles
  count, the 50ms one correctly rejected for not clearing `hold_ms`). No
  `movement_engine.py` changes were needed; all three matched its existing,
  correct behavior. Backend suite now 43 passed / 1 skipped (44 total,
  `test_movement_engine.py` 11→14). Ruff/ruff-format/mypy clean.
- Live-verified a full session lifecycle twice (before and after the fixes)
  against the actually-running Docker containers: protocol creation → session
  creation → start with consent → 40 frames over a real WebSocket → complete
  → summary (real NVIDIA call, `source=nvidia`) → final session/progress
  reads. Used the backend's in-memory repository (a supported first-class
  mode, toggled only via a temporary shell-level env override, `.env` itself
  untouched) to avoid writing anything to the live Supabase project while its
  credentials are pending rotation (see below); the real NVIDIA API was used
  deliberately, matching the existing `backend/scripts/nvidia_smoke_test.py`
  precedent. Backend was restored to its original (real-Supabase) config
  after each test and reconfirmed healthy.
- Read-only cross-check of all 5 Supabase migrations against
  `supabase_repository.py`'s actual table/RPC/column usage (grants, RPC
  signatures, unique constraints) — no mismatches found.
- **Open item, not acted on without explicit sign-off**: during this session
  a `grep` on `.env` accidentally printed `SUPABASE_SERVICE_ROLE_KEY` and
  `NVIDIA_API_KEY` into a local tool-output transcript (not git — `.env`
  stayed gitignored throughout). Rotate both credentials.
- At the time of the 2026-11-26 entry, `frontend/`,
  `docker-compose*.yml`, `docs/api_contract.md`, and `supabase/migrations/*`
  were not touched by the fixes in that section. Later 2026-12-13 changes are
  listed below.
- Everything in this "2026-11-26" section is in the local working tree only
  and is **not yet committed or pushed** (as of that entry).

## 2026-12-13 — current state (landmarks, voice, routing, docs)

- Measurement/quality_warning events now include optional transient
  `landmarks` (selected hip/knee/ankle, normalized 0–1). The frontend renders
  them in a `PoseOverlay`; they are live-only and never persisted. Voice cues
  are backend-only: `voice_cue` carries fixed text plus an `audio_url` the
  client fetches with the session bearer token; captions are the fallback, and
  no cue data is persisted.
- Setup→live navigates to `/sessions/{id}/live?start=1` and remounts the live
  screen via `RouteRemountProvider`. A fake-camera fixture browser run reached
  `/live`, rendered the overlay, and opened the WebSocket with 86 frames sent,
  but received 0 messages; no `voice_cue` or audio was observed. MoveNet was
  not browser-verified in that run. Full frontend suite: 203/203, typecheck/
  build clean; backend/vision suites green at the last full gate.
- Vision modes are only `fixture` and `movenet`; `sapien`/Meta Sapiens2 is not
  a mode. The default/dev stack is fixture; the CPU overlay sets both backend
  and vision to movenet. The backend/vision `VISION_MODE` must match.
- Docs updated here and in root `README.md`, `ARCHITECTURE.md`,
  `api_contract.md` (PROPOSED pending Steve), `backend_guide.md`,
  `frontend_guide.md`, `camera-setup.md`, `model-smoke-test.md`,
  `vision_service/README.md`, `demo-runbook.md`, `TASK_TRACKER.md`, and
  `OVERNIGHT_VOICE_STATUS.md`. `frontend/README.md` and the PROPOSED API
  details still need Steve's review per AGENTS.md. No code was changed in this
  doc pass.

The "Implemented"/"Validation"/"Limits and follow-up" sections above describe
the 2026-11-25 work, which is already committed and pushed to
`feature/lennox`; no branch was deleted or force-pushed.

## 2026-11-28 — post-discharge follow-up comparison

- Implemented `docs/post_discharge_follow_up_backend.md` with no migration.
  Session/progress responses include `started_at`. Summaries include a
  backend-selected `comparison` (or `null`) for the latest earlier completed
  session with the same patient, protocol ID/version and measurement versions.
  The deterministic fallback now shows the same side-by-side values.
- Added `GET /api/v1/clinicians/me/patients` (active assignments only).
- `SessionMetrics` tolerates missing angle keys, as Supabase stores numeric
  metrics only.
- All API additions are PROPOSED and pending Steve's review.
- Resuming a paused session now keeps its original `started_at`. Sessions
  with unknown measurement versions are never compared.
- Validation: backend pytest 69 passed / 1 live skipped; ruff, format and mypy
  clean. Two live NVIDIA comparison calls with synthetic metrics passed
  validation. The real Supabase path was exercised through mocked PostgREST
  only; it has not been re-verified live (see the credential-rotation item in
  `TASK_TRACKER.md`).

## 2026-11-29 — robustness pass

- Vision fixture mode replays `clean_8_reps.json`; the live demo now counts reps.
- Removed per-frame session reads from Supabase. Before: 15 frames in 26 s,
  0 reps. After: 199 frames in 30 s, 9 reps, on the live Docker stack with
  Supabase storage and synthetic accounts.
- Added background metric checkpoints, `PROCESSING_STATE_LOST`, the abort
  endpoint, the idle sweep, batched history reads, rep-event completion with
  a `REP_EVENTS_NOT_STORED` fallback, and summary label/tidy changes.
- Applied `20261128213609_backend_rep_events.sql` (MCP `apply_migration`).
  Advisors showed nothing new, and a live session stored 7 of 7 rep events.
  Ran `supabase/tests/rls_matrix.sql`: 43 of 43 checks passed, all rolled back.
- Validation: backend 80 passed / 1 skipped; vision 29 passed; lint, format
  and typecheck clean on both.

## 2026-11-29 — follow-up endpoints, ledger, frame rate

- Added the follow-up overview (with optional clinician-set overdue
  interval), the review record (JSON and markdown) and the rep-events
  endpoints. All are PROPOSED.
- Reconciled the migration ledger by renaming local files to the remote
  versions. Raised `MAX_FRAME_RATE` to 10. The seed file needed nothing.
- Validation: backend 127 passed / 1 skipped; vision 29 passed. The new
  endpoints were checked live with the synthetic accounts.

## 2026-12-13 — multi-exercise generalization (final)

- Catalog: `exercise_catalog.py` holds knee extension, elbow flexion, shoulder
  abduction and shoulder flexion with their three-keypoint triplets per side,
  direction and visibility. The engine takes the triplet/side/direction and
  mirrors closing exercises internally while reporting real measured angles.
  There are no built-in angle bands; missing clinician bands still return 422.
- Session/summary/progress/review records carry `exercise_type`,
  `measured_joint`, `side` and `camera_view`; metrics add generic
  `projected_angle_min/max_deg` and `projected_range_deg` while retaining the
  knee keys for knee extension. Legacy knee rows report `side: unknown` and do
  not infer a side from an old protocol's `side` field.
- Fixtures: 33 labelled synthetic sequences (9 knee, 8 elbow, 8 shoulder
  abduction, 8 shoulder flexion) with true left/right geometry. The vision
  service replays the side-labelled file in fixture mode; `/infer` accepts an
  internal exercise/side hint. The running backend and vision containers were
  rebuilt after these changes; `/api/v1/health` returns 200.
- Voice: 14 fixed cue ids (including `bend_arm`, `raise_arm`, `return_arm`,
  `visibility_camera_arm`, and the leg equivalents) plus the rep cue, selected
  per exercise.
- Validation: backend `ruff check .`, `ruff format --check .`, `mypy app` and
  the full pytest suite are green; all additions are PROPOSED pending Steve's
  review. Vision: ruff/mypy/pytest green except the pre-existing
  `test_multi_person_fixture_is_not_reported_as_one_detected_person`
  assertion (fixture reports person_count 1), which is unrelated.

## 2026-12-17 — follow-up audit fixes (shoulder direction, arm MoveNet, protocol edits)

- Shoulder direction corrected: `shoulder_abduction` and `shoulder_flexion`
  are now `opens` (arm at the side ≈12°, rising to ≈96° at shoulder height in
  the regenerated fixtures, both sides/all variants; knee and elbow fixture
  files byte-identical). No mirroring for shoulders. Demo protocols
  `…0103`/`…0104` bands changed to rest 0–25 / target 84–108 in the seed and
  in the live rows (demonstration-only synthetic-geometry values; `…0101`,
  `…0102` and `0116b246-…` untouched). Geometry verified numerically and by a
  rendered rest/peak overlay.
- Arm MoveNet: additive `rehabloop-movenet-multi-map-1.0` YAML (model-card
  COCO-17 indices, both sides); knee YAML/version untouched. `/infer` honours
  the exercise/side hint in MoveNet mode (elbow shoulder/elbow/wrist;
  shoulders hip/shoulder/elbow for the requested side), reports the mapping
  actually used, and fails closed (503) on unknown exercise/side in both
  modes; a missing hint keeps the legacy knee behaviour exactly. Backend
  parity test pins catalog vs vision-reported mapping versions for every
  enabled exercise in both modes. Real-model synthetic-video replay: shoulder
  landmarks tracked with valid peak confidences but 0 reps completed on the
  fixed demo bands; the drawn side-view elbow stayed mostly below the
  confidence gate (0 reps). See `docs/movenet_pipeline_status.md`.
- Protocol updates: `PATCH /protocols/{id}` merges into current parameters —
  missing `exercise_type`/`side` keeps the current value, unknown keys
  survive, a different `exercise_type` is 422 (create a new protocol instead).
  Frontend editor (needs Steve's review): catalog exercise selector (enabled
  only), side selector, direction-aware band labels, save merges and sends
  `exercise_type`/`side`; exercise fixed once a protocol exists.
- Knee identity: golden files recorded from the engine at `18f9c87` for all
  nine knee fixtures (temporary worktree removed afterwards); today's knee
  path is asserted identical on old per-frame fields, old metric keys/values
  and rep events.
- Demo sign-in incident: the documented passwords stopped working on
  2026-12-14 (audit window 03:21–03:38 UTC). Root cause of that original
  change is unknown — no password-changing call was found in repo scripts,
  shell history, or the overnight agent transcript, and auth logs for the
  window are no longer available. A later agent reset both accounts via the
  GoTrue admin API (2026-12-14 04:04 UTC) but set the patient password to a
  non-documented value (clinician documented password worked; patient did
  not). Both passwords were reset to the documented values on 2026-12-17 via
  the admin API and verified: password sign-in plus `GET /api/v1/me` return
  the expected roles for both synthetic accounts.
- Fixture pause/resume: the live screen now persists the frame sequence per
  session across remounts (like timestamps), so a remount no longer looks
  like a new stream to the fixture replay. The replay restart on a
  non-increasing sequence remains correct for genuinely new streams
  (fixture-only limitation, documented in `docs/camera-setup.md`).
- Voice cache: all enabled-exercise cue phrases are already cached (24 of 26
  whitelist phrases; only the disabled stretch cues `bend_leg`/`return_leg`
  lack audio). No prewarm API calls were needed (see
  `OVERNIGHT_EXERCISES_STATUS.md` for the exact counts).
