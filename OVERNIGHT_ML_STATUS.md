# Overnight ML/vision status — 2026-11-26

Owner: Lennox. Tracks the overnight mission request to build RehabLoop's
ML/vision/performance work autonomously. Read this alongside `TASK_TRACKER.md`
(overall backend/vision state), `DEVELOPMENT_ROADMAP.md`, and the two detail
docs it points to (`docs/movenet_pipeline_status.md`,
`docs/rehab_dataset_landscape.md`).

## Unblocked 2026-11-26 23:59 (commit c4a22a9)

Lennox committed the `AGENTS.md` change that permits exercise-recognition
and movement-category/deviation classifiers built from permitted dataset
annotations. `CLAUDE.md` updated to match (its old "direct conflict"
wording was stale). Actual classifier-building work has started — see
"Phase 1: in progress" below. The line that's still firmly in force: no
model may infer injury, danger, clinical status, recovery, prognosis, or
progression, or recommend treatment/exercise targets.

## Phase 1 (dataset acquisition + offline pose extraction): DONE

Dataset: **MobiPhysio** (Harvard Dataverse, CC0 1.0, `commercial_ok`, 9
labelled AROM physiotherapy exercises E01–E09, EAAQ physiotherapist
accuracy scores). WLU/Kaggle stays blocked (needs an account not available
here — see `docs/rehab_dataset_landscape.md`).

**674/674 planned videos downloaded** (28.17 GB, every file size+MD5
verified against the Dataverse listing) and **674/674 keypoint sequences
extracted** (149,401 total pose frames) — participant-disjoint splits:
train (512 videos, P02/P04/P05/P07/P08/P09/P10), val (81, P21 held out
entirely), test (81, P22 held out entirely). All 9 exercise classes present
in every split. One real hiccup, caught and fixed, not just reported: the
first extraction pass hit 29 "missing" files because the orchestrating
script's own file-count check raced the last few (largest) downloads still
being flushed to disk — confirmed by exact byte-size match once settled,
then re-ran extraction (idempotent, skips already-done work) to pick up all
674. No data was actually lost or corrupted.

Pipeline: `ml/src/pose_estimation/` reuses `vision_service/app/movenet_runner.py`'s
`MoveNetRunner` directly (same `.tflite`, same preprocessing — training-
serving consistency), read-only, nothing under `vision_service/app/`
touched. Keeps the full 17 COCO keypoints (not just the 3-point live-API
mapping), since MobiPhysio spans upper body/trunk, not just hip/knee/ankle.

**Honest measurement-quality finding**: mean per-clip keypoint confidence
0.161–0.742 (mean 0.487); 173/674 clips average below 0.40. MobiPhysio is
wide full-room smartphone footage, and MoveNet Lightning's 192×192 input
expects the person to fill more of the frame — a real limit of this
pose model on this footage, not an exercise property. No crop/upscale/model
swap was introduced to "fix" this, since Phase 1 required byte-identical
production preprocessing; it's carried forward as a caveat for Phase 2.

Full detail: `ml/data/dataset_report.md`, `dataset_manifest.csv`,
`license_review.md`, `download_log.md`; data under `ml/data/raw/` and
`ml/data/processed/` (both gitignored — nothing here will be committed).
Documented gaps (deliberate, not errors): only `FL`/`LL`/`O` variations
downloaded (jitter/low-res dropped to stay in budget); only 9 of 58
participants used; val/test are male-only because no female participant
has full 9-exercise coverage in the source dataset (E07–E09 have zero
female examples in this sample) — cross-gender generalisation cannot be
claimed from this sample.

## Phase 2 (baseline exercise-recognition model): DONE 2026-11-27

**Headline: 61.7% test accuracy on 9 balanced exercise classes** (macro F1
0.597), against an 11.1% majority-class floor and an 18.5% stratified-random
floor. Validation was 81.5% — and that 20-point val/test gap is the real
finding, see below.

