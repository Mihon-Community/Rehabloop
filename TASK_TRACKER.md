# Task tracker

Reflects actual implementation state. See `docs/BACKEND_STATUS.md` for the
detailed validation log this is summarized from; update both together.

## Done and verified

- Protocol/session/progress/summary/WebSocket-stream API, server-side
  authorization, dev + Supabase JWT auth paths.
- Deterministic movement engine (confidence gating, smoothing, rep state
  machine) — clinician-supplied angle bands only, no invented defaults.
- MoveNet SinglePose Lightning CPU inference, fixture mode for
  camera-free dev/testing.
- Constrained NVIDIA summary layer — numeric metrics in, validated text
  out, fixed disclaimer and clinician-review-note (never provider text).
- Supabase schema, RLS policies, and the two atomic RPCs
  (`backend_update_protocol_version`, `backend_complete_session`) —
  applied to the live project via the authorized workflow, read-only
  cross-checked against `supabase_repository.py` again on 2026-11-26
  (consistent, no mismatches).
- No-camera test harness: `vision_service/scripts/video_file_replay.py`,
  `backend/scripts/replay_video_session.py`,
  `vision_service/scripts/generate_synthetic_test_video.py`.
- Full test suites green: vision 9 passed, backend 43 passed / 1 opt-in
  live test skipped (44 total, as of 2026-11-26 night — see
  `docs/BACKEND_STATUS.md` for the count history/correction and the three
  new robustness fixtures). Ruff/ruff-format/mypy clean on both services.
- Three new synthetic fixtures close remaining "Robust Testing" gaps:
  camera drift (angle math confirmed translation-invariant), persistent
  (not transient) single-landmark low confidence (confirms full,
  non-graceful hip/knee/ankle gating), variable sample-interval cycles
  (confirms `hold_ms` correctly rejects an over-fast rep). No engine code
  changes needed — all matched existing, correct behavior.
- Live-verified end-to-end session lifecycle (protocol → session → start
  → WebSocket stream → complete → summary) against the actually-running
  Docker stack, twice (before/after the two bug fixes below).

## ML/exercise-recognition work (started 2026-11-27, see OVERNIGHT_ML_STATUS.md)

- **Phase 1 done**: MobiPhysio dataset (CC0, `commercial_ok`) — 674/674
  planned videos downloaded and MD5-verified (28.17 GB), 674/674 keypoint
  sequences extracted via a new `ml/src/pose_estimation/` module that
  reuses `vision_service/app/movenet_runner.py`'s `MoveNetRunner` directly
  (read-only, nothing under `vision_service/app/` touched). Participant-
  disjoint train/val/test split (val=P21, test=P22, both held out
  entirely). Full detail in `ml/data/dataset_report.md`.
- **Phase 2 done 2026-11-27**: first trained model in this repo — a 9-class
  exercise-recognition baseline over MobiPhysio's own annotated categories
  (E01–E09). **Test-set result: 61.7% accuracy / 0.597 macro F1** on the
  held-out participant P22 (81 clips, 9 per class), vs 11.1% majority-class
  and 18.5% stratified-random floors. Validation (P21) was 81.5%.
  scikit-learn `HistGradientBoostingClassifier` on 148 confidence-weighted,
  body-centric pose-summary features; chosen from 16 candidates on val
  only, test scored once. CPU, ~10 s train, no GPU/PyTorch. Code in
  `ml/src/training/` + `ml/src/evaluation/`; reports in `ml/experiments/`;
  lineage and checkpoint hash in `ml/models/MODEL_PROVENANCE.md`.
  Caveats stated in full there, the important one being that val and test
  are **one participant each**, so the 20-point val/test gap means neither
  number is a generalisation estimate. Checkpoint is research-only,
  gitignored, **not wired into the backend/API and not production-cleared**.

## Fixed 2026-11-26 (committed in c9fee94)

- `MAPPING_VERSION_MISMATCH` on every fixture-mode frame — fixture output
  now reports its own mapping-version identity instead of the MoveNet
  YAML's. Regression test added.
- `clinician_review_note` could be provider-controlled text that
  contradicted the app's own disclaimer (a live NVIDIA call returned "No
  review required"). Now a fixed constant. Regression test added.
- Supabase demo seed (`001_synthetic_demo.sql`) had stale protocol
  parameter keys that no longer match `_protocol_configuration`. Fixed in
  the repo. Checked 2026-11-29: the live demo protocol's parameters already
  match the corrected seed exactly (its clinician link and consents are
  present too), so nothing needed applying.

## Fixed 2026-11-27 (uncommitted — left staged for review per this session's instructions)

- **NVIDIA was never broken — verified live 2026-11-27.** `source=nvidia`,
  `model_id=nvidia/nemotron-3.5-bolt-e4b`, HTTP 200 in 2-7s, structured output
  accepted by `validate_summary`, and the fixed `clinician_review_note` /
  disclaimer constants correctly applied rather than provider-controlled. Every
  earlier summary attempt had failed at 409 before the provider was ever
  called, which is why it looked like a slow or broken model. **Keep
  `nemotron-3.5-bolt-e4b`.**
- **Silent provider failures made this unverifiable for days.**
  `generate_summary`'s `except Exception: continue` logged nothing, so a bad
  model id, an expired key, a read timeout and a validation rejection all
  produced the identical silent deterministic template. Added warning logs for
  each attempt, for validation rejection, and for final fallback — failure
  class and status only, never the API key, the prompt or unvalidated provider
  text.
- **`NVIDIA_MODEL=nvidia/nemotron-3.5-lightning-30b-a3b` in `.env` is a live
  trap — recommend deleting that line.** It is unused (the backend reads
  `NVIDIA_MODEL_ID`), but the model it names is a *reasoning* model: tested
  live, it returns HTTP 200 with `content: None`, its chain-of-thought in
  `reasoning_content`, and `finish_reason: length` after spending all 512
  `max_tokens` thinking. Pointing the real variable at it would make
  `json.loads(None)` raise and every summary fall back to the template —
  previously with zero log output. Also checked: `google/gemma-3-12b-it` is
  listed in `/v1/models` but returns 404 "not found for account", so catalog
  listing does not imply access.
