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
  (Superseded 2026-12-17: MoveNet mode now honours the hint — see the final
  section. The old-request default behaviour is unchanged.)
- No Supabase migration is planned: `exercise_type` goes in protocol jsonb
  parameters and new metric keys are additive in session_metrics.

## Needs Lennox

- Superseded 2026-12-17: see "Needs Lennox" in the final section at the end
  of this file. (The interim "None yet" text above is historical.)

## Next step

- Superseded 2026-12-17: the multi-exercise work and the follow-up audit
  fixes are complete; see the final section at the end of this file.

## 2026-12-13 — final state (supersedes the Phase 1/2/3/4 progress above)

The work above was interim. Final state on `feature/lennox` (nothing pushed):

- 33 labelled synthetic fixtures: 9 knee + 8 elbow flexion + 8 shoulder
  abduction + 8 shoulder flexion, each with left/right variants and true
  shoulder–elbow geometry. Generation is reproducible; the vision service
  selects the side-labelled file and was rebuilt.
- Backend: catalog/engine generic angle keys and per-exercise provenance,
  internal mirroring for closing exercises, real angles always reported,
  no built-in bands (missing bands still 422), legacy knee rows default to
  `side: unknown` without guessing, arm voice cues selected per exercise.
  `ruff check`, `ruff format --check`, `mypy app` and the full pytest suite
  are green.
- Frontend: catalog loaded from `/api/v1/exercises`; setup uses the catalog
  triplet/side and fails closed on unknown exercise/side; live timestamps use
  the server start and persist per session across remounts/pause-resume;
  results and the recovery twin label the measured joint and use generic keys
  for non-knee sessions, with an explicit non-knee 3D state. Typecheck and
  Vitest are clean at 215/215; a 20 s lazy-route timeout in `App.test.tsx`
  removed the one timing flake.
- Browser E2E (synthetic patient, Chromium, visible tab, 8 fps fake camera):
  elbow flexion `…102` completed 8 reps at a 170° peak with usable frames and
  zero warnings. Shoulder abduction/right and shoulder flexion/left completed
  8 reps through the real WebSocket harness with 111.7–180.0° (range 68.3),
  100% usable frames and the expected cue sequence. Pause/resume produced no
  TEMPORAL_GAP/NON_MONOTONIC_TIMESTAMP warnings.
- Known caveat: the fixture replay restarts its labelled sequence on a
  WebSocket reconnect, so a simulated pause/resume browser run can over-count
  reps (13 instead of 8). That is not a real-camera measurement; the clean 8-rep
  run and the WS harness are the functional evidence.
- Still unverified/blocked: real-person MoveNet inference, real camera framing
  and real audio playback; Steve review of the frontend and
  `docs/api_contract.md`; nothing pushed/merged. The current vision suite,
  including the multi-person assertion, is green.

## 2026-12-17 — follow-up audit fixes complete (supersedes interim text above)

Resumed a stopped agent session. Where it had stopped: commits `ea2d0e2`
(backend protocol update rule) and `40777ec` (knee goldens) were done; the
shoulder-geometry edit was left uncommitted and broken
(`IndentationError` in `landmarks_for_exercise`, line 262), as were partial
vision-hint and frontend-editor changes. All six audit fixes are now done.
No push/merge; local commits only; no AI attribution anywhere.

### Fix 1 — shoulder geometry (commit 34e097c)

- Catalog: `shoulder_abduction`/`shoulder_flexion` direction `closes` →
  `opens`. Fixtures regenerated (16 shoulder files; knee and elbow files
  byte-identical by hash) with rest ≈12° (elbow below shoulder) and peak
  ≈96° (arm at shoulder height), both sides, all variants. Numeric check
  (exact output):
  `shoulder_abduction left rest target=12 ... elbow=(0.313,0.459) angle=12.0 elbow_below_shoulder=True`;
  peak `elbow=(0.159,0.272) angle=96.0`; mirrored correctly for right side
  and for flexion (full 8-line output in the session record).
- Overlay image actually inspected:
  `C:\Users\Administrator\AppData\Local\Temp\rehabloop-shoulder-overlay.png`
  (rest = arm hanging at side, peak = arm horizontal outward, per
  exercise/side).