What it predicts: which of MobiPhysio's nine dataset-annotated exercise
categories (E01–E09) a clip is. Nothing else. No quality score, no EAAQ
target, no injury/clinical/recovery/progression inference of any kind.

- **Features** (148 per clip): variable-length sequences (39–320 frames)
  collapsed into per-keypoint confidence-weighted mean/std/travel-range of
  x,y plus frame-to-frame displacement stats, three limb/trunk motion-share
  ratios, and nine whole-clip descriptors. Coordinates re-expressed per
  frame relative to mid-hip and divided by a clip-level torso scale.
  Everything is confidence-weighted on purpose — MoveNet emits 17
  coordinates whether or not it found the joint, and mean confidence on
  this footage is only 0.487.
- **Model**: scikit-learn `HistGradientBoostingClassifier` (300 iters, lr
  0.1, 31 leaves, seed 42). Picked from 16 candidates (RF vs GB × 60- vs
  148-feature set × raw vs body-centric coords) **on val only**; test was
  read once after the config was locked. CPU, ~10 s total train time, no
  GPU, no PyTorch, no external spend.
- **Honest caveat that matters more than the number**: val is one
  participant (P21) and test is one participant (P22). 0.815 vs 0.617 is
  two draws from a population of one each, and the spread between them is
  bigger than the spread across all 16 models on val. Neither figure is a
  generalisation estimate. Widening the held-out sets has to come before
  anyone quotes 0.617 as "the" accuracy.
- It is **not** an input-quality difference: mean MoveNet confidence is
  0.502 on val and 0.497 on test. The gap is how the two people move.
- Weakest classes on both splits are E07 Hip Joint Flexion / E08 Both Leg
  Flexion / E09 Back Extension, mostly confused with *each other* — exactly
  the whole-body movements where Phase 1's wide-full-room framing problem
  bites hardest. The framing caveat carried forward from Phase 1 shows up
  in the results as predicted.
- **One shortcut found and measured, not hidden**: clip duration differs
  systematically by class (E04 ~156 sampled frames, E08 saturating the
  320-frame cap). A val-only ablation puts the frame-count feature at ~6
  accuracy points (0.815 → 0.753); the remaining 0.753 is genuine pose
  geometry. Deliberately *not* removed in this phase — evaluating that
  change would have meant re-reading test, which is the one thing this
  phase forbids. It's the top candidate change for Phase 3.
- **Skipped, saying so plainly**: no LSTM/TCN comparison. That step was
  optional; PyTorch isn't installed in `ml/.venv` and adding a training
  framework wasn't worth the scope. Still no PyTorch anywhere in this repo.
- Code: `ml/src/training/features.py`, `ml/src/training/train_classifier.py`,
  `ml/src/evaluation/metrics.py`, `ml/src/evaluation/report.py`. Ruff +
  ruff-format clean. Phase 1 sequences reused as-is; no pose re-extraction,
  nothing under `vision_service/app/` touched.
- Reports: `ml/experiments/TRAINING_SUMMARY.md` (start here),
  `EXPERIMENT_LOG.md` (full confusion matrices, per-class F1, camera-angle
  and lighting/occlusion breakdowns), `MODEL_COMPARISON.md` (baselines vs
  models side by side), `ml/models/MODEL_PROVENANCE.md` (lineage, splits,
  checkpoint SHA-1).
- **Checkpoint is research-only**: `ml/models/trained/` (gitignored, left
  that way). Not wired into the backend, any FastAPI route, or anything
  live-serving. **Not production-cleared** — that stays true regardless of
  the CC0 licence, because integration is a separate decision nobody has
  made.

## Phase 0 (evaluation integrity): DONE 2026-12-17

Lennox approved the "actually an AI application" programme (see the
2026-12-17 section appended at the end of `TASK_TRACKER.md` for the
four-problem frontend work this followed; the ML programme itself is
tracked here). Phase 0 replaced the single-participant val/test reads with
leave-one-participant-out CV over all 674 clips / 9 participants
(`ml/src/training/cross_validation.py`, results in
`ml/experiments/cross_validation.json` and `CROSS_VALIDATION.md`).