- **Session-to-session comparison added, 2026-11-27 — user-requested, scoped
  to what `AGENTS.md` explicitly permits.** The user asked how a
  physiotherapist is meant to tell whether a patient is doing better or
  needs urgent care from this summary. Answer given: RehabLoop deliberately
  never makes that call — `DISALLOWED_CLAIMS`, the system prompt, and
  `validate_summary`'s number-matching all exist specifically so no
  model-generated text can carry a verdict; the clinician does that
  judgement themselves from the raw trend already in the Clinician
  Dashboard (`loadProgress` → real `/patients/{id}/progress`, live, not
  fixture). What `AGENTS.md` does explicitly allow — "Longitudinal features
  may report changes in validated numeric measurements... Do not present
  those changes as recovery, prognosis, or clinical progression" — was not
  yet built. Implemented:
  - `session_service.py`'s new `_previous_session_metrics()` finds the same
    patient's most recently *started*, previously *completed* session on
    the *same protocol* (a different protocol's angle targets would make
    the comparison meaningless), via `repository.list_sessions()`.
  - `build_prompt`/`validate_summary`/`generate_summary` all gained an
    optional `previous_metrics` parameter. When absent, the request/prompt
    is byte-for-byte unchanged — existing tests and behaviour hold.
  - `DISALLOWED_CLAIMS` extended with `better|worse|worsen*|improv*|declin*|
    regress*` — words the original diagnosis/recovery regex didn't cover,
    but exactly what a model reaches for when comparing two values.
  - Deliberately NOT extended: `deterministic_summary()` (the non-LLM
    fallback) stays single-session. Comparison prose is exactly the kind of
    text this project writes by hand and reviews, not something to add to a
    hard-coded template casually.
  **Two traps found tuning this live, worth keeping in the comments (and
  they are):** (1) the model put a correct, validator-accepted comparison
  entirely into `clinician_review_note` — the one field `generate_summary`
  always discards and replaces with the fixed constant — because the first
  prompt draft never said *where* the comparison must go. Fixed by requiring
  it in `observed_values` specifically and forbidding it in
  `clinician_review_note`. (2) Confirmed live, end to end, on two of the
  user's own real sessions via the real endpoint (`a9e7af76` vs `f4efe9ac`,
  same protocol): `"projected knee angle max 158.0 deg and 161.0 deg"`,
  `"usable frame percentage 96.6 pct and 97.6 pct"` — both numbers verbatim
  from the two sessions, validator-ACCEPTED, no comparison language.
  **Known minor cosmetic artifact, not fixed:** one observed_values entry
  occasionally starts with a stray leading comma (", completed repetitions
  0 and 0") — a model formatting quirk, not a safety or correctness issue;
  left alone rather than risk another prompt-tuning regression.
  Regression tests: `test_single_session_prompt_is_unchanged_without_previous_metrics`,
  `test_comparison_prompt_nests_current_and_previous`,
  `test_validate_summary_allows_a_previous_value_only_when_previous_is_supplied`,
  `test_validate_summary_rejects_comparison_verdict_language`,
  `test_generate_summary_sends_both_sessions_when_previous_is_supplied`
  (`test_nvidia_summary.py`), `test_previous_session_metrics_only_match_completed_same_protocol_sessions`
  (`test_session_api.py`). Backend: 64 passed, 1 skipped, ruff/format/mypy clean.
- **`headline`/`what_was_measured`/`data_quality_note` made specific,
  2026-11-27.** These three free-text fields were defaulting to generic
  boilerplate ("Session Performance Summary", "Session performance
  metrics") even after `observed_values` was fixed to be readable — so the
  "explanation" still read as numbers-only. Prompt now requires each field
  to name an actual supplied value (completed vs target reps, the usable-
  frames percentage, etc.) instead of describing the session in the
  abstract. **Trap found while tuning, same session:** the first version of
  this instruction used the literal snake_case field names
  (`completed_reps`, `usable_frame_pct`) as examples, and the model echoed
  them verbatim into the output ("completed_reps of 6") instead of
  translating to English. Fixed by rephrasing every example in plain words
  and adding an explicit "never use the literal field name" instruction.
  Live result for a real session: headline "Completed repetitions at 0",
  data_quality_note "The percentage of usable frames indicates that 97.9
  percent of the session was usable" — still validator-ACCEPTED, still only
  numbers taken verbatim from the session. Verified in the browser; no new
  console errors beyond the pre-existing `twin-rig.glb` asset gap.
- **Summary prompt rewritten for readability.** `observed_values` came back as
  a bare list of digits (`['6','3.2','118.0',…]`) — valid and useless. The
  prompt now asks for a labelled phrase per value with its unit, derived from
  the field name. Live result:
  `completed reps 6 · median rep duration 3.2 seconds · projected knee angle
  max 118.0 deg · usable frame 89.5 pct`, still validator-ACCEPTED. **Trap
  found while tuning:** asking for units as English words made the model spell
  the *numbers* out too ("one hundred eighteen point zero degrees"), which
  `NUMBER_WORD_PATTERN` rejects — silently falling back to the template. The
  "write the value itself as digits" clause is therefore load-bearing, not
  styling; a comment in the code says so.
- **"Session could not be loaded" on every scaffold navigation link.** The
  sidebar, `StepCards`, `RecoveryTwinScreen` and `DemoProvider`'s defaults all
  point at the placeholder ids `session-demo-1` / `protocol-demo-1`, but the
  routes declare `session_id: UUID`, so the backend rejected them with
  `422 VALIDATION_ERROR` before any handler ran. `data.ts`'s `unavailable()`
  covers only 404/501/502/503, so that escaped as a hard error — even though
  this module's whole stated purpose is to fall back to labelled fixtures for
  exactly these scaffold routes. Added `malformedRequest()`, applied in
  `loadSession` and `loadSummary`. It matches on the `VALIDATION_ERROR` code
  rather than on 422 alone, which is the part that keeps it safe: a 422
  carrying `UNPROCESSABLE` is a domain refusal (invalid clinician protocol
  parameters) and must never be answered with a fixture. Verified live: the
  demo route now renders the SIMULATED fixture plus a labelled deterministic
  summary instead of an error. Pre-existing bug, not introduced by today's
  work. Tests added in `src/lib/data.test.ts`, which also lock in the
  `approved_at`+`active` derivation and the flat parameter-key mapping.
  Not changed (product call, Steve's area): the navigation still points at
  placeholder ids rather than the current session, so those links show demo
  data even once a real session exists.
- **Race: closing a stream could revert a completed session to `paused`,
  permanently blocking its summary.** `session_service.pause_stream` read the
  session status and then wrote `"paused"` in a separate round trip. Because
  `get_session` costs four sequential Supabase calls (~350-400ms each against
  this project), that window is ~1.5s wide — wide enough for the frontend's
  `completeSession()` to land in between, after which the stale write reverted
  `completed` back to `paused`. `POST /sessions/{id}/summary` requires
  `status == "completed"`, so the session was stuck returning 409 forever.
  Observed live: session `e49d080f` sat at `paused` *with* `ended_at` set, a
  combination no single code path can produce. Replaced the read-then-write
  with an atomic compare-and-set: new `pause_active_session()` on both
  repositories, implemented for Supabase as a single filtered PostgREST PATCH
  (`?id=eq.X&status=eq.active`), so no migration was needed and a stale write
  is now impossible. Two regression tests added
  (`test_closing_a_stream_never_reverts_a_completed_session`,
  `test_supabase_pause_is_a_single_conditional_patch`). Backend: 54 tests pass,
  ruff/format/mypy clean. Note the race itself is timing-dependent, so it is
  covered by unit test and by code inspection, not by reproducing it live.
- **Session result screen hung forever on "Preparing explanation…"** — the
  user-visible symptom of the race above, and the reason it looked like the
  LLM was merely slow. `SessionResultScreen`'s `.catch` reset summary state to
  `null`, which renders identically to a request still in flight, so any
  rejection displayed the loading message permanently. It rejected because
  `data.ts`'s `unavailable()` only treats 404/501/502/503 as fallback-worthy
  and this was a 409. Replaced the nullable state with an explicit
  `loading | ready | error` union so a failure can never be mistaken for
  pending, and 409 now reports that the session was never completed rather
  than silently falling back to a deterministic summary (which would have
  dressed a real refusal up as data). 409/401 are deliberately still excluded
  from `unavailable()`; that intent is now documented there. Regression test
  added (`SessionResultScreen.test.tsx`).
- **`"Target: undefined"` rendered to patients** — found while verifying the
  above in the browser. `SessionSummary.metrics` declares every field as
  `number`, but real rows are null for a session that produced no usable
  frames, so the result screen interpolated `undefined` into a visible hint
  and showed bare units for every metric. Added `metricValue()` (renders `—`)
  and a "Target not recorded" hint. Same bug class as the two above:
  undefined reaching the UI as if it were data.
- **Seeded demo users could never sign in** — `supabase/seed/001_synthetic_demo.sql`
  inserts `auth.users` rows directly, which bypasses the defaults GoTrue would
  set itself, leaving `confirmation_token`, `recovery_token`,
  `email_change_token_new`, `email_change` and `raw_app_meta_data` NULL. GoTrue
  scans those into non-nullable Go types, so every sign-in as either synthetic
  user failed with an opaque `500 "Database error querying schema"`. The seed
  now sets all of them explicitly. The already-seeded live rows were repaired
  separately (by Lennox, via the SQL editor) along with the missing
  `auth.identities` rows the seed also never created.
- **Frontend showed "No clinician-approved protocol is assigned" while the API
  returned one** — `frontend/src/lib/data.ts`'s `loadProtocols()` cast the
  backend `Protocol` straight to the flattened `DemoProtocol` display shape
  (`as unknown as`), so every field the screens read was `undefined`.
  `PatientHomeScreen` filters on `p.approved`, which the backend never sends
  (it sends `approved_at` + `active`), so a real, approved protocol was
  silently filtered out. Added a real `toProtocolView()` mapper and made the
  clinician-configured fields optional in `DemoProtocol`, so screens must
  handle absence instead of rendering `undefined` as data. `clinician_name`
  was dropped from the UI (the backend only exposes `clinician_id`;
  Lennox's call). `instructions`/`stop_instructions`/`notes` have no backend
  equivalent and are now fixture-only — deliberately never synthesised for
  live data, since that would be inventing clinical text. Frontend scope was
  explicitly lifted by the user for this fix. Verified live in the browser
  against the real Supabase-authenticated session: typecheck clean, eslint
  clean on all changed files, 11/11 vitest tests pass.
- **Backend container test/lint tooling missing** — `backend/Dockerfile`'s
  `dev` target only installed `requirements.txt`, so `docker compose exec
  backend pytest/ruff/mypy` failed with exit 127 even though
  `requirements-dev.txt` declares them. Now installed in the `deps` stage.
  Same fix applied to `vision_service/Dockerfile` (its `dev`/`cpu` targets
  had the same gap). Verified live: `docker compose exec backend pytest`,
  `... ruff check .`, `... mypy app` (and the same three for
  `vision_service`) all pass against the rebuilt containers.
- **10 backend tests failing only under `docker compose exec`**
  (`test_movement_engine.py`, `test_stream_api.py`) — `FileNotFoundError`
  reading `fixtures/synthetic_keypoint_sequences/*.json`, because
  `docker-compose.yml`'s backend service has no `/fixtures` volume mount
  (only `vision_service` does). Not fixed by editing `docker-compose.yml`
  (out of scope this session — needs Steve's review per `AGENTS.md`).
  Fixed instead in `backend/tests/test_movement_engine.py` and
  `test_stream_api.py`: the fixture loaders now fall back to
  `backend/scripts/generate_synthetic_fixtures.py`'s `generated_fixtures()`
  — the actual deterministic source of truth the on-disk JSON is a
  generated snapshot of — when the on-disk file isn't reachable. No
  duplicate fixture data checked in anywhere. Verified: `docker compose
  exec backend pytest` now passes all 51 (1 opt-in live test skipped, as
  before).
- **`AUTH_MODE=supabase` + incomplete Supabase storage config silently used
  the wrong profile store** — `main.py` always wired
  `SupabaseJWTAuthVerifier`'s profile lookup to whichever repository
  `storage_mode` picked (independent of `auth_mode`), so a real,
  correctly-signed Supabase token could resolve against
  `InMemoryRepository` (which only recognises its two hardcoded dev UUIDs)
  and fail as a misleading "401 Invalid access token" instead of a clear
  config error. Fixed: Supabase-mode auth now always gets a
  Supabase-backed profile lookup (reusing the existing `SupabaseRepository`
  when storage is already Supabase-backed, constructing a dedicated one
  otherwise), independent of session-storage repository choice. Regression
  tests added in `test_health.py`.
- **Narrow exception handling in `auth.py` around upstream Supabase calls**
  — a malformed-but-200 profile response (`json.JSONDecodeError`, a
  `ValueError`) or a structurally invalid JWK could escape as a generic 500
  instead of the module's own 503 pattern. Both excepts broadened to also
  catch `ValueError`/`TypeError`. Regression tests added in `test_auth.py`
  (the JWK case is tested via a direct monkeypatch of
  `jwt.PyJWK.from_dict`, since empirically PyJWT 2.15.1's own `PyJWK`
  already wraps the malformed-field cases we tried into `InvalidKeyError`,
  a `PyJWTError` — so that specific natural trigger doesn't currently
  reproduce a bare `ValueError`, but the except clause is still exercised
  directly as a defensive contract test).
- **Silent `AUTH_MODE=dev` fallback despite real Supabase credentials being
  configured** — `.env` has no `AUTH_MODE=` line, so
  `docker-compose.yml`'s `${AUTH_MODE:-dev}` silently wins over this
  module's own safer field default, with no indication anything was off.
  Not fixed by editing the shared `.env` (out of this session's scope, and
  flipping the live container's auth mode isn't something this session
  could verify end-to-end without calling the Supabase Auth API, which was
  out of bounds). Added a non-fatal startup warning instead
  (`main.py::_warn_on_dev_auth_with_supabase_credentials`) that logs when
  this combination is detected, without changing any behaviour. Confirmed
  live in the running backend container's logs after rebuild.
- **Gitignore gap**: found while chasing the vision test failure below —
  `fixtures/movenet_singlepose_lightning.tflite` (the real, legitimately
  pretrained MoveNet weight file mounted into the vision container) had no
  matching `.gitignore` pattern (`*.pth/*.pt/*.ckpt/*.safetensors/*.onnx/
  *.bin/*.h5/*.gguf` and `models/` etc. don't match a `.tflite` file sitting
  directly in `fixtures/`). It was not tracked/staged, so nothing was ever
  actually committed, but the safety net had a hole. Added `*.tflite` and
  `*.litertlm` to `.gitignore`.
- **`vision_service/tests/test_fixture_mode.py::test_movenet_mode_without_model_path_fails_clearly`**
  — only failed when actually run via `docker compose exec` (never before,
  since that wasn't possible until the Dockerfile fix above): the test
  didn't pin `movenet_model_path=""` explicitly, so it picked up the real
  container env var `MOVENET_MODEL_PATH=/models/movenet_singlepose_lightning.tflite`
  pointing at a real, present model file, and the "without model path"
  precondition the test depends on silently didn't hold. Same root cause
  briefly bit one of this session's own new backend tests
  (`test_no_warning_for_plain_local_dev_auth_without_supabase_credentials`
  picked up the real `SUPABASE_JWKS_URL`); both now pin every
  environment-sourced setting field explicitly. Verified live:
  `docker compose exec vision_service pytest` now passes all 9.

## Implemented 2026-11-28 (uncommitted, feature/lennox) — post-discharge follow-up

Per `docs/post_discharge_follow_up_backend.md` and `docs/backend_guide.md` §14–15.
All additive API changes are under **PROPOSED** in `docs/api_contract.md` and
need Steve's review before merge. No migration, no new table.

- `started_at` in session responses and progress `sessions[]` items.
- Prior-session selection tightened (`SessionService._previous_comparable_session`):
  same patient, completed, started strictly earlier (parsed instants, not string
  order), same protocol ID + version, same model/mapping/analytics versions.
- Summary response adds structured `comparison` (prior session ID, start time,
  identity, canonical metrics, quality flags) or `null`. Stored inside the
  existing `ai_summaries.body`; older cached summaries return `null`.
- Deterministic fallback lists current vs previous values side by side, with no
  difference computed. It is tested to pass `validate_summary` itself. The first
  draft failed that check because "one camera view" counted as the number 1,
  so the template avoids number words.
- NVIDIA comparison prompt now requires "current session"/"previous session"
  labels. Live-checked twice with synthetic metrics only; both responses passed
  validation (`source: nvidia`).
- New `GET /api/v1/clinicians/me/patients`: the caller's active assignments only,
  403 for non-clinicians.
- Fix: `SessionMetrics` angle fields default to `None`. Supabase stores only
  numeric metrics, so a no-valid-frames session read back from Supabase
  previously failed validation when a summary was requested.
- Independent QA pass (agent, live HTTP/WebSocket on fixture stack) found two
  issues, both fixed with tests. First, resuming a paused session overwrote
  `started_at`, which could reorder comparisons; it now keeps the first start.
  Second, sessions with `unknown`/missing measurement versions matched each
  other; they are now never compared.
- Backend: 69 passed / 1 live skipped; vision 9 passed; ruff, format, mypy clean.
- The NVIDIA key used for the live check is the one listed below as not yet
  confirmed rotated. It was read from the ignored `.env` and never printed.

## Implemented 2026-11-28/29 (uncommitted) — robustness pass

Each item was checked against the code or the live database first.

- **Demo now counts reps.** Vision fixture mode replays the labelled
  `clean_8_reps.json` (configurable `FIXTURE_SEQUENCE_PATH`; fails closed if
  missing or mislabelled) instead of 4 hand-written frames at 141–170°, which
  never entered the seeded protocol's bands. Protocol thresholds are unchanged.
  Vision 29 passed.
- **Per-frame storage reads removed.** Found during the live run: every frame
  re-read the session from Supabase, so the live stack processed 15 frames in
  26 s and counted 0 reps. It now uses in-process stream state. Live re-run:
  199 frames in 30 s, 9 reps (8 per fixture pass), 99.5% usable.
- **Restart safety.** Background aggregate checkpoints, `PROCESSING_STATE_LOST`
  on lost engines, no resume of a lost started session, and checkpoint/complete
  race prevention (tested).
- **Abort endpoint and idle sweep** (PROPOSED). On first reload the sweep
  aborted exactly the two stuck synthetic sessions from 2026-11-27, matching a
  read-only dry run done beforehand.
- **Rep events.** Code plus migration `20261128213609_backend_rep_events.sql`,
  **applied 2026-11-29** via Supabase MCP `apply_migration` (with user
  approval). A rollback test run beforehand caught a missing `select` grant
  that the upsert needs; it was fixed before applying. After applying: the
  advisors showed no new findings, and a live session stored all 7 counted
  reps in `rep_events` with no `REP_EVENTS_NOT_STORED` flag.
- **Batched history reads**: 4 requests total, tested at 25 sessions.
- **Summary wording**: exact metric labels in the prompt, unrecorded metrics
  omitted from the model input, cosmetic tidy (leading punctuation, deg/pct)
  that is re-validated. Live: labels are now plain words. Validation
  rejections still happen intermittently and fall back to the template.
- **RLS matrix test** `supabase/tests/rls_matrix.sql`: **run 2026-11-29**
  against the live project (user approved). `RLS_MATRIX_PASSED (43 checks)`:
  5 roles x 7 tables, plus client writes blocked for 4 users. All fixtures
  were rolled back (verified afterwards).
- Backend: 80 passed / 1 live skipped; ruff, format, mypy clean.


- **Resolved 2026-11-27**: the live project held three rows that were stale
  relative to the checked-in seed, each breaking a different step of the
  session flow. All three were repaired by Lennox via the SQL editor (every
  value taken verbatim from `supabase/seed/001_synthetic_demo.sql`, so no
  clinician-set value was invented or changed):
  (1) `auth.users` NULL token columns — blocked all sign-in with a 500;
  (2) `exercise_protocols.parameters` stored angle ranges as arrays
  (`target_range_deg: [110,125]`) where the backend requires flat
  `target_min_deg`/`target_max_deg`/`rest_*` — blocked session creation with
  422; (3) `consent_records` carried `consent_version: demo-consent-1.0` and
  a prose `purpose` where the backend matches exactly
  `camera-processing-v1`/`camera_processing` — blocked session start with 403.
  Verified live end to end afterwards: real Supabase JWT → `/api/v1/me`
  (`role=patient`) → protocols → session create (200) → session start (200,
  `status=active`, stream token issued). **Lesson worth keeping:** the live
  project can drift from the seed silently, and each mismatch surfaces only
  at the step that consumes it. The seed is the authority; re-apply it rather
  than adapting code to stale rows.
- **The NVIDIA summary path is still unverified.** Every summary attempt this
  session failed earlier in the chain (409), so the model was never actually
  invoked — its health, latency and output are unconfirmed. Worth knowing
  before testing: `nvidia_summary.py` uses `read=15s` with one retry, so an
  unresponsive provider costs ~30s before falling back to the deterministic
  template. Exercising it spends real money on an external API, which is
  ask-first per `CLAUDE.md`. Also note `.env` carries a stray unused
  `NVIDIA_MODEL=nvidia/nemotron-3.5-lightning-30b-a3b`; the value the backend
  actually reads is `NVIDIA_MODEL_ID=nvidia/nemotron-3.5-bolt-e4b`.

- **Resolved 2026-11-27**: `AUTH_MODE=supabase` is now set explicitly in
  `.env` (Lennox's decision) and the backend container was recreated to
  pick it up — live-confirmed: `docker compose exec backend printenv
  AUTH_MODE` → `supabase`; `Bearer demo-patient-token` against
  `/api/v1/me` now gets `401 "Invalid access token"` (the
  `SupabaseJWTAuthVerifier` path), not the old dev-path acceptance; the
  dev-mode startup warning correctly no longer fires. Consequence: the
  dev/demo-token shortcut is now fully disabled on the live stack — the
  only way into the app is a real Supabase sign-in. **Still not verified
  end-to-end with a real, signed Supabase JWT** — that needs an actual
  Supabase sign-up/sign-in (through the frontend, or a real session
  obtained some other way); not done this session per the same
  out-of-bounds reasoning as below (no Supabase admin/auth API calls).
  Separately, the frontend's "Continue with demo access" button
  (`frontend/src/features/auth/AuthForm.tsx`'s `continueWithDemo()`) never
  called `setLocalDemoToken()` even before this change, so it never sent
  any bearer token at all — that's a frontend bug, unaffected by this
  switch, out of scope here.
- **Supabase MCP not available this session** — `.mcp.json` configures a
  `supabase` server, but it needs a one-time restart + approval +
  interactive OAuth that can't happen in an automated turn, so
  `list_tables`/`list_migrations`/`get_advisors` could not be run. Remote
  migration-applied status and current advisories are unconfirmed as of
  today (2026-11-27); last confirmed run is the 2026-11-26 one already
  recorded below/in `docs/BACKEND_STATUS.md`.
- **Leaked-password protection** (Supabase Auth dashboard setting,
  `docs/BACKEND_STATUS.md` line ~54) — not fixable via migration, needs a
  manual dashboard change; status unconfirmed today since advisors
  couldn't be re-run.
- **Performance advisories** (11 unused indexes, 4 overlapping RLS read
  policy pairs) — per `docs/BACKEND_STATUS.md`, already reviewed and
  deliberately retained as of 2026-11-26 (ownership-specific policies kept
  separate for clarity; indexes expected unused on a low-traffic/synthetic
  project). No new action; status unconfirmed today since advisors
  couldn't be re-run.
- **Migration documentation nuance**: `supabase/migrations/20261124120628_advisor_fixes.sql`
  moves the `on_auth_user_created` trigger (on `auth.users`) from calling
  `public.handle_new_user()` to `private.handle_new_user()` and drops the
  old public function. A future remote-schema check should expect
  `private.handle_new_user`, not `public.handle_new_user`, or it will
  misread the intentional relocation as drift. (Not a code change — the
  applied migration itself is never rewritten — just a note for whoever
  runs that check next, since the live schema couldn't be re-confirmed
  this session per the MCP point above.)
- **Rotate `SUPABASE_SERVICE_ROLE_KEY` and `NVIDIA_API_KEY`** — both were
  accidentally printed into a local tool-output transcript (not git) during
  this session's work. Not yet done as of 2026-11-26. Still not confirmed
  rotated as of 2026-11-27; deliberately not used this session (not even
  for read-only calls) given that status.
- Real Supabase write path not re-verified since the credential exposure
  (deliberately tested via the in-memory repository instead this session).
  Re-verify live once rotated.
- **Partially resolved 2026-11-27**: MoveNet has now been run against real
  (non-synthetic) human footage for the first time in this repo — 674
  MobiPhysio clips, 149,401 real pose frames (see "ML/exercise-recognition
  work" below). But MobiPhysio has no knee-extension exercise, so this does
  **not** verify RehabLoop's actual rep-counting/angle accuracy on
  knee-extension movement specifically — that still needs a consenting
  volunteer's own knee-extension footage (never real patient footage).
  What it does newly confirm: MoveNet Lightning's measured keypoint
  confidence on real people in non-ideal framing (wide, full-room
  smartphone shots) averages 0.487 and drops below 0.40 on 173/674 clips —
  a real input-framing sensitivity worth knowing before relying on similar
  framing for knee-extension sessions.
- Clinical validation, DPIA, and legal review (Kenya DPA 2019 s.46) remain
  pending before any real-patient use — see `docs/backend_guide.md` §10.
- `docker-compose*.yml` and `docs/api_contract.md` changes still need
  Steve's review before merge.
- ~~`AGENTS.md` uncommitted edit~~ — **resolved 2026-11-26 23:59** (commit
  `c4a22a9`, by Lennox). Exercise-recognition/movement-deviation
  classifiers built from permitted dataset annotations are now explicitly
  in scope — see `AGENTS.md`'s "Safety and data handling" section for the
  exact, controlling wording. `CLAUDE.md`'s "Dataset and model-handling
  rules" updated to match.

## Implemented 2026-11-29 (uncommitted) — session report rewrite

- The live NVIDIA report was unreadable: the small model
  (`nemotron-3.5-bolt-e4b`) wrote every line, producing label dumps, a broken
  headline and unpunctuated value rows. Now the backend generates the headline,
  measurement rows (current value plus previous session) and a data-quality
  note that explains flags in plain words. The model writes only a short
  overview with no numbers, gated by `validate_overview()`.
- Live: 3 of 3 overviews were accepted after tightening to 60 words. The real
  report for session `7798df20` was checked in the browser.
- Backend: 91 passed / 1 live skipped; lint, format and types clean.
- Frontend follow-ups for Steve: the card is still titled "AI-generated
  explanation" although only the overview is model-written; rows have no
  spacing or table; the `comparison` dates are not shown.

## Implemented 2026-11-29 — follow-up track and backend loose ends

Done with 2 parallel agents (follow-up; review record/rep events), with
integration and the remaining items done directly.

- `GET /clinicians/me/follow-up`, plus optional `follow_up_interval_days`
  overdue flagging (clinician-set; no default).
- `GET /sessions/{id}/review-record` (JSON and printable markdown) and
  `GET /sessions/{id}/rep-events`.
- Migration ledger reconciled: the local files were renamed to the remote
  versions (pure renames). Local and remote now match for all 6.
- `MAX_FRAME_RATE` raised from 8 to 10 (config default, `.env.example`,
  compose defaults, local `.env`). The backend container was recreated and
  reports 10.
- Seed file: the live demo protocol already matches; nothing to apply.
- Checks: backend 127 passed / 1 live skipped; vision 29 passed; lint, format
  and types clean. Live read-only calls with the synthetic clinician and
  patient: follow-up 200 (patient 403), 7 rep events, review record with the
  correct previous session, markdown rendered.
- All new API surface is PROPOSED in `docs/api_contract.md`; it needs Steve's
  review and frontend wiring.

## Implemented 2026-11-29 — frontend wired to the new endpoints (user-requested)

The user explicitly asked for frontend wiring in this session. The work was
done with 2 parallel agents (clinician side; session side), plus integration,
fixes and browser end-to-end testing against the rebuilt Docker stack (live
Supabase, synthetic accounts).

- Data layer: API calls and loaders for the patient list, follow-up overview,
  review record (JSON and markdown), rep events, abort and patient protocols.
- Clinician dashboard: real patient list; follow-up panel with neutral
  schedule wording; optional interval field. The protocol editor now loads the
  patient's real protocol. Before this, Save would have created a protocol from
  demo values. This needed the new `GET /patients/{id}/protocols`.
- Follow-up record and Result pages: review-record download (.md) and print
  (record-only print CSS, checked in a real browser), a repetitions table, and
  "Session report" with an AI badge on the overview only.
- Navigation: the Result and Protocol links open the real latest session and
  protocol, not `session-demo-1` / `protocol-demo-1`. A patient-only guard
  covers `/home`, `/protocols/:id` and `/setup`. "Stop without a result"
  (abort) is on the live session screen.
- Fixes found while testing: a valid but unknown session UUID showed demo
  data, and now shows "Session not found"; a SIMULATED badge appeared on
  error/loading states; the repetitions card read "7/ target" and now reads
  "7 of 8"; two tests broken by the upstream merge were fixed (the App test
  failed because `RequireSession` redirected when Supabase is configured).
- Not browser-tested: recording a live session, because that would stream the
  user's real webcam. The abort flow was verified through the live API instead
  (abort 200, then 409 for a repeat abort, summary and review record).
- Checks: backend 128 passed / 1 skipped; frontend 145/145 tests passing,
  typecheck clean, lint 0 errors, formatting clean.
- Known: pages take 3–7 s to load on Supabase (several sequential reads per
  page); `SessionRecordActions` (sessions) and `ReviewRecordActions`
  (follow-up) are near-duplicates and can be merged.

## Implemented 2026-11-29 — "Share with assigned clinician" connected

- The button was a frontend-only placeholder toast. Now the patient shares a
  completed session with their actively assigned clinician(s). It is never
  hard-coded and never chosen by the client; today that is the synthetic test
  clinician. New additive table `session_shares` (RLS: the patient reads their
  own shares, the clinician reads shares addressed to them only while the link
  is active; writes are service-role only). Applied via MCP `apply_migration`
  as version `20261128234119`, with the local file renamed to match; the
  security advisor showed nothing new.
- Endpoints: `POST /sessions/{id}/share`, `GET /clinicians/me/shared-records`,
  `POST /sessions/{id}/share/viewed` (PROPOSED).
- Frontend: the share button and its toast; the clinician dashboard's "Shared
  with you" panel (New/Opened); opening the record marks it opened; the header
  bell shows real share notifications for clinicians (demo mode keeps its
  examples, and patients get no fake ones).
- Verified live in the browser: the patient shares, the row is stored, the
  clinician sees "1 new" and a bell count of 1, opens the record,
  `viewed_at` is set, and the row shows Opened with a bell count of 0.
- Checks: backend 133 passed / 1 skipped; frontend 151/151 tests passing,
  typecheck, lint (0 errors) and formatting clean.

## Fixed 2026-11-29 — UI slowness after the develop merge

Measured in the browser on the live stack (synthetic accounts) before and after.

- Patient home made 17 API calls per load (`/me` x7, protocols x4, progress
  x4), and each call was slow. Now 3 calls; warm content-ready in about 1.4 s.
- Backend: the Supabase repository opened a new HTTPS connection for every
  PostgREST call. It now uses one pooled client (closed on shutdown, recreated
  per event loop). The JWT verifier fetched the profile row on every request;
  it is now reused for 30 s, while the token is still verified on every
  request. Session-list child reads now run in parallel. Single calls: `/me`
  0.37 s -> 0.008 s warm, protocols 0.62 -> 0.30 s, progress 1.59 -> 0.47 s.
- Frontend: identical GETs within 3 s share one request (keyed by token;
  any write clears the cache; each caller gets its own copy). Sidebar items
  are keyed by label, so resolving a link no longer remounts them. Session
  link resolution can no longer get stuck on "checking" if it throws. The
  dashboard no longer flashes SIMULATED while loading. Recovery Twin no longer
  rebuilds its replay memos and effect on every render (stable empty trace).
- Tests: the merge's lazy-loaded routes made several tests timing-sensitive,
  and four test files restored mocks before unmounting. Both are fixed; the
  full suite passed 200/200 three runs in a row. Backend 135 passed / 1 live
  skipped.
- Remaining cost: each clinician-dashboard call is still 1-2 s, from chained
  Supabase round trips (about 0.12-0.25 s each). Seven merged frontend files
  have Prettier-only differences.

## Explicitly not planned

- Still no model that infers injury, danger, clinical status, recovery,
  prognosis, or progression, or that recommends treatment/exercise targets
  — `AGENTS.md`'s new wording explicitly keeps this line even though
  exercise-recognition/movement-pattern classifiers are now permitted.
- No frontend work from Claude in this project until the user lifts that
  boundary.

## Overnight voice guidance — 2026-12-08/09 (branch feature/lennox, not pushed)

Spoken, deterministic guidance through ElevenLabs while the patient extends the
knee, driven by the existing movement engine. No LLM in the cue path, no
protocol/threshold changes, no persistence of cues, no real patient data,
`STORE_RAW_VIDEO` still false.

- New: `voice_guidance.py` (cue whitelist/phrases, phase-locked form cues,
  debounce/cooldown/flicker confirm), `elevenlabs_tts.py` (async httpx, disk
  cache keyed by phrase+voice+model+format, 80-call hard cap, fail-soft),
  `voice_dispatch.py` (WS `voice_cue` + audio_url), settings in `config.py`,
  `prewarm_voice_cues.py`, `voice_smoke.py`, and three test files
  (`test_voice_guidance.py` 46, `test_elevenlabs_tts.py` with MockTransport
  only + a no-real-http guard, `test_voice_audio.py`).
- Wire-up: `router.py` emits `voice_cue`; `session_service.py` queues the
  closing cue on the session clock and flushes queued cues on rejection;
  `docker-compose.yml` passes `STORAGE_MODE` (opt-in, defaults to supabase)
  and the `VOICE_*` settings; `docs/api_contract.md` documents the event and
  the audio GET under **PROPOSED (needs Steve's review)**; `.env.example` gets
  the new variable names only; `.gitignore` covers `.voice_cache/`.
- Frontend (Steve's area, flagged "needs Steve's review" in the commit
  messages): `voice_cue` type + helper, caption, single-`Audio` queue with rep
  pre-emption, mute toggle, fallback to captions when audio is null/blocked,
  result-table rows for voice cues, and a unit test.
- Verification: 3 consecutive full gate runs green — backend ruff/ruff-format/
  mypy (37 files) / pytest 135 passed + 1 skipped; vision ruff/mypy (9 files)
  / pytest 29 passed; frontend lint 0 errors, 201 tests, build OK. Live smoke
  against the running stack: clean_8_reps 16 cues / 76 checks / 0 failures,
  dropout 4 / 25 / 0, low_confidence 3 / 21 / 0, second_person_in_frame 3 / 21
  / 0; every cue simulated, every audio_url a >1 KB MP3.
- ElevenLabs: 19 of 80 calls used (prewarm; second prewarm 0 calls); 19 cached
  MP3s. No key printed/logged/staged.
- Commits: cb26baf, be0a0af, 46f2501, a5a5222, 9f5974f, da04a7b, 574ff51
  (backend), fbcf84b, 99079ab (frontend). Nothing pushed; no merges.
- Still unverified: a real person moving a real leg in MoveNet mode, and
  real-browser audio playback. Demo sign-in accounts now exist and a fixture
  browser run reached `/live`, but that run received 0 `voice_cue` messages, so
  audio playback remains unverified. `prewarm_voice_cues.py` is not type-clean
  (cosmetic; not in the suite).
- Report: `OVERNIGHT_VOICE_STATUS.md`.

## Demo sign-in accounts — 2026-12-13

- Set passwords on the two synthetic Supabase users (user-requested) through
  the GoTrue admin API: `synthetic-patient@example.invalid` / `patient123`,
  `synthetic-clinician@example.invalid` / `clinician123`. Password sign-in
  verified for both (HTTP 200, expected user IDs). Credentials and re-seed
  notes live in `docs/backend_guide.md` → "Demo sign-in accounts". This closes
  the "no demo account" gap that blocked the browser/Playwright checks above.
- "Your session has expired" on every sign-in: the backend container had been
  created on 2026-12-08 with `AUTH_MODE=dev` (compose defaults to `dev` when
  unset), so it 401'd every real Supabase token. `.env` already said
  `supabase`; recreated only the backend container
  (`docker compose up -d --no-deps --force-recreate backend`). `/api/v1/me` now
  returns 200 with the right role for both accounts. No code change.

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
  `vision_service/README.md`, `demo-runbook.md`, `BACKEND_STATUS.md`, and
  `OVERNIGHT_VOICE_STATUS.md`. `frontend/README.md` and the PROPOSED API
  details still need Steve's review per AGENTS.md. No code was changed in this
  doc pass.

## 2026-12-13 — multi-exercise generalization and live verification (final)

Scope: catalogue single-joint exercises (elbow flexion, shoulder abduction,
shoulder flexion) alongside knee extension, with the same setup → live →
result → summary → follow-up flow. Knee extension output is unchanged. No
built-in angle bands exist; target/rest bands, reps and hold times are
clinician-supplied protocol parameters. Fixtures and demo data are synthetic
and labelled as such; no real patient data, no diagnosis/injury/recovery
language, and `nvidia_summary.DISALLOWED_CLAIMS` was not loosened.

Implementation:
- `backend/app/services/exercise_catalog.py` is the single source of truth for
  the four exercises, their three-keypoint triplets per side, direction and
  visibility. `movement_engine.py` is parametric (triplet, side, direction,
  internal mirror for closing exercises) and emits generic projected-angle
  keys plus knee keys only for knee extension. Session/summary/progress/review
  records carry `exercise_type`, `measured_joint`, `side` and `camera_view`.
- `/infer` accepts an internal backend-to-vision exercise/side hint; the
  vision service selects the side-labelled fixture in fixture mode and ignores
  it in MoveNet mode. FrameEvent remains strict.
- `backend/scripts/generate_synthetic_fixtures.py` emits 33 labelled fixtures
  (9 knee + 8 elbow + 8 shoulder abduction + 8 shoulder flexion) with true
  left/right geometry. Vision replays the side-labelled file and the running
  vision service was rebuilt.
- Voice cues now cover arm and leg form/visibility phrases (14 fixed cue ids
  plus the rep cue), selected per exercise.
- Frontend loads the catalog from `/api/v1/exercises`, never duplicates
  triplets; setup uses the catalog triplet/side and fails closed on an unknown
  exercise/side. Live frame timestamps are server-start based and persist the
  last timestamp per session across remounts/pause-resume/reload. Results and
  the recovery twin label the measured joint and use generic angle keys for
  non-knee sessions; non-knee sessions show an explicit "3D view is available
  for knee extension only" state.

Verification:
- Backend: `ruff check .`, `ruff format --check .`, `mypy app` and the full
  pytest suite are green (all collected tests pass).
- Frontend: `tsc --noEmit` clean; full Vitest suite 215/215 (a 20 s lazy-route
  timeout in `App.test.tsx` removed the timing flake); build OK.
- Browser E2E (synthetic patient, Chromium, visible tab, 8 fps fake camera):
  elbow flexion `…102` reached /live and completed 8 reps with a 170° peak,
  usable frames and zero quality warnings; shoulder abduction/right and
  shoulder flexion/left replayed through the real WebSocket harness with 8
  reps, 111.7–180.0° (range 68.3), 100% usable frames and the expected voice
  cue sequence. Pause/resume produced no TEMPORAL_GAP/NON_MONOTONIC_TIMESTAMP
  warnings. The fake-capture harness must run the tab visible; a hidden tab
  throttles the 125 ms frame timer to 1/s and the backend correctly rejects
  the resulting 1 s gaps (E2E harness issue, not an app defect).
- Simulated-only caveat: the vision fixture replay restarts its labelled
  sequence when a WebSocket reconnects, so a pause/resume browser run can
  over-count reps (13 instead of 8). That is a fixture-replay artifact, not a
  real-camera measurement; the WS harness and the clean 8-rep run are the
  functional evidence.

Known open items:
- The current vision suite is green, including
  `test_multi_person_fixture_is_not_reported_as_one_detected_person`; an
  earlier run had reported a person_count mismatch on
  `second_person_in_frame.json`, but the current fixture/test run passes.
- Real-person MoveNet inference, real camera framing and real audio playback
  remain unverified. A real browser audio fetch/play check is still outstanding.
- Frontend and `docs/api_contract.md` additions need Steve's review before
  merge; nothing has been pushed or merged.

Commits on `feature/lennox` (not pushed): fb21fd4, 41ef9c6, 96803f3,
2a0428a, 06e6454, d306a52, f9fcce7, 5baa311, 0039f7e, 62f5caf, dc02597
(plus the earlier 0983ac8/6a32d91/f13318a/d4ad92c/ee4073a).

## 2026-12-17 - follow-up audit fixes (supersedes the caveats above)

Picked up where the previous agent session stopped midway (uncommitted
half-edits in the fixture generator, vision hint and frontend editor).
Fixes, in audit order; details and exact evidence in
`OVERNIGHT_EXERCISES_STATUS.md`:

- Shoulder direction: both shoulder exercises are now `opens` — arm at the
  side ≈12° rising to ≈96° — with regenerated fixtures (knee/elbow files
  byte-identical), updated tests, and demo bands rest 0–25 / target 84–108
  for `…0103`/`…0104` in the seed and live rows (demonstration-only).
- Arm MoveNet: additive multi-map YAML; `/infer` returns the catalog triplet
  for the requested exercise/side in MoveNet mode, fails closed on unknown
  hints, and reports the mapping actually used (parity test vs catalog).
  Real-model synthetic-video replay tracked shoulder landmarks (valid peak
  confidences) but completed 0 reps on the fixed demo bands; the drawn
  side-view elbow stayed below the confidence gate (0 reps). Honest wiring
  evidence only — see `docs/movenet_pipeline_status.md`.
- Protocol editing: backend PATCH merges parameters (missing
  `exercise_type`/`side` keeps current; different `exercise_type` 422).
  Frontend editor (needs Steve's review) gained the enabled-exercise
  selector, side selector, direction-aware band labels and merge-on-save;
  exercise fixed once a protocol exists. Clinician E2E created a new elbow
  protocol through the selector and edited it with `exercise_type` preserved.
- Demo sign-in: original 2026-12-14 breakage cause unknown (no culprit call
  found in repo scripts, shell history or agent transcripts; auth logs for
  the window unavailable). A later reset set the patient password to a
  non-documented value; both documented passwords were reset via the GoTrue
  admin API on 2026-12-17 and verified by sign-in + `/me` role checks.
- Missing tests: knee identity goldens from `18f9c87` (temporary worktree
  removed) assert per-frame/metrics/rep-event equality; vision hint tests
  cover legacy no-hint behaviour, per-exercise/side selection, fail-closed
  unknowns and mocked MoveNet arm landmarks. Fixture pause/resume
  over-count: the live screen now persists the frame sequence per session
  across remounts (like timestamps); the replay restart remains correct for
  genuinely new streams (fixture-only, documented).
- Voice: every enabled-exercise cue phrase is already cached (24/26
  whitelist; only disabled-stretch `bend_leg`/`return_leg` missing); the
  prewarm dry-run made 0 API calls.

## 2026-12-17 - voice sync, overlay, twin 3D and twin screen fixes

Four reported problems fixed and measured in the fixture stack
(playwright-core + cached Chromium, fake camera, simulated pose; screenshots
and logs under `%TEMP%\rehabloop-muse\`, outside git). Frontend commits say
"needs Steve's review"; nothing pushed.

- Voice sync out of sync with video (`feaab1e`): instrumented per-cue
  timings first — frame-to-cue-event ~136 ms, but each cue's MP3 was fetched
  on arrival (median ~442 ms), so sound landed ~560-770 ms after the frame,
  and the queue played stale cues late. Fix: preload + WebAudio-decode the
  session's cue set once at session start, drop cues older than 700 ms,
  supersede pending cues, keep rep pre-emption, skip leading silence
  (measured 21-74 ms in the cached MP3s). After: frame-to-sound ~117-135 ms,
  steady-state receive-to-play 0 ms (first cue falls back to network while
  preloading). Evidence: `voice-before-log.json`, `voice-after-log.json`,
  `voice-before-live.png`, `voice-after-live.png`.
- Joint marker overlay confusing (`10a7ae6`): landmarks were mapped onto a
  fixed 4:3 viewBox while the video used `object-fit: cover`, so a 16:9
  webcam's crop misaligned every marker. Fix: map full-frame landmarks
  through the same centre-crop into the preview box (mirror-aware), EMA
  smoothing, limb segments, angle arc labelled as an estimate, rep-phase
  colours, one-line legend, and a target sector drawn only from the
  session protocol's clinician-supplied band (nothing invented when absent).
  Verified for knee and shoulder_abduction via rendered overlays
  (`overlay-after-*.png`).
- Twin 3D "isn't working, looks bad" (`c216338`): diagnosed in Chromium —
  GLB served fine (200, `model/gltf-binary`), WebGL context created, no
  console errors; the defects were geometric. The authored bench sat ~0.72
  units below the figure, so the seated rig floated above its bench plate,
  and the thigh capsule stopped short of the knee sphere. Node-transform
  edits only (binary geometry untouched; exact edits + licence recorded in
  `frontend/public/models/README.md`): seat raised to the thigh underside,
  post re-seated on a new floor plate, thigh x-scale 1.05 closes the knee
  gap, default camera elevation lowered (0.45 -> 0.3) toward the measured
  plane. Before/after: `twin-canvas-before.png`, `twin-canvas-after-*.png`.
  Arm exercises intentionally keep the knee-only gate: the rig is a seated
  single-leg schematic in the sagittal plane; a frontal-plane shoulder or
  elbow replay needs a new standing rig, and rotating this asset would
  misrepresent the measured joint. Vercel serving could not be confirmed
  here (no deployed URL in the repo; `frontend/vercel.json` has not changed
  and static files take precedence over its rewrite — Steve to confirm on
  the deployment).
- Recovery Twin not working (`3cc421e`, `b770061`, `a5bda0c`, `d981a01`,
  `073baed`): root cause was data, not rendering. Live sessions stored no
  per-frame trace, and even after the backend began storing one the
  Supabase repository stripped it (numeric-only metrics write). The trace
  now persists at completion as JSON text under the existing `angle_trace`
  metric key (no schema change; excluded from session-list payloads), and
  the twin replays it (`toAngleTrace` drops malformed samples, never
  invents motion). A second live bug found by driving an elbow session:
  the twin gate read `metrics.exercise_type`, which live sessions never
  carry, so arm sessions replayed on the knee rig; the gate now prefers
  the top-level provenance the API actually returns. States verified live:
  fresh knee session replays (65 frames), no-session empty state, signed-out
  redirect to sign-in, non-knee gate (`twin-elbow-gate-after.png`). Safety
  sweep: every "recovery" mention is the feature name or an explicit
  "not evidence of recovery" disclaimer; no improvement/progression copy.
  The "Recovery Twin" name itself is flagged for Steve (suggested rename to
  a replay/measurement name); not renamed here.
- Tests added: voice preload/stale-drop, overlay cover-crop/mirror mapping,
  WebGL 2D fallback, twin empty/no-trace/error states, Supabase trace
  round-trip. Gates: frontend lint 0 errors (5 pre-existing warnings),
  vitest 258/258 (one timeout flake on a loaded first run, green on rerun),
  build green (three.js stays a lazy 908 kB chunk); backend ruff/format/
  mypy clean, pytest 259 passed + 1 skipped. ElevenLabs: 0 new calls this
  task (4 lifetime of the 80 cap used previously). Still needs a human:
  real-camera MoveNet sessions (VISION_MODE=movenet) for overlay alignment
  and voice timing with a person in frame, and audible playback verification
  in a real browser (headless Chromium cannot prove speaker output).

## 2026-12-17 - ML programme: make RehabLoop actually an AI application

Lennox approved phases 0-4 (details in `OVERNIGHT_ML_STATUS.md`, which is
the running record; commits `28e71cb`, `1c46f77`, `01a2042`, `ff19839`).

- Phase 0 (evaluation integrity): leave-one-participant-out CV over all
  674 MobiPhysio clips / 9 participants gives pooled accuracy 0.844
  (fold spread 0.78-0.91), superseding Phase 2's single-participant reads
  (0.815 val / 0.617 test). The `clip_frames` duration shortcut is worth
  0.000 pooled and was removed (147 features). Person-crop re-extraction
  deferred with recorded reasoning. See `ml/experiments/CROSS_VALIDATION.md`.
- Phase 1 (taxonomy): measured joint-angle probe shows only E01/E02
  (abduction/adduction) maps onto the catalogue, as the shoulder-abduction
  family (17-147 degree sweep). E08 (both-leg flexion) was rejected as a
  knee_extension stand-in (opposite-direction movement). elbow_flexion,
  shoulder_flexion and knee_extension have no MobiPhysio coverage;
  retraining onto the product taxonomy is blocked on licensed data:
  WLU (MIT, closest match) needs Kaggle credentials that do not exist
  here, and the next candidate (Mendeley upper-limb, listed CC BY) needs
  on-page licence verification before download. See
  `ml/experiments/TAXONOMY_MAPPING.md`. Needs Lennox: Kaggle credentials
  or a go-ahead on the Mendeley route.
- Phase 4 (personal baselines, `01a2042`, PROPOSED needs Steve's review):
  session summaries carry a baseline distribution (median/middle-half/
  range, per-metric n) over all earlier comparable completed sessions,
  from the third comparable session; deterministic distribution lines are
  appended to `observed_values`. No ranked change, no recovery/progression
  wording. Verified live on the demo patient (18 earlier knee sessions).
  Frontend display of the structured field is Steve-review territory;
  the text lines render through the existing observed-values list.
- Phase 2 (shadow deployment, `ff19839`): classifier retrained on all 674
  clips and wired into the vision service beside the production path
  (background worker; measured ~135 ms median per prediction off-path at
  live cadence, 0 drops paced; ~236 ms synchronous `predict_proba` is why
  it is off-path). Disabled by default (`EXERCISE_SHADOW_MODEL_PATH`
  unset); `/infer` contract unchanged; failures degrade to logged no-ops.
  Serving sklearn/joblib pinned to training versions (1.9.1/1.6.0) after
  an observed 1.10 skew. Compose env/volume wiring is proposed for Steve
  in `ml/models/MODEL_PROVENANCE.md`, not applied. Agreement on real
  movement still needs a human MoveNet session; fixture predictions are
  plumbing/latency checks only.
- Phase 3 (user-visible pattern): completed 2026-12-17 for the
  shoulder-abduction family only — see the dated section below.

## 2026-12-17 — ML programme Phase 3 complete (shoulder family); stack restored

- Phase 3a (Mendeley): licence verified CC BY 4.0 on-page (record
  `49h9dcwx5v`), but the footage is forearm close-ups — MoveNet mean
  confidence 0.10–0.19, arm-crop worse. Route rejected on probe evidence;
  corpus not kept (see `ml/data/mendeley_upper_limb_license_review.md`).
- Phase 3b (`b2b857d`): binary shoulder-abduction-family classifier
  (E01+E02 vs rest), leave-one-participant-out over 674 clips: accuracy
  0.958, family precision 0.941 / recall 0.883 / F1 0.911, AUC 0.988
  (`ml/experiments/family_model.json`). Bundle
  `ml/models/shadow/shoulder_family_v1.joblib` (gitignored).
- Phase 3c (`a902b7d`, PROPOSED needs Steve's review): summaries carry an
  optional `exercise_pattern` verdict (window counts + median family
  confidence) and one deterministic observed-values line. Backend reads
  the vision shadow snapshot best-effort at summary time; only real-input
  windows (`simulated_input: false`), hint-matched to the session's
  exercise (shoulder_abduction only today), recorded inside the session
  window count; ≥3 windows required. Vision predictions gained
  `recorded_at`. Frontend display of the structured field is Steve's.
- Live proof: fixture stack with bundle mounted recorded 5 simulated
  predictions (backend container read the same snapshot over the compose
  network); MoveNet CPU overlay replaying a generated synthetic
  shoulder-abduction video recorded 3 real-input predictions (all
  `other` — drawn figure, plumbing only; real-person agreement remains a
  human check). Temp compose override deleted; stack verified back to
  fixture mode (`VISION_MODE=fixture`, `AUTH_MODE=supabase`, shadow
  unset), all three containers healthy.
- Gates: backend 274 passed / 1 skipped (275 collected), vision 66/66,
  ruff/format/mypy clean both services. No frontend changes this phase.
- Still needs Steve: review of the PROPOSED `exercise_pattern` contract
  addition and of the proposed compose env/volume for the shadow bundle
  (`ml/models/MODEL_PROVENANCE.md`); until the compose wiring lands, the
  deployed stack runs with shadow disabled and the field is `null`.
  (All three landed 2026-12-17 with Steve's approval — see the next
  section.)
- Still blocked: elbow/shoulder-flexion/knee training data (WLU needs
  Kaggle credentials); cross-gender generalisation unclaimable from the
  current sample. Full detail in `OVERNIGHT_ML_STATUS.md` Phase 3.

## 2026-12-17 — Steve's path landed: compose wiring, contract, display

- `docker-compose.yml`: `vision_service` gains
  `EXERCISE_SHADOW_MODEL_PATH` (default
  `/shadow-models/shoulder_family_v1.joblib`) and the
  `${EXERCISE_SHADOW_MODEL_ROOT:-./ml/models/shadow}:/shadow-models:ro`
  mount, exactly as proposed in `ml/models/MODEL_PROVENANCE.md`.
  Absent bundle = shadow disabled (logged, fail-closed).
- `docs/api_contract.md`: `exercise_pattern` promoted from PROPOSED into
  the accepted summary contract (example + semantics in the main body).
- Frontend: the result screen renders the structured verdict under a
  "Movement pattern" heading and suppresses the backend's duplicate
  text line when the structured field is present; null/absent renders
  nothing new. Two new component tests pin both states.
- Verified live: rebuilt stack healthy in fixture mode with shadow
  enabled by default (no load error); paced fixture frames recorded
  simulated predictions; backend container read the same snapshot over
  the compose network; browser check (playwright-core) showed the
  section absent on the real fixture summary and present — without the
  raw line duplicated — with a synthetic verdict injected at the network
  layer (screenshots in %TEMP%\rehabloop-muse\pattern-{before,after}.png).
  Frontend gates: lint 0 errors (5 pre-existing warnings), 260/260
  tests, build + typecheck green. At that point `format:check` still
  flagged the former RecoveryTwinScreen.tsx (pre-existing drift); the
  rename pass's Prettier run has since formatted it and the check is
  green.
- Demo sign-ins re-verified (patient/clinician roles). ElevenLabs: 0 new
  calls. Nothing pushed.

## 2026-12-17 — documentation consolidation; remaining Steve items landed

- Steve's remaining parts landed today (approval recorded by Lennox):
  structured baseline display on the result screen (`467861b`), Recovery
  Twin renamed to Movement Replay with `/twin` redirecting to `/replay`
  (`a18f140`), the remaining PROPOSED contract appendix accepted
  (`eeba151`), and the two uncached voice phrases (`bend_leg`,
  `return_leg`) prewarmed — 2 ElevenLabs calls, lifetime counter now
  6/80, all 26 whitelisted cue ids have cached audio.
- Already-done items re-verified and stale tracker lines corrected:
  navigation resolves the real latest session and the patient's own
  protocol (`sessionLinks.ts`); the "AI-generated explanation" card is
  now "Session report" with an "AI-written overview" badge; comparison
  dates render in the follow-up comparison.
- Docs consolidated: `OVERNIGHT_EXERCISES_STATUS.md`,
  `OVERNIGHT_VOICE_STATUS.md`, `OVERNIGHT_ML_STATUS.md`,
  `DEVELOPMENT_ROADMAP.md` and `docs/BACKEND_STATUS.md` were removed;
  unique content is folded into this tracker and the owning docs
  (`ml/data/`, `ml/experiments/`, `docs/api_contract.md`,
  `docs/movenet_pipeline_status.md`). Git history keeps the originals.
  Carried-over backend validation record: migrations applied through the
  authorized Supabase workflow include `20261125090352` (write
  boundaries), `20261125090508` (atomic session writes),
  `20261128213609` (rep events) and `20261128234119` (session shares);
  live ACL checks confirmed anonymous access removed and signed-in
  session writes denied; a synthetic RLS/RPC smoke passed with rows
  rolled back. Leaked-password protection still needs a Supabase Auth
  settings change (no MCP operation exposes it).
- Demo sign-in incident (follow-up audit Fix 4) conclusion, folded from
  the former `OVERNIGHT_EXERCISES_STATUS.md`: the original 2026-12-14
  03:21–03:38 UTC password change cause is unknown on the available
  evidence (auth logs for the window were no longer retained); the
  stopped follow-up session then reset both accounts at 04:04 UTC
  (patient to a non-documented value); both were reset to the documented
  passwords on 2026-12-17 and verified.
- ElevenLabs accounting, folded from the former
  `OVERNIGHT_VOICE_STATUS.md`: the original 19 phrases took 19 calls on
  2026-12-13 (cache later rebuilt); arm phrases took 4 calls; today's
  prewarm took 2. The current counter file reads 6/80 for the rebuilt
  cache. `prewarm_voice_cues.py` was not type-clean when written; it was
  re-verified in today's sweep (runs clean, 0 calls, all 26 cached).
- Known limitations carried forward: fixture replay restarts only on a
  genuinely new stream by design (single-user cursor) — the frontend
  remount over-count is fixed (`a1edd9c`, unit-tested in
  `stream.test.ts`) and a long pause still invalidates the in-progress
  rep via `TEMPORAL_GAP` (correct for real cameras too); live rep
  counting continues past the target while the fixture cycles; demo
  bands for protocols `…0103`/`…0104` (rest 0–25, target 84–108) are
  demonstration-only synthetic-geometry values; backend stream tests
  hung once intermittently on 2026-12-17 (three recorded gate runs
  before it were clean).
- `CLAUDE.md` was deleted by the user before the 2026-12-17 audit
  pickup (recorded in the former `OVERNIGHT_EXERCISES_STATUS.md`);
  `AGENTS.md` is the repo guide and remaining doc references now point
  there. `docs/RehabLoop_App_Overview.pptx` is the user's gitignored
  file and was left untouched.
- Sweep (same day): backend 274 passed / 1 skipped (275 collected),
  vision 66/66, frontend 264/264, lint 0 errors, typecheck/format/build
  green, ml ruff clean, compose config valid, no secrets or bundles
  tracked. One real loophole found and fixed: the command palette sent
  signed-in users to the demo protocol id (`a977c09`, regression-tested
  in both live and demo modes); navigation elsewhere already resolved
  real ids. Live browser check: the baseline table renders from the real
  latest summary, `/twin` redirects to `/replay`, and the rig serves
  HTTP 200; the only 404 is the pre-existing favicon.
- Still open (human/Lennox only): rotate `SUPABASE_SERVICE_ROLE_KEY` and
  `NVIDIA_API_KEY` (both were printed into an early local transcript;
  needs console access and cannot be verified from here); real-person
  MoveNet/camera/audio checks; confirm `twin-rig.glb` serving on the
  Vercel deployment (no deployed URL exists in the repo); the
  DPIA/legal gate in `docs/backend_guide.md` §10 before any
  real-patient pilot; merge to `develop` under the change-control steps
  in `docs/api_contract.md`.