- Demo bands (demonstration-only synthetic-geometry values, not clinical
  thresholds, no built-in engine bands): `…0103`/`…0104` rest 0–25, target
  84–108 in `supabase/seed/001_synthetic_demo.sql` and in the live rows
  (data-only jsonb update, verified by re-select). `…0101`, `0116b246-…`,
  `…0102` untouched (re-verified). Tests updated: shoulder bands/mirroring,
  catalog direction assertions, shoulder 422 case. Parent re-ran:
  ruff/format/mypy clean, `test_multi_exercise_stream.py` +
  `test_knee_identity.py` 39 dots, exit 0.

### Fix 2 — arm MoveNet mapping (commit f652fa7)

- Additive `vision_service/config/movenet_keypoint_mapping_multi.yaml`
  (`rehabloop-movenet-multi-map-1.0`, COCO-17 model-card indices + source,
  both sides). Knee YAML diff verified empty. `/infer` MoveNet mode returns
  elbow shoulder/elbow/wrist and shoulders hip/shoulder/elbow for the
  requested side (fixing an inherited bug that returned wrist for
  shoulders), reports the mapping actually used, fails closed (503) on
  unknown exercise/side in both modes, and a missing hint keeps legacy knee
  behaviour. Side-pinned landmark names requested for the wrong side raise.
- Tests: `vision_service/tests/test_exercise_hints.py` (30 cases: legacy
  no-hint, exercise×side fixture selection/triplets/versions, fail-closed
  unknowns, mocked MoveNet index matrices, low-confidence, adapter resolve)
  and backend `test_mapping_version_parity.py` (8 cases pinning
  catalog-recorded vs vision-reported versions in both modes, every enabled
  exercise). Parent re-ran vision gates: ruff/format clean, mypy clean,
  pytest 59 passed.
- Real MoveNet proof (CPU overlay, shell-only `VISION_MODE=movenet`, synthetic
  arm videos via extended `generate_synthetic_test_video.py`, replayed via
  extended `replay_video_session.py` with fixed demo bands — not tuned):
  shoulder abduction peak confidences hip/shoulder/elbow
  0.728/0.878/0.718 (all valid), replay 64 frames, angle 16.6–92.8°,
  usable 93.8%, triplet confidence mean 0.761 min 0.534, **0 reps** (smoothed
  angle only briefly in target; confidence dips reset the machine). Elbow
  flexion (right): confidences mostly <0.6 (elbow 0.506 rest / 0.374 peak),
  usable 6.2%, angle 151.2–153.6°, **0 reps**. Overlay inspected:
  `C:\Users\Administrator\AppData\Local\Temp\rehabloop-arm-overlay.png`
  (crosshairs on the raised-arm joints). Stack returned to fixture mode and
  re-verified healthy (backend `AUTH_MODE=supabase`, `VISION_MODE=fixture`).

### Fix 3 — protocol editing (backend ea2d0e2 by previous session; frontend ecb437e)

- Backend PATCH merges into current parameters; missing `exercise_type`/
  `side` keeps current; different `exercise_type` → 422; unknown keys
  survive (tests in `test_session_api.py`).
