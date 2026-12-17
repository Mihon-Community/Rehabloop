# Phase 0 — leave-one-participant-out cross-validation (2026-12-17)

Why: Phase 2's headline numbers came from single held-out participants
(val = P21 at 0.815, test = P22 at 0.617). Neither estimates generalisation
to unseen people. This evaluation pools all 674 extracted clips (9
participants) and scores every clip with a model that never saw its
participant (leave-one-participant-out CV). Raw results:
`cross_validation.json`; code: `ml/src/training/cross_validation.py`.

## Headline (chosen config: HistGradientBoosting, full features, bodycentric)

| variant | pooled acc | pooled bal. acc | pooled macro F1 | fold acc mean ± std |
|---|---|---|---|---|
| with `clip_frames` | 0.844 | 0.842 | 0.841 | 0.841 ± 0.070 |
| without `clip_frames` | 0.844 | 0.840 | 0.838 | 0.839 ± 0.051 |

Per-fold accuracy (without duration): P02 0.778, P04 0.914, P05 0.877,
P07 0.864, P08 0.863, P09 0.778, P10 0.778, P21 0.877, P22 0.827.
Person-to-person spread (0.78–0.91) is the dominant uncertainty — exactly
what the single-participant Phase 2 splits could not show.

Pooled per-class F1 without duration: E01 0.854, E02 0.970, E03 0.800,
E04 0.805, E05 0.850, E06 0.914, E07 0.696, E08 0.741, E09 0.915.
E07/E08 (whole-body leg movements on wide full-room footage) remain the
weakest classes, matching the Phase 1 framing caveat. P09/P10 (the only
female participants) cover E01–E06 only, so their folds carry no E07–E09
support; their pooled accuracy on the classes present is 0.778 each.
Cross-gender generalisation remains unclaimable from this sample.

## Duration shortcut: resolved

The Phase 2 val-only diagnostic suggested `clip_frames` was worth ~6 points
(P21). Under LOPO-CV it is worth 0.000 pooled and removing it tightens fold
spread (std 0.070 → 0.051). `clip_frames` has been removed from
`features.py` permanently (full = 147 features, compact = 59). Note the
Phase 2 research checkpoint under `ml/models/trained/` predates this
removal and still expects the old 148-feature vector; it is research-only
and gitignored.

## Person-crop experiment: deferred, with reason

Re-extraction with person-crop/upscale would test whether MoveNet's low
confidence on wide shots (mean 0.487) is what limits E07/E08. Deferred:
features are already bodycentric-normalised, pooled accuracy is 0.844
without any preprocessing change, and a crop step would alter serving
preprocessing — a production decision that belongs with the shadow
deployment phase, evaluated there against live framing rather than dataset
framing. The raw videos and extraction pipeline (`ml/src/pose_estimation/`)
are retained, so the experiment stays runnable.

## What this does and does not establish

Establishes: the Phase 2 approach generalises across people far better
than the single-participant test figure implied, and the duration shortcut
is not load-bearing. Does not establish: accuracy on RehabLoop's own
catalogue exercises (different taxonomy — Phase 1), accuracy under product
camera framing (shadow phase), or any claim about the two female
participants' missing classes.