- Pooled out-of-fold accuracy 0.844 (macro F1 0.838-0.841), fold spread
  0.78-0.91. Phase 2's 0.617 test figure was a hard-participant draw, as
  suspected at the time.
- The `clip_frames` duration shortcut is worth 0.000 pooled under LOPO and
  has been removed from `features.py` (full = 147 features). The Phase 2
  research checkpoint predates the removal (still research-only,
  gitignored).
- Person-crop re-extraction experiment deferred with recorded reasoning
  (see `CROSS_VALIDATION.md`); raw videos retained.

## Phase 1 (taxonomy mapping): DONE 2026-12-17 — retraining blocked on data

Full analysis: `ml/experiments/TAXONOMY_MAPPING.md`; measured probe:
`ml/src/training/taxonomy_probe.py` (joint-angle percentiles per class on
confidence-gated frames).

- Only E01 Abduction (+E02 lowering phase) maps onto the catalogue, as the
  shoulder-abduction pattern family (measured right hip-shoulder-elbow
  sweep 17°→147°). E08 Both Leg Flexion shares the knee triplet but is a
  different movement in the opposite direction — rejected as a
  knee_extension stand-in, deliberately.
- elbow_flexion, shoulder_flexion and knee_extension have no MobiPhysio
  coverage. Retraining onto the product taxonomy is blocked on licensed
  data, not modelling: WLU (MIT, closest match) needs Kaggle credentials
  that don't exist here; the Mendeley upper-limb dataset (listed CC BY)
  is the next candidate pending on-page licence verification.
- MobiPhysio can still support shadow deployment over its own 9-class
  taxonomy (Phase 2) while the data decision is open.

## Phase 2 (shadow deployment): DONE 2026-12-17, disabled by default

The Phase 2-config model (HGB/full/bodycentric, now 147 features) was
retrained on all 674 clips (`ml/src/training/train_shadow_model.py`) and
wired into the vision service as a shadow classifier
(`vision_service/app/exercise_shadow.py`): it observes raw COCO-17
keypoints beside the production path, accumulates a rolling 48-frame
window per exercise/side hint, and records predictions to
`GET /shadow/exercise-recognition`. Nothing consumes them; `/infer`'s
contract and behaviour are unchanged, and any shadow failure degrades to
a logged no-op (tested, including an exploding stub model).

Measured in the rebuilt container (bundle copied in, engine driven
in-process; the running service stays disabled — no compose env/volume
exists yet, proposed under Steve's review in `ml/models/MODEL_PROVENANCE.md`):

- Feature extraction: 4.8 ms median per window.
- `predict_proba`: ~130–240 ms median per call — far above a frame budget,
  so prediction runs on a background worker; `/infer` only appends to a
  deque. At the live 8 fps cadence: 4/4 predictions, 0 dropped windows,
  worker ~135 ms per prediction every ~3 s. Burst replay overflows the
  bounded queue by design (drops counted in the snapshot).
- Serving deps pinned to training versions (scikit-learn 1.9.1 /
  joblib 1.6.0) after a 1.10 skew warning at first load.
- Fixture-stream predictions are labelled `simulated_input`; agreement on
  synthetic poses is meaningless and was not measured as accuracy. Real
  agreement measurement needs MoveNet mode with a person in frame (human
  check), and only the E01/E02→shoulder-abduction family maps onto the
  catalogue at all (Phase 1) — everything else the shadow emits is
  dataset-taxonomy telemetry until Phase 3's data decision lands.

## Phase 3 (first user-visible pattern): DONE 2026-12-17, shoulder family only

**Phase 3a — Mendeley route rejected on probe evidence.** The Mendeley
upper-limb dataset's licence verified clean on-page (CC BY 4.0, live
record `49h9dcwx5v`, 491 videos) — see
`ml/data/mendeley_upper_limb_license_review.md`. The footage itself is
unusable for this product: forearm close-ups with the person out of
frame. MoveNet mean confidence 0.10–0.19 on those clips; an arm-crop
variant was worse (0.045–0.122). Corpus not kept, probe retained outside
Git. Licence was never the blocker; framing was.

