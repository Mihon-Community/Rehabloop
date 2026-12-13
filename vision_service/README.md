# RehabLoop vision service (Lennox, `feature/lennox`)

Standalone FastAPI pose service. `VISION_MODE=fixture` (default) replays labelled
synthetic keypoints and marks **every** response `simulated: true`. Real
`VISION_MODE=movenet` uses the locally mounted MoveNet SinglePose Lightning
model on CPU. See `../docs/model-smoke-test.md` for setup, licence, and limits.

Supported modes are `fixture` and `movenet` only; `sapien`/Meta Sapiens2 is
not a mode. The backend's `VISION_MODE` must match this service's mode (the CPU
overlay sets both).

```powershell
.\.venv\Scripts\Activate.ps1
pip install -r requirements-dev.txt
pytest
ruff check .
ruff format --check .
mypy app
```

MoveNet's COCO-17 mapping is listed in `config/movenet_keypoint_mapping.yaml`.

## Fixture mode replay

Fixture mode replays a labelled sequence from
`fixtures/synthetic_keypoint_sequences/` (`app/fixture_replay.py`). The default
is `clean_8_reps.json`, found at the repo-root `fixtures/` locally and at the
read-only `/fixtures` mount in Docker. Set `FIXTURE_SEQUENCE_PATH` to replay a
different labelled file. The service refuses to start if that file is missing,
malformed, not labelled `simulated: true`, or not labelled
`model: fixture-simulated` / `mapping_version: rehabloop-knee-map-1.0`. There
is no fallback to hand-written frames.

Each `/infer` call advances at most one fixture frame, and only after the
fixture's authored step (200 ms) has passed on the caller's clock. So the
sequence plays at its authored speed at 5–8 fps (and faster), and frames
dropped by the backend's `MAX_FRAME_RATE` gate never make it skip a frame. A
non-increasing `sequence` or `timestamp_ms` restarts the sequence from the
first frame (that is a new stream). `/infer` carries no session ID, so two
fixture streams running at once share one cursor and restart each other.
Fixture mode is for single-user demos and tests. Fixture angles and bands are
engineering fixtures, not clinical values.

The `/infer` response includes the selected hip/knee/ankle landmarks with
confidence/valid flags; the backend forwards them in
measurement/quality_warning events. Landmarks are transient, live-only, and
never persisted. Voice cues are backend-only; this service does not synthesize
or stream audio.
