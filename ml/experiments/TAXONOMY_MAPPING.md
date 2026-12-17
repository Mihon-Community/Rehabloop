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