- Frontend editor (needs Steve's review): catalog selector (enabled only),
  side selector, direction-aware band labels, save merges + always sends
  `exercise_type`/`side`, exercise fixed once a protocol exists. Unit tests
  cover create, edit-preserves-exercise/unknown keys, and band-direction
  messages. Two inherited defects fixed during verification: dashboard
  tests lacked the new catalog mock (save stayed blocked), and the save
  button no longer honoured the follow-up-interval error.
- Clinician browser proof: created a new elbow protocol through the selector
  (`e3de4af5-bf75-47f2-8c2c-67f77602c315`, v1, `exercise_type=elbow_flexion`,
  target_reps 8), edited reps to 7 (v2 row
  `42e5174d-5366-44de-99b4-b0950b1e4ded`), API re-check:
  `exercise= elbow_flexion | target_reps= 7` — exercise_type survived.

### Fix 4 — demo sign-in incident

- Audit window: patient logins OK until 2026-12-14 03:21 UTC,
  `invalid_credentials` from 03:38 UTC (referer localhost:3000).
- What I checked: repo scripts (no password-changing code), PowerShell
  readline history (no admin/reset calls), the overnight agent transcript
  dumps (no admin PUT / updateUser / resetPassword calls; that session
  itself logged the patient in with a non-documented 25-char
  `SyntheticPatient-Pass…` password), and Supabase auth logs via MCP for
  the window (empty — no longer retained). **Cause of the original
  03:21–03:38 UTC change: unknown** on the available evidence.
- What did happen next: the stopped follow-up session reset both accounts
  via the GoTrue admin API at 2026-12-14 04:04:10/11 UTC (auth.users
  `updated_at`/`last_sign_in_at` match; its transcript contains the PUT
  script with values redacted). Before my reset, the clinician documented
  password worked but the patient documented password returned 400 — that
  reset set the patient password to a non-documented value.
- 2026-12-17: reset both to the documented passwords via the GoTrue admin
  API (service-role key read from `.env`, never printed). Verified for
  both: admin PUT HTTP 200, password sign-in HTTP 200, `GET /api/v1/me`
  HTTP 200 with expected role (`patient`/`clinician`) and demo user id.
  Documented passwords unchanged.

### Fix 5 — missing tests and pause/resume

- Knee identity: goldens recorded from a temporary worktree at `18f9c87`
  (removed afterwards; 9 files in `backend/tests/golden/knee_identity/`);
  `test_knee_identity.py` asserts identical old per-frame fields, old metric
  keys/values and rep events for all nine knee fixtures. Passing.
- Vision hint tests: see Fix 2 (30 cases) plus the backend parity test (8).
- Pause/resume over-count (13 instead of 8): root cause on the frontend —
  frame timestamps were persisted across remounts but the frame sequence
  was not, so a remounted live screen restarted at sequence 0, which the
  fixture replay correctly reads as a new stream. Fix (commit a1edd9c,
  needs Steve's review): persist the next sequence per session in
  sessionStorage, mirroring timestamps; unit-tested in `stream.test.ts`.
  Remaining limitation, by design: the fixture replay still restarts on a
  genuinely new/non-increasing stream (single-user cursor contract), and a
  long pause still produces a backend TEMPORAL_GAP invalidation — both
  fixture/harness behaviours, not real-camera measurements.

### Fix 6 — browser E2E, voice, gates, docs

- Browser E2E (fake camera, simulated fixture pose — stated plainly; driven
  with Playwright-core + cached Chromium because the Playwright MCP server
  in this session fails to launch Chrome (`PROGRAMFILES` resolves to
  `undefined\Program Files\...`); screenshots outside git under
  `C:\Users\Administrator\AppData\Local\Temp\rehabloop-e2e\`):
  clinician create+edit as in Fix 3 (`03-…`, `04-…`, `05-…` screenshots);
  patient ran all four exercises through review → setup → live → result →
  follow-up. Live evidence per exercise (correct 3 markers, angle, reps at
  stop, voice caption seen): knee_extension selected_hip/knee/ankle,
  max 119°, 8 reps, caption "Rep 8"; elbow_flexion left_shoulder/elbow/wrist,
  max 179°, 8 reps, "Slowly bend your elbow."; shoulder_abduction
  right_hip/shoulder/elbow, max 94°, 8 reps, "Hold."; shoulder_flexion
  left_hip/shoulder/elbow, max 96°, 8 reps, "Hold.". Result pages show the
  SIMULATED badge, exercise/joint/side and mapping version; stored counts
  can exceed the stop-at-8 poll by a rep (fixture keeps cycling until End).
  Screenshots: `10-<exercise>-setup.png`, `11-<exercise>-live.png`,
  `12-<exercise>-live-end.png`, `13-<exercise>-result.png`,
  `14-<exercise>-followup.png` for knee/elbow/shoulder_abduction/
  shoulder_flexion.
- Voice prewarm: dry-run inside the backend container —
  `whitelist=26 cues`, `cached=24`, missing only `bend_leg`/`return_leg`
  (disabled stretch exercises, not enabled cue ids). Every enabled-exercise
  cue phrase is already cached, so **0 ElevenLabs calls** were made;
  `calls_used=4/80` before and after (the 4 lifetime calls were the arm
  phrases cached 2026-12-13). Re-running the dry-run after the E2E again
  reports `api_calls=0 calls_used=4/80`.
- Live Supabase rows added/changed: demo protocols `…0103`/`…0104`
  parameters (bands only, Fix 1); one clinician-created elbow protocol
  (v1 `e3de4af5…`, superseded by v2 `42e5174d…` after the edit proof);
  E2E sessions (4 completed patient sessions, plus abandoned drafts from a
  first flawed E2E attempt); both demo auth passwords reset to documented
  values. No schema changes, no migrations.
- Docs updated: `fixtures/synthetic_keypoint_sequences/README.md` (shoulder
  geometry), `TASK_TRACKER.md`, `docs/BACKEND_STATUS.md`,
  `docs/api_contract.md` (PROPOSED: PATCH merge rule, `/infer` MoveNet hint),
  `docs/camera-setup.md` (start with arm at side; sequence persistence),
  `docs/movenet_pipeline_status.md` (arm mapping + real-model numbers).
  Frontend commits carry "needs Steve's review"; contract additions are
  under PROPOSED.
- Gates: 3 consecutive full runs, every step exit 0 in every run
  (backend ruff `All checks passed!`, format `63 files already formatted`,
  mypy `Success: no issues found in 39 source files`, pytest exit 0 with
  256 collected = 255 passed + 1 skipped opt-in live test; vision ruff
  passed, format `18 files already formatted`, mypy success in 9 files,
  pytest 59 passed; frontend typecheck clean, Prettier
  `All matched files use Prettier code style!`, Vitest
  `Test Files 25 passed (25)` / `Tests 230 passed (230)`, build OK
  (31.82s / 35.48s / 23.93s, chunk-size warning only)). Counts identical
  across the three runs. (An independent QA subagent was started for this
  re-run but did not finish within ~15 minutes and was cancelled; the
  parent ran the three passes directly. A separate one-off backend rerun
  afterwards hung inside a stream test at 28% and was terminated — the
  three recorded gate runs themselves were unaffected.)

### Commits (local only, not pushed)

- `ea2d0e2` backend protocol update rule (previous session)
- `40777ec` knee identity goldens (previous session)
- `34e097c` fix(backend): shoulder raises as opening from the side
- `ecb437e` feat(frontend): protocol editor exercise selector (needs Steve's review)
- `f652fa7` feat(vision): arm landmarks in MoveNet mode from the multi-map
- `a1edd9c` fix(frontend): persist frame sequence across remounts (needs Steve's review)
- docs commit carrying this final section (see git log)

ElevenLabs calls this session: **0** (prewarm dry-runs only; lifetime
counter 4/80). End state verified: all three containers healthy in fixture
mode (backend `AUTH_MODE=supabase`, `VISION_MODE=fixture`), voice enabled
(cached cues), both demo accounts signing in, `.env` unchanged/ignored.

### Needs Lennox

- Steve's review: frontend commits `ecb437e` + `a1edd9c` and the PROPOSED
  `docs/api_contract.md` additions (PATCH merge rule; `/infer` MoveNet hint).
- Real-person MoveNet inference, real camera framing and real audio playback
  remain unverified; the synthetic-drawing arm replay completed 0 reps (see
  Fix 2 numbers) — a real-person arm check is still outstanding.
- `bend_leg`/`return_leg` audio is not cached; only needed if the disabled
  stretch exercises are ever enabled (2 calls then).
- Pre-existing working-tree changes not made or committed by this session:
  `.mcp.json`, `AGENTS.md` modified and `CLAUDE.md` deleted (environment/
  user edits present at pickup) — left untouched for your decision. An
  unrelated detached worktree under the kilo pool was also left alone.

### Known limitations

- Real MoveNet on synthetic arm drawings: 0 reps for both arm exercises on
  the fixed demo bands (shoulder tracked but hold/gate interplay failed;
  drawn elbow mostly below the confidence gate). Wiring is proven; pose
  accuracy on people is not.
- Fixture replay restarts on a genuinely new stream by design (single-user
  cursor); the frontend remount over-count vector is fixed, but a
  pause long enough to gap timestamps still invalidates the in-progress rep
  in the engine (correct behaviour, also for real cameras).
- Live rep counting continues past the target while the fixture cycles
  (observed 9 stored of 8 after stop lag, and 43 in an intentionally
  over-long run); the session ends only when the user ends it.
- Playwright MCP could not launch Chrome in this session (env path bug in
  the MCP server process); E2E used Playwright-core with the cached
  Chromium build and fake-media flags instead.
- Demo band values (0103/0104: rest 0–25, target 84–108) are
  demonstration-only synthetic-geometry values, not clinical thresholds.
- Backend stream tests can hang intermittently (observed once after the
  gate runs, inside a stream test at 28%, terminated manually; orphaned
  hung pytest processes from earlier sessions are also present on this
  machine). The three recorded gate runs passed cleanly.
