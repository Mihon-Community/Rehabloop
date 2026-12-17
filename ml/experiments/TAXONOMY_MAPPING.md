# Phase 1 — dataset-to-catalogue taxonomy mapping (2026-12-17)

Question: can the Phase 2 classifier (61.7% single-participant test read;
0.844 pooled leave-one-participant-out accuracy, see `CROSS_VALIDATION.md`)
be retrained onto RehabLoop's product taxonomy — knee_extension,
elbow_flexion, shoulder_abduction, shoulder_flexion?

Method: measured geometry, not exercise names. For every extracted clip,
interior angles for the three catalogue triplets (both sides) were computed
on frames where all three keypoints had confidence ≥ 0.5; per-class
medians of per-clip 5th/median/95th percentiles are summarised here.
Reproduction: `ml/src/training/taxonomy_probe.py` (committed with this
mapping).

## Findings per class

| class | measured signature | catalogue relation |
|---|---|---|
| E01 Abduction | Right hip–shoulder–elbow sweeps p5 17° → p95 147° (arm raised); left stays ~20° | **Shoulder abduction family** (frontal-plane raise, one arm) |
| E02 Adduction | Both hip–shoulder–elbow stay ~10–46° (arm near body) | Lowering half of the same frontal-plane family |
| E03 Lateral Rotation | Right elbow angle swings 88°→148°, shoulder angle ~85° held | Rotation — no catalogue equivalent |
| E04 Medial Rotation | Right shoulder angle ~78° held, elbow ~154° | Rotation — no catalogue equivalent |
| E05 Circumduction | Right shoulder angle sweeps 12°→127° (circling) | Mixed plane — no clean equivalent |
| E06 Wrist Extension | Shoulders held ~55–60°, elbows near straight | Distal wrist — no catalogue equivalent |
| E07 Hip Joint Flexion | Knee triplet barely confident (10–25 clips); shoulder ~20° | Hip flexion — no equivalent; low-confidence data |
| E08 Both Leg Flexion | Knee angle p5 ~90–109° (legs flexing) | Knee *flexion* pattern — related joint, opposite direction/exercise to knee_extension; not the same protocol movement |
| E09 Back Extension | Trunk exercise; all triplets near-neutral | Back extension — no equivalent |

## Mapping decision

**Direct map (one):** E01 (+E02 as its lowering phase) → `shoulder_abduction`
pattern family. E01's measured sweep (17°→147°) matches the product
fixture geometry for shoulder abduction (rest ~12° rising to ~96°+; dataset
reps go further). E02 clips are the return phase; labelling the family
"shoulder_abduction" while including E02 is defensible at family level but
blurs direction — for auto-suggestion ("pattern matches shoulder
abduction") family-level is the claim being made, and it is also the
weakest link in this mapping. Flagged, not hidden.

**Related but not equivalent:** E08 (both-leg flexion) shares the knee
triplet with knee_extension but is a different movement in the opposite
direction. Training a "knee_extension" class on E08 would teach the
classifier the wrong pattern. **Rejected.**

**No coverage:** elbow_flexion (E06 is wrist, not elbow), shoulder_flexion
(sagittal raise; E05 circling is not it), knee_extension (above).
MobiPhysio alone cannot train the product taxonomy.

## Dataset decision (licence-gated, per AGENTS.md)

Candidates from `docs/rehab_dataset_landscape.md`, re-checked against the
actual terms before any download:

- **WLU Rehabilitation Posture (MIT, commercial OK):** knee extension and
  arm raise, correct/incorrect — the closest product match available.
  Download is blocked: Kaggle requires an account/API token that does not
  exist in this environment, and the rules forbid working around
  account/login requirements. **Needs Lennox:** provide Kaggle credentials
  or accept the gap.
- **Upper Limb Stroke Rehabilitation Dataset (Mendeley, listed CC BY 4.0):**
  4 upper-limb exercises with complete/incomplete labels — plausible
  elbow/shoulder coverage. Downloadable without an account in principle;
  licence text must be verified on the dataset page before ingestion.
  **Next candidate if WLU stays blocked.**
- REHAB24-6 (CC BY-NC): no commercial use — out for product-path training.
- UI-PRMD (skeletal only): useful later for angle-math validation, cannot
  train a video classifier.
- PrimSeq: no stated data licence, account-gated — blocked.

## Consequence for the programme

Phase 1 retraining on the full product taxonomy is **blocked on data**,
not on modelling. What MobiPhysio *can* support now:

1. A shadow-mode classifier over its own 9-class taxonomy (Phase 2 as
   planned) — measures live agreement/latency on real product streams
   without claiming product-taxonomy accuracy.
2. A shoulder-abduction-family suggestion once shadow evidence exists,
   labelled at family level.

Everything else waits on WLU access or the Mendeley upper-limb download +
licence verification. No dataset with unclear terms will be used to fill
the gap (AGENTS.md), and synthetic fixtures cannot substitute: they are
generated from the catalogue geometry itself, so a classifier trained on
them would only learn to recognise our own generator.

## Addendum 2026-12-17 — Mendeley upper-limb probe: licence OK, footage unusable

The Mendeley route was taken (Lennox delegated the choice; CPU-only
constraint). Licence verified on the dataset page before download:
**CC BY 4.0**, DOI `10.17632/49h9dcwx5v.1` — see
`ml/data/mendeley_upper_limb_license_review.md`. The landscape doc's
original dataset ID (`98xk78zsyj`) no longer resolves; the live record
above carries the same 491-video corpus.

A bounded probe (18 clips, 3 per folder, ~90 MB) was downloaded and
inspected **before** any training use. Findings:

- Filenames decode as `subject_exercise_??_rep` (subjects 01–06,
  exercises 01–04). Every folder's mid-clip frame is a **forearm/hand
  close-up** with the person out of frame (bottle lifts, fist clenches,
  wrist extension over a book) — the camera is aimed at the tabletop
  exercise, not the body.
- Production MoveNet on full frames: mean keypoint confidence
  0.099–0.189 (MobiPhysio corpus: 0.487). Arm-cropping to the visible
  limb made it worse (0.045–0.122): SinglePose fits a miniature
  hallucinated body onto the arm/table edge. There is no preprocessing
  that recovers full-body COCO-17 features from this footage, because
  most of the body was never filmed.
- The four exercises are hand/wrist/forearm strengthening movements.
  None is elbow flexion, shoulder flexion, shoulder abduction or knee
  extension as RehabLoop's catalogue performs them.

**Decision:** the corpus is not used for training, in whole or part. The
probe clips and extracted sequences are retained outside Git solely as
the record of this check. Phase 3 therefore proceeds on the one mappable
family — shoulder abduction (E01/E02) — with the remaining catalogue
exercises gated on WLU credentials or another licence-verified,
full-body-framed corpus. The `complete`/`incomplete` labels were never
touched.
