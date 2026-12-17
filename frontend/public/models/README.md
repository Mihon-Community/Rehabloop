# twin-rig.glb — source and licence

`twin-rig.glb` is the Movement Replay schematic rig: a seated figure whose
shin rotates at the knee (`KneePivot`) to replay a recorded projected-angle
trace. It is a schematic measured-plane visualisation, not a biomechanical
model.

## Source

Authored in-repo in Blender (10 named nodes — `HipJoint`, `KneePivot`,
`KneeJoint`, `AnkleJoint`, `Thigh`, `Shin`, `Foot`, `Torso`, `BenchTop`,
`BenchLeg` — and 3 named materials `TwinLimb`, `TwinJoint`, `TwinNeutral`;
see `frontend/src/features/recovery-twin/TwinAvatar.tsx`, which reads the
rig by those names). No third-party assets, scans, or downloads are used.

## Corrections (2026-12-17)

Binary geometry untouched; only node transforms in the GLB JSON chunk were
edited because the authored bench sat ~0.72 units below the figure (the
"seated" figure floated above the bench plate) and the thigh capsule stopped
short of the knee sphere:

- `BenchTop` moved up so its top surface (y = −0.27) meets the thigh
  underside (y = −0.267): the figure now sits on the bench.
- `BenchLeg` moved so the post meets the seat underside and reaches the
  floor (spans y ≈ −1.245…−0.395).
- `Thigh` x-scale 1.05 closes the gap to the `KneeJoint` sphere.
- `Floor` node added reusing the `BenchTop` mesh, scaled flat
  (2.0 × 0.5 × 1.5), top at y = −1.24 where the post lands.

Verified in Chromium (playwright-core): rig loads as `model/gltf-binary`,
WebGL canvas renders the seated figure with the shin hinging at the knee and
the angle arc tracking the recorded value. The `KneePivot` position and the
joint positions read by `useTwinRigScene()` are unchanged in meaning — they
are read from the asset at runtime.

## Licence

Project-authored asset, distributed with this repository under the same
terms as the rest of the codebase. No external licence applies.
