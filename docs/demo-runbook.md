# Demo runbook (stub)

Owner: both.

## Before the demo

- Confirm the selected path is MoveNet or labelled fixture. There is no
  `sapien`/Meta Sapiens2 mode. `fixture` is always simulated; `movenet` is real
  CPU inference and requires the model/CPU overlay. Check `/health` mode and
  the simulated flag, and keep backend/vision `VISION_MODE` equal. Patient-facing
  use requires consent, privacy review and validation; do not treat pose
  estimates as clinically validated measurements.
- Start vision first, check `/health` (mode + simulated flag), then API, then UI.
- Verify no raw-video persistence and that the Supabase bucket is private.
- Confirm RLS matrix passes, synthetic accounts have the right roles, and no
  real patient data is present.
- Check NVIDIA key/model; test that removing the key yields the deterministic
  summary. Keep a labelled backup clip and synthetic keypoint sequence.

## During

- State clearly which path is live: real inference, processed clip, or labelled
  synthetic fixture. Show protocol -> consent -> framing -> session -> result ->
  trend -> Movement Replay -> constrained explanation. The live stream includes
  transient landmarks and optional voice_cue; show the SIMULATED badge only for
  fixture. If demonstrating voice, note that audio is fetched with the session
  bearer token and captions are the fallback.
- Report measured test-set size and errors; never present math unit-test
  accuracy as clinical accuracy.

## After

- Delete temporary demo sessions per the retention plan, clear frame buffers,
  rotate any exposed secret, and record limitations truthfully.

## 2026-12-13 — multi-exercise demo

The synthetic demo now includes elbow flexion (left), shoulder abduction
(right) and shoulder flexion (left) protocols alongside knee extension. Demo
with the fixture vision service and the 8 fps fake camera, with the browser tab
visible: start an arm protocol, complete 8 reps, then check the result labels
the measured joint and the generic angle keys. Shoulder abduction/right and
shoulder flexion/left also replay through the WebSocket harness with 8 reps,
111.7–180.0° (range 68.3), 100% usable frames and the expected voice cues.

Fixture replay is simulated and restarts its labelled sequence only on a
genuinely new stream (single-user cursor by design); the frontend persists
the frame sequence across remounts, so a normal pause/resume run does not
over-count. Keep the
tab foreground for live checks — a hidden tab throttles frames to 1/s and the
backend reports TEMPORAL_GAP. These are plumbing demos, not clinical accuracy
evidence, and no real patient data is used. The protocols in
`supabase/seed/001_synthetic_demo.sql` use synthetic geometry matched to the
fixtures, not clinical thresholds; clinicians must supply their own parameters.
