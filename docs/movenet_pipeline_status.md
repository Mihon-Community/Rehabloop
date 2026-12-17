# MoveNet pipeline — status and measured performance

Owner: Lennox. Answers the inspection questions from the "read the project
first" ask: what's actually implemented today, measured directly against
this repo's code and against the running containers, not assumed.

## Integration facts

1. **Variant**: MoveNet SinglePose **Lightning** (not Thunder, not MultiPose).
   `vision_service/app/config.py` (`movenet_model_name`), confirmed against
   the model card URL in `vision_service/config/movenet_keypoint_mapping.yaml`.
2. **Runtime**: TFLite via Google's LiteRT (`ai_edge_litert.compiled_model`),
   CPU only. Runs entirely in `vision_service` (backend process), **not** in
   the browser — the frontend only captures and streams raw frames
   (`getUserMedia` + sampling per `docs/api_contract.md`); there is no
   in-browser pose model, so there is no training/serving runtime mismatch to
   reconcile.
3. **Input preprocessing**: `vision_service/app/movenet_runner.py` —
   base64-decoded JPEG/PNG → RGB → resize-with-pad to 192×192 (MoveNet's
   fixed input size) → raw pixel array. Frame rate is capped by
   `MAX_FRAME_RATE` (default 10 fps since 2026-11-29; the frontend samples at
   8 fps) and enforced server-side in the WebSocket
   handler (`backend/app/api/v1/router.py`).
4. **Keypoint output**: full COCO-17 output read from the model, then mapped
   down to three named points (`selected_hip`/`selected_knee`/`selected_ankle`)
   via `vision_service/config/movenet_keypoint_mapping.yaml` (left = indices
   11/13/15, right = 12/14/16, per the official model card). Confidence below
   `required_confidence` (0.6) marks a landmark invalid. Coordinates are
   normalized (0–1) plus pixel coordinates; `valid`/`confidence` carried
   per-point.
5. **How keypoints are consumed**: `backend/app/services/movement_engine.py` —
   confidence-gated, EMA-smoothed, a 2D projected joint angle at the knee
   (law of cosines on the hip/knee/ankle vectors), fed into a rep-counting
   state machine (`REST → EXTENDING → TARGET_HOLD → RETURNING → REST`). All
   thresholds are clinician-supplied `RepConfig` values, never hardcoded.
6. **ML code/models**: `ml/` holds the offline training pipeline
   (scikit-learn only, still no PyTorch) and its experiment records. The
   trained shadow/family bundles are gitignored local artifacts
   (`ml/models/shadow/`) loaded by the vision service only when
   `EXERCISE_SHADOW_MODEL_PATH` names one; they never sit on the serving
   path. The only model on the serving path remains the pretrained,
   frozen MoveNet `.tflite` file (mounted from outside Git); see
   `AGENTS.md` for the dataset/model handling rules.
7. **Frontend API contracts** (`docs/api_contract.md`): the WebSocket stream
   contract (`FrameEvent` in; `MeasurementEvent`/`QualityWarningEvent` out with
   optional transient `landmarks`; optional `voice_cue` with a bearer-token
   `audio_url`), the session lifecycle state machine, and the fixed
   non-clinical summary schema are all load-bearing — any change here needs
   Steve's review per `AGENTS.md`, and nothing in this document proposes
   changing them.
8. **Docs vs. code discrepancies found**: none currently open as of 2026-12-13.
   The stale “no landmarks” notes in `frontend/README.md`,
   `docs/camera-setup.md` and `docs/frontend_guide.md` have been corrected; the
   live stream now carries transient landmarks and optional voice cues. The
   earlier real discrepancy existed and was fixed this session (not just a doc
   mismatch — an actual runtime bug): `vision_service/app/inference.py` reported the MoveNet
   YAML's mapping version even in fixture/simulated mode, while the backend
   expected a distinct value for fixture sessions, causing every fixture-mode
   frame to fail `MAPPING_VERSION_MISMATCH`. See `TASK_TRACKER.md`'s
   2026-11-26 entry for the fix and live verification.
9. **Fixture mode now counts reps (2026-11-29)**: fixture mode used to replay
   four hand-written frames (projected angle about 141–170°). Those never
   entered the demo protocol's rest band (70–80°) or target band (110–125°),
   so every live fixture session ended with 0 reps. It now replays the
   labelled `fixtures/synthetic_keypoint_sequences/clean_8_reps.json`, paced
   by the fixture's own 200 ms step and advancing at most one frame per
   `/infer` call (`vision_service/app/fixture_replay.py`). No protocol
   threshold, backend, or movement-engine code changed.
   - Measured through the real backend WebSocket (in-memory repo, dev auth,
     `MAX_FRAME_RATE=8`) against the running vision container, 24 s per run:
     - 8 fps: 193 frames sent, 72 dropped as `RATE_LIMITED`, 8/8 reps.
     - 5 fps: 121 frames sent, 0 dropped, 8/8 reps.
   - Offline `MovementEngine` simulation: 8 reps per 22.6 s pass at 5, 8, 12
     and 30 fps.
   - Simulation also showed why plain one-frame-per-call stepping wasn't used:
     it plays 1.6x fast at 8 fps and counts 0 reps above about 10 fps, because
     the smoothed in-target span drops under `hold_ms` 400.
   - Indexing frames by client timestamp wasn't used either: it skips frames
     whenever the rate gate drops one, and lost reps in 81 of 200 jittered
     8 fps runs.

## Measured performance (this machine, CPU-only)

Hardware: Intel Core Ultra 7 155U (12 cores), ~15.5 GB RAM, **no NVIDIA
GPU, no CUDA** (`nvidia-smi` not found). This matches the project's existing
architectural choice — `docker-compose.cpu.yml` runs MoveNet on CPU via
LiteRT, with `OMP_NUM_THREADS`/`MKL_NUM_THREADS` capped at 2 by default.