**Phase 3b — shoulder-family classifier** (`b2b857d`). Binary
family-vs-rest model (MobiPhysio E01+E02 vs the other seven classes),
same HGB/full/bodycentric configuration, evaluated leave-one-participant-
out over 674 clips (`ml/src/training/train_family_model.py`, results in
`ml/experiments/family_model.json`):

- Pooled LOPO accuracy 0.958, family precision 0.941, recall 0.883,
  F1 0.911, ROC AUC 0.988. Per-fold accuracy 0.889–1.000 — the lowest
  fold is one participant's movement style, reported as-is.
- Bundle: `ml/models/shadow/shoulder_family_v1.joblib` (gitignored,
  863,819 bytes, SHA-1 in the results JSON). Classes are
  `other` / `shoulder_abduction_family` — the only vocabulary the
  backend interprets today.

**Phase 3c — pattern field in summaries** (`a902b7d`; contract entry
accepted with Steve's approval 2026-12-17, deployment wiring and
frontend display landed the same day — see below). Session summaries gain an
optional `exercise_pattern` (`pattern_class`, `n_windows`,
`family_windows`, `median_confidence`) plus one deterministic
observed-values line. The backend reads the vision shadow snapshot at
summary time (best-effort; any failure → `null`, never a failed summary)
and counts only real-input windows (`simulated_input: false`) whose hint
matches the session's exercise (only `shoulder_abduction` has a family
bundle) and whose `recorded_at` falls inside the session's
[started_at, ended_at] window; at least three windows required. Vision
predictions gained `recorded_at` for this attribution. The result
screen renders the structured verdict under a "Movement pattern"
heading (superseding the backend's text line, never duplicating it).

Live proof (fixture stack restored afterwards; temp compose override
used for the proof only, deleted after):

- Fixture mode with the family bundle mounted: 72 paced `/infer` frames
  → 5 shadow predictions, all `simulated_input: true`, recorded_at set;
  backend container's `VisionClient.shadow_snapshot()` returned the same
  5 over the compose network. (An unpaced burst produced 0 — the bounded
  worker queue drops overflow windows by design, counted in the snapshot.)
- MoveNet mode (CPU overlay) replaying a generated synthetic
  shoulder-abduction video (96 frames, ~36 ms/frame, person detected on
  all): 3 predictions, 0 dropped, all `simulated_input: false`, hint
  `shoulder_abduction/left`, latencies 16–70 ms. All three classified
  `other` — a drawn stick figure is not MobiPhysio footage, so this
  proves the plumbing, not recognition. Recognition agreement on a real
  person remains a human check.
- Gates: backend 274 passed / 1 skipped (275 collected), vision 66/66,
  ruff/format/mypy clean on both. Stack verified back to fixture mode
  (`VISION_MODE=fixture`, `AUTH_MODE=supabase`, shadow unset) and healthy.

**Deployment landed 2026-12-17 with Steve's approval**: tracked
`docker-compose.yml` now sets `EXERCISE_SHADOW_MODEL_PATH` (default
`/shadow-models/shoulder_family_v1.joblib`) and mounts
`${EXERCISE_SHADOW_MODEL_ROOT:-./ml/models/shadow}:/shadow-models:ro` on
`vision_service`; `exercise_pattern` moved from PROPOSED into the
accepted contract body in `docs/api_contract.md`; the result screen
displays the structured verdict. Verified on the rebuilt stack: shadow
enabled with no load error, fixture predictions recorded (simulated,
excluded from verdicts), backend reading the snapshot over the compose
network. The bundle file itself remains a local gitignored artifact —
a machine without it runs shadow-disabled (logged, fail-closed) until
the trained bundle is copied into `ml/models/shadow/`. In fixture mode
the verdict stays `null` by design (simulated windows never count).

Known limits: snapshot windows carry no session IDs, so attribution is
by time window + exercise hint — sound for the single-user demo
deployment, approximate under concurrent sessions. The E01–E09 shadow
bundle and the family bundle share the one shadow slot; only the family
bundle's vocabulary is interpreted. Cross-gender generalisation remains
unclaimable from this sample (val/test are male-only; E07–E09 have zero
female examples; the two female participants cover only 6 of 9 classes).
Elbow, shoulder-flexion and knee still have
no licensed training data — WLU remains blocked on Kaggle credentials.

## The one blocked decision — history (resolved 2026-11-26 23:59, commit c4a22a9)

The mission brief's core objective — exercise recognition, repetition-phase
classification, movement-deviation detection — touches the same ground as a
patient-movement classification/recovery model, which `CLAUDE.md`'s old
"Dataset and model-handling rules" flagged as conflicting with `AGENTS.md`,
needing "an actual `AGENTS.md` change the project's stakeholders agree to,
not an inline decision made mid-task." Earlier this session an uncommitted
working-tree edit to `AGENTS.md` carrying exactly that permission was found
and deliberately **not** treated as authorization, since it wasn't yet a
committed, deliberate decision. Lennox then committed it (`c4a22a9`) and
said so explicitly — that's what actually unblocked Phase 1/2 above. Kept
here only as the record of why work paused and then resumed.

## What's already true about the existing pipeline (verified, not assumed)

Full detail in `docs/movenet_pipeline_status.md`. Summary: MoveNet SinglePose
**Lightning**, TFLite/LiteRT, **CPU-only**, runs in `vision_service` (not the
browser — no training/serving mismatch to reconcile). COCO-17 keypoints,
mapped to hip/knee/ankle via `vision_service/config/movenet_keypoint_mapping.yaml`.
Confidence-gated, EMA-smoothed 2D projected knee angle feeds a deterministic
rep-counting state machine — no ML in that layer, by design. Measured
inference: 15–50ms against a 125ms/frame budget (8fps cap) — **no performance
bottleneck found**, so no optimization work was indicated or attempted.

No existing ML training pipeline, PyTorch, or checkpoints exist in this repo
— that's deliberate, not a gap (see `CLAUDE.md`).

## Dataset license research (read-only, nothing downloaded)

Full table in `docs/rehab_dataset_landscape.md`. All six datasets named in
the mission brief now have a license finding:

| Dataset | License status | Commercial use |
|---|---|---|
| WLU Rehabilitation Posture (Kaggle) | MIT | Yes |
| REHAB24-6 (Zenodo) | CC BY-NC 4.0 | No |
| MobiPhysio (Harvard Dataverse) | CC0 1.0 | Yes |
| Upper Limb Stroke Rehab (Mendeley) | CC BY 4.0 | Yes (upper-limb, not knee) |
| UI-PRMD | PDDL v1.0 (public domain) | Yes (skeleton data only, no video) |
| PrimSeq (NYU) | **Blocked** — needs a SimTK account to see actual terms | Unclear |

This table was originally licensing research only; **MobiPhysio has since
been ingested and processed** (Phase 1/2 above) now that the `AGENTS.md`
question is resolved. The others remain research-only records: WLU is
blocked on a Kaggle account, PrimSeq on a SimTK account, and REHAB24-6's
CC BY-NC license would need separate negotiation before any commercial use
(internal research/eval use is fine under its terms, just not attempted
yet). `docs/backend_guide.md` §10's DPIA/legal-review gate is specifically
about a real-patient pilot, not about using already-licensed third-party
research data within its own stated scope — see `CLAUDE.md` for the exact
distinction.

## Done tonight, continued

1. **Test re-verification (done)**: vision pytest still 9/9. Backend pytest
   actually collects **40 passed / 1 skipped (41 total)**, not the "42"
   `docs/BACKEND_STATUS.md` recorded — corrected there and in
   `TASK_TRACKER.md`. `git log --stat` confirms only test additions since
   that doc was written, no deletions, so this was a stale figure, not a
   regression. Ruff/ruff-format/mypy clean on both services. No source code
   touched during verification.
2. **Pose-model research (done)**: `docs/pose_model_research.md` — survey of
   MoveNet Thunder, BlazePose, RTMPose, YOLOv8/11-Pose as measurement-accuracy
   alternatives (explicitly not a classification model). Caveat worth
   repeating: the agent that wrote it did **not** actually have Hugging Face
   MCP tool access despite being asked to use it — it used trained-in
   knowledge of each model's public card/paper instead, and said so plainly
   in the file. Treat it as a first-pass literature survey to be re-verified
   against live sources before anyone acts on it, not confirmed current data.
   Verdict: no switch justified now (no measured bottleneck); MoveNet
   Thunder flagged as lowest-friction option *if* an accuracy problem is
   ever documented later.
3. **Done**: filled the remaining "Robust Testing" edge-case gaps from the
   mission brief — three new synthetic fixtures + tests in
   `backend/scripts/generate_synthetic_fixtures.py` /
   `backend/tests/test_movement_engine.py`:
   - `camera_drift.json`: steady per-frame coordinate drift on top of a
     clean 8-rep cycle. 8/8 counted — confirms the engine's angle math is
     genuinely translation-invariant (it only uses relative joint
     vectors). No bug.
   - `persistent_partial_visibility.json`: ankle confidence held below
     the gate for an *entire* sequence (vs. `dropout.json`'s transient
     1-frame drop). 0 reps, `LANDMARK_CONFIDENCE_LOW` — confirms the
     engine gates hip/knee/ankle identically, with no partial/graceful
     path for losing just one of the three. That's its correct, as-designed
     behavior, not a bug — worth knowing precisely because real footage
     with a borderline-occluded ankle (a known MoveNet/camera-angle
     limitation, see `docs/movenet_pipeline_status.md`) would currently
     score a whole rep as unusable rather than degrading partially.
   - `variable_speed.json`: the same rep shape sampled at 50ms/200ms/400ms
     intervals. 2 of 3 cycles counted — the 50ms one is correctly rejected
     for not clearing `RepConfig.hold_ms`, confirmed by tracing the state
     machine's actual thresholds, not assumed.
   No `movement_engine.py` changes were needed — all three matched
   existing, correct behavior. Backend suite now **43 passed / 1 skipped
   (44 total)**, `test_movement_engine.py` 11→14. Ruff/ruff-format/mypy
   still clean.

## Noticed, not acted on

- `docs/RehabLoop_App_Overview.pptx` appeared in the working tree during
  this session (untracked). Not created by me or any delegated agent —
  presumably dropped in by you. Left untouched.

## Urgent, needs you specifically

- **Rotate `SUPABASE_SERVICE_ROLE_KEY` and `NVIDIA_API_KEY`** — both were
  accidentally printed into a local tool-output transcript (not git) earlier
  this session. Still not rotated. I don't have console access to do this
  myself.
- Re-verify the live Supabase write path once rotated.

## Not attempted, and why

- No knee-extension-specific real footage, and no model wired into the
  backend/API — MobiPhysio has no knee-extension exercise, and integrating
  any trained model into the live product is a separate decision nobody has
  made (see Phase 2's "not production-cleared" note above).
- REHAB24-6, Upper Limb Stroke, UI-PRMD, PrimSeq not yet ingested — licensed/
  scoped in `docs/rehab_dataset_landscape.md` but not acted on; WLU and
  PrimSeq remain blocked on accounts not available here.
- No frontend changes — out of scope per `AGENTS.md`/`CLAUDE.md`; verified
  untouched (`git status` shows nothing under `frontend/`).
- No `docker-compose*.yml` or `docs/api_contract.md` changes — need Steve's
  review first, and nothing required changing them anyway.
