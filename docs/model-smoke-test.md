# Model smoke test — MoveNet SinglePose Lightning

Owner: Lennox. This is the default real pose model for CPU inference. The
[official model card](https://storage.googleapis.com/movenet/MoveNet.SinglePose%20Model%20Card.pdf)
specifies a 192×192 RGB input, 17 COCO keypoints, and confidence scores. The
model is licensed under Apache 2.0. See also
[TensorFlow's MoveNet guide](https://www.tensorflow.org/hub/tutorials/movenet).

Supported vision modes are `fixture` and `movenet` only; `sapien`/Meta Sapiens2
is not a mode. `fixture` is the default/dev deterministic path; `movenet` is
the real CPU path. The backend's `VISION_MODE` must match the vision service;
the CPU overlay sets both.

## Fixture path

The normal local workflow defaults to `VISION_MODE=fixture`; fixture responses
are always marked `simulated: true`. Use this for UI and pipeline work without
camera images or model weights.

## CPU MoveNet path

MoveNet SinglePose Lightning is intended for latency-sensitive movement and
fitness applications. It returns one pose. When multiple people appear, it may
focus on the person closest to the image center; it does not provide reliable
multi-person selection or tracking. Treat its keypoints as estimates, not
validated anatomical measurements.

1. Download the official TensorFlow Hub LiteRT/TFLite artifact to a directory
   outside the repository. The model is Apache-2.0 licensed:

   ```text
   https://tfhub.dev/google/lite-model/movenet/singlepose/lightning/tflite/float16/4?lite-format=tflite
   ```

2. Set these values in the gitignored root `.env`:

   | Variable | Meaning |
   |---|---|
   | `VISION_MODE=movenet` | Enables real MoveNet inference |
   | `MOVENET_MODEL_ROOT` | Host directory containing `movenet_singlepose_lightning.tflite` |
   | `MOVENET_MODEL_PATH=/models/movenet_singlepose_lightning.tflite` | Read-only container path |
   | `MOVENET_TARGET_SIDE=left` | Selects `left` or `right` leg |

   The model directory is mounted read-only. The model file must stay outside
   Git and is never copied into the Docker image.

3. Start the CPU vision service (or start the backend too if you want its API):

   ```powershell
   docker-compose -f docker-compose.yml -f docker-compose.cpu.yml up --build -d vision_service
   ```

4. Run the repeatable synthetic check from inside the container:

   ```powershell
   docker-compose -f docker-compose.yml -f docker-compose.cpu.yml exec -T vision_service python scripts/synthetic_movenet_smoke.py --url http://127.0.0.1:8001
   ```

   It checks `/health`, `/mapping`, and `/infer` using a generated 640×480
   seated figure held in memory. Expected output includes
   `valid_landmarks=3/3` and `Smoke test passed`. This verifies wiring only;
   it does not measure pose accuracy.

The `/infer` response includes the selected hip/knee/ankle landmarks. The
backend adds these to `measurement`/`quality_warning` events, and the frontend
renders them over the live camera. They are transient, live-only, and never
persisted; they are not clinical measurements. Voice cues are backend-only;
this smoke test does not cover them. A `voice_cue.audio_url` must be fetched
with the session bearer token, and captions are the fallback.

5. You can also open `http://localhost:8001/health` in a browser. It should
   report `mode=movenet`, `model=movenet-singlepose-lightning`, and
   `simulated=false`.

To start the backend and its required vision dependency, run:

```powershell
docker-compose -f docker-compose.yml -f docker-compose.cpu.yml up --build -d backend
```

The frontend camera setup and live-session flow can capture and stream camera
frames to the backend after the user accepts the session consent prompt. For
a model-only check, use synthetic input as described above; this does not test
camera quality or clinical accuracy.

To create a visual overlay from the generated seated figure, run:

```powershell
docker-compose -f docker-compose.yml -f docker-compose.cpu.yml exec -T vision_service python scripts/synthetic_movenet_overlay.py --url http://127.0.0.1:8001 --output /app/synthetic-movenet-overlay.png
```

The script saves the generated PNG at
`vision_service/synthetic-movenet-overlay.png` (ignored by Git) and reports the
selected-leg landmark count. It uses no camera or patient footage. A successful
overlay is an engineering visual check only, not clinical validation.

The mapping comes from the official model card's COCO-17 order: left
hip/knee/ankle = 11/13/15, right = 12/14/16. Output coordinates are mapped
back from the centered square padding to the original frame. Confidence below
0.6 marks a landmark invalid. Review synthetic overlays and movement output
before interpreting any result.

MoveNet's model licence does not replace consent, privacy, data-protection, or
clinical validation requirements. Obtain explicit consent before any
patient-facing use. Do not claim diagnosis, recovery, treatment, or clinical
accuracy based on model output.

## Video file replay (no live camera needed)

When a live webcam isn't available, replay a locally held video file instead
of capturing from a camera. Point either script at a clip placed in
`fixtures/approved_test_frames/` (gitignored, never committed) or at any other
local path outside Git — only use footage you have the rights and consent to
use; never real patient footage.

1. Keypoint-detection check against the running MoveNet vision service (start
   it with `VISION_MODE=movenet` first):

   ```powershell
   cd vision_service
   python scripts/video_file_replay.py <path-to-video> --url http://127.0.0.1:8001
   ```

   This reports `person_detected_pct`, per-landmark valid percentage and mean
   confidence, and mean inference time across the sampled frames.

2. End-to-end rep-count/angle check through the vision service *and* the
   movement engine:

   ```powershell
   python backend/scripts/replay_video_session.py <path-to-video> \
     --target-reps N --rest-min-deg X --rest-max-deg Y \
     --target-min-deg A --target-max-deg B
   ```

   The angle-band and rep-count arguments must come from an actual
   clinician-approved protocol — the script accepts no defaults for them and
   invents no clinical numbers.

Both scripts are engineering checks only: they verify wiring and plausibility
on a recorded clip, not clinical accuracy, and the app still does not
diagnose, predict recovery, or assess treatment from their output.