Real measured inference times against the actually-running Dockerized
vision service this session (not estimates):
- Synthetic validated test frame, in-container smoke test: **47.3 ms**
  per inference.
- Same frame via the new `video_file_replay.py` harness (24 frames): mean
  **15.8 ms** per inference.
- Prior session (`TASK_TRACKER.md`, 2026-11-25): 14.8 ms and 35.3 ms
  on separate runs.

At `MAX_FRAME_RATE=8` (the configured sampling cap), the budget per frame is
125 ms; observed inference is roughly 15–50 ms — comfortably within budget
with wide headroom, even accounting for the rest of the per-frame pipeline
(frame decode, landmark mapping, movement-engine processing, which are all
lightweight deterministic operations, not profiled separately here since
none of them have shown up as a bottleneck). **No performance optimization
work is indicated** — the existing CPU-only setup already meets the
configured frame rate with margin to spare. If a real deployment target ever
needs higher throughput or lower latency than this, that would be the
trigger to revisit (e.g. batching, a smaller input size, or the Thunder vs.
Lightning trade-off), not a default thing to chase now.

## Existing robustness coverage

`backend/scripts/generate_synthetic_fixtures.py` already produces labelled
fixtures covering several of the "edge case" categories that would
otherwise need new tests: `dropout.json` (temporary landmark/person loss),
`low_confidence.json` (unreliable landmarks), `partial_reps.json`
(incomplete repetitions), `second_person_in_frame.json` (multiple people),
`noisy.json` (coordinate/angle jitter). This already covers most of what a
"robust testing" pass would otherwise need to build from scratch for the
*measurement* pipeline (as opposed to a classifier, which doesn't exist).

## 2026-12-13 — doc sync

- Live stream now carries transient selected landmarks and optional
  `voice_cue`; landmarks are not persisted; voice audio requires the session
  bearer token. Only `fixture`/`movenet` are vision modes; `sapien`/Meta Sapiens2
  is not a mode.
- Docs updated: root `README.md`, `ARCHITECTURE.md`, `api_contract.md`
  (additive fields accepted 2026-12-17), `backend_guide.md`,
  `frontend_guide.md`, `camera-setup.md`, `model-smoke-test.md`,
  `vision_service/README.md`, `TASK_TRACKER.md`, and the visual
  reference. The additive API details were accepted with Steve's
  approval on 2026-12-17.
- Browser verification: with a visible tab and an 8 fps fake camera, setup→live
  reached `/live` and an elbow flexion session completed 8 reps with usable
  frames and zero warnings; pause/resume produced no timestamp warnings. A
  hidden tab throttles frames to 1/s and the backend rejects the gaps. The
  vision fixture replay restarts only on a genuinely new stream
  (single-user cursor by design); the frontend persists the frame sequence
  across remounts, so a normal pause/resume no longer over-counts.
  MoveNet itself is not real-person browser-verified; only the
  fixture path and the real WebSocket harness for shoulder/elbow exercises
  were exercised. Frontend 215/215 after a 20 s lazy-route timeout removed the
  timing flake; backend/vision suites green at the last full gate.

## 2026-12-17 — arm exercises in MoveNet mode

- Additive mapping `vision_service/config/movenet_keypoint_mapping_multi.yaml`
  (`rehabloop-movenet-multi-map-1.0`): COCO-17 indices from the official
  MoveNet SinglePose model card (source recorded in the YAML) for
  shoulder/elbow/wrist/hip/knee/ankle on both sides. The knee YAML and its
  version (`rehabloop-movenet-knee-map-1.0`) are untouched, so knee sessions
  keep comparing with older ones.
- `/infer` in MoveNet mode now honours the backend exercise/side hint: elbow
  flexion returns shoulder/elbow/wrist and both shoulder exercises return
  hip/shoulder/elbow for the requested side, reporting the multi-map version;
  knee returns the selected hip/knee/ankle trio from the knee map. A request
  without the hint is unchanged (knee at `MOVENET_TARGET_SIDE`). Unknown
  exercise/side values fail closed (503) in both modes. A backend parity test
  pins the catalog-recorded mapping version to the vision-reported version for
  every enabled exercise in both modes.
- Real-model check (CPU overlay, `VISION_MODE=movenet` for that run only)
  against generated synthetic arm videos
  (`vision_service/scripts/generate_synthetic_test_video.py --exercise ...`,
  replayed through `backend/scripts/replay_video_session.py` with the demo
  bands; bands were not tuned to the result):
  - Shoulder abduction (front-view drawing, left): MoveNet tracked the raised
    arm — peak-frame confidences hip 0.728 / shoulder 0.878 / elbow 0.718, all
    valid; replay over 64 frames: angle 16.6–92.8°, 93.8% usable frames,
    triplet confidence mean 0.761 (min 0.534), but the smoothed angle only
    briefly entered the fixed demo target band and confidence dips reset the
    state machine, so **0 reps** completed.
  - Elbow flexion (side-view drawing, right): confidences stayed mostly below
    the 0.6 gate (elbow 0.506 at rest / 0.374 at peak; replay mean 0.466,
    6.2% usable), angle range 151.2–153.6°, **0 reps**. MoveNet does not
    reliably track this cartoon side-view elbow drawing.
  - Visual overlay of the abduction peak frame shows the returned
    left_shoulder/left_elbow/left_hip crosshairs on the raised-arm joints.
  These are wiring checks on synthetic drawings, not pose-accuracy or
  clinical validation, and real-person MoveNet behaviour remains unverified.
  The stack was returned to fixture mode afterwards (all containers healthy,
  `VISION_MODE=fixture`, backend `AUTH_MODE=supabase`).
