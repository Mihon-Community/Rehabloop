# Synthetic keypoint sequences

Labelled, deterministic 2D landmarks for engine and fixture-mode checks. These
files contain no person, patient, approved footage, or live model output.

## Knee extension (9 replay fixtures + 1 illustrative trace)

- `clean_8_reps.json` — eight full cycles; the default fixture-mode replay.
- `noisy.json` — the same cycles with seeded sub-degree jitter.
- `dropout.json` — an occlusion interrupts a partial cycle; only the later full
  cycle may count.
- `low_confidence.json` — required landmarks fail the confidence gate.
- `partial_reps.json` — the target is reached but not held long enough.
- `second_person_in_frame.json` — every frame has two people and must be
  rejected.
- `variable_speed.json` — rep timing varies.
- `camera_drift.json` — the frame drifts over the sequence.
- `persistent_partial_visibility.json` — one landmark stays unreliable.
- `seated_knee_extension_synthetic.json` — original four-frame illustrative
  trace, not a full-rep sequence.

## Single-joint arm exercises (8 variants each, 24 files)

For `elbow_flexion`, `shoulder_abduction` and `shoulder_flexion`, each has
`clean`, `dropout`, `low_confidence` and `partial_reps` for both sides:

- `elbow_flexion_clean.json` / `elbow_flexion_clean_right.json`
- `elbow_flexion_dropout.json` / `elbow_flexion_dropout_right.json`
- `elbow_flexion_low_confidence.json` / `elbow_flexion_low_confidence_right.json`
- `elbow_flexion_partial_reps.json` / `elbow_flexion_partial_reps_right.json`
- the same four pairs for `shoulder_abduction` and `shoulder_flexion`.

The right-side files are generated with true right-side geometry from the
shoulder–elbow plane, not by mirroring x coordinates. Each arm fixture carries
its `exercise_type`, `side` and the full three-keypoint triplet so the engine
can be exercised without a protocol row.

Shoulder geometry (corrected 2026-12-17): both shoulder exercises are
*opening* movements measured at the hip–shoulder–elbow angle. At rest the arm
hangs at the side (angle ≈12°, elbow below the shoulder); a rep raises the arm
out (abduction, front view) or forward (flexion, side view) to ≈96°, about
horizontal, then returns. The forearm/wrist points follow the moved elbow so
the full skeleton stays coherent. Elbow flexion is unchanged: a *closing*
movement from ≈180° (arm straight) to ≈110°. Knee fixtures are unchanged.

## Regenerating

```powershell
python backend/scripts/generate_synthetic_fixtures.py
```

This writes 33 labelled fixtures: 9 knee, 8 elbow, 8 shoulder abduction and 8
shoulder flexion. `clean_8_reps.json` is also what the vision service replays
in `VISION_MODE=fixture` for a knee session (override with
`FIXTURE_SEQUENCE_PATH`; see `vision_service/README.md`). An arm session sends
an internal exercise/side hint so the vision service selects the matching
`_right`/`_left` file. The service refuses to start on a file that is not
labelled `simulated: true` with the expected mapping version, so keep the
labels intact when regenerating.

Every consumer must preserve the top-level `simulated: true` label. Coordinate
values and configured angle bands are engineering fixtures, not clinical
thresholds or model-accuracy evidence.
