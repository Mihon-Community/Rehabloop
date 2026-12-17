"""Replay a local video file through the vision service and movement engine.

Use this to validate end-to-end rep counting against a recorded clip when a
live camera/session flow is unavailable. Only use footage you have rights and
consent to use, and keep it out of Git — see fixtures/approved_test_frames/
README.md. This script bypasses session consent/auth checks and is for local
engineering validation only; it must never be pointed at a deployed service or
anything resembling real patient data. Rep-config angle bands must come from an
actual clinician-approved protocol — this script invents no clinical numbers.

The optional --exercise-type/--side/--direction/--mirror-angles options
select the catalog triplet and angle direction for the local engine and
pass the hint to the vision service. They are script-local engineering
validation only: angle bands still arrive as CLI arguments and are never
invented here. Omitting them keeps the original knee behaviour unchanged.
"""

from __future__ import annotations

import argparse
import asyncio
import base64
import sys
from collections.abc import Iterator
from pathlib import Path

import cv2

REPO_ROOT = Path(__file__).resolve().parents[2]
BACKEND_ROOT = REPO_ROOT / "backend"
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

from app.schemas.stream import FrameEvent  # noqa: E402
from app.services.exercise_catalog import require_exercise  # noqa: E402
from app.services.movement_engine import MovementEngine, ProjectedPoint, RepConfig  # noqa: E402
from app.services.vision_client import VisionClient, VisionUnavailableError  # noqa: E402

NON_CLINICAL_NOTE = (
    "RehabLoop provides non-clinical measurements; a qualified clinician "
    "interprets this information. This replay bypasses consent/session "
    "checks and is for local engineering validation only."
)


def iter_sampled_frames(
    video_path: Path, sample_fps: float, max_frames: int
) -> Iterator[tuple[int, int, bytes]]:
    capture = cv2.VideoCapture(str(video_path))
    if not capture.isOpened():
        raise RuntimeError(f"could not open video file: {video_path}")
    source_fps = capture.get(cv2.CAP_PROP_FPS) or 0.0
    if source_fps <= 0:
        source_fps = 30.0
    interval = max(1, round(source_fps / sample_fps)) if sample_fps > 0 else 1
    index = 0
    sent = 0
    try:
        while sent < max_frames:
            ok, frame = capture.read()
            if not ok:
                break
            if index % interval == 0:
                timestamp_ms = round(capture.get(cv2.CAP_PROP_POS_MSEC))
                ok_encode, buffer = cv2.imencode(".jpg", frame)
                if not ok_encode:
                    index += 1
                    continue
                yield sent, timestamp_ms, buffer.tobytes()
                sent += 1
            index += 1
    finally:
        capture.release()


def _resolve_geometry(
    args: argparse.Namespace,
) -> tuple[str, str, str, bool, tuple[str, str, str], str, str]:
    """Resolve exercise/side/direction/mirror/triplet; defaults are the knee path."""
    exercise_id = args.exercise_type or "knee_extension"
    side = args.side or "left"
    exercise = require_exercise(exercise_id)
    direction = args.direction or exercise.direction
    mirror_angles = direction == "closes" if args.mirror_angles is None else args.mirror_angles
    triplet = exercise.triplet(side)  # type: ignore[arg-type] -- argparse restricts side
    return (
        exercise_id,
        side,
        exercise.measured_joint,
        mirror_angles,
        triplet,
        direction,
        exercise.camera_view,
    )


async def run(args: argparse.Namespace) -> int:
    exercise_id, side, measured_joint, mirror_angles, landmark_names, direction, camera_view = (
        _resolve_geometry(args)
    )
    if mirror_angles:
        # Closing exercises run on the mirrored axis, exactly as the session
        # service mirrors clinician bands before building the engine. The
        # CLI bands stay in real-angle terms.
        config = RepConfig(
            rest_min_deg=180.0 - args.rest_max_deg,
            rest_max_deg=180.0 - args.rest_min_deg,
            target_min_deg=180.0 - args.target_max_deg,
            target_max_deg=180.0 - args.target_min_deg,
            dwell_ms=args.dwell_ms,
            hold_ms=args.hold_ms,
            min_rep_duration_ms=args.min_rep_duration_ms,
        )
    else:
        config = RepConfig(
            rest_min_deg=args.rest_min_deg,
            rest_max_deg=args.rest_max_deg,
            target_min_deg=args.target_min_deg,
            target_max_deg=args.target_max_deg,
            dwell_ms=args.dwell_ms,
            hold_ms=args.hold_ms,
            min_rep_duration_ms=args.min_rep_duration_ms,
        )
    client = VisionClient(args.vision_url)
    engine: MovementEngine | None = None
    processed = 0
    triplet_confidences: list[float] = []
    try:
        for sequence, timestamp_ms, frame_bytes in iter_sampled_frames(
            args.video_path, args.sample_fps, args.max_frames
        ):
            encoded = base64.b64encode(frame_bytes).decode("ascii")
            frame = FrameEvent(
                session_id="local-replay",
                sequence=sequence,
                timestamp_ms=timestamp_ms,
                image_b64=encoded,
            )
            try:
                vision = await client.infer_exercise(frame, exercise_id, side)
            except VisionUnavailableError as exc:
                print(f"Replay failed at frame {sequence}: {exc}")
                return 1
            for name in landmark_names:
                point = vision.landmarks.get(name)
                if point is not None:
                    triplet_confidences.append(point.confidence)
            if engine is None:
                # Match the real session_service: the engine's expected model/mapping
                # versions come from the vision service actually in use, not a guess.
                engine = MovementEngine(
                    rep_config=config,
                    target_reps=args.target_reps,
                    min_confidence=args.min_confidence,
                    smoothing_alpha=args.smoothing_alpha,
                    model_version=vision.model,
                    mapping_version=vision.mapping_version,
                    exercise_type=exercise_id,
                    measured_joint=measured_joint,
                    side=side,
                    landmark_names=landmark_names,
                    angle_direction=direction,
                    mirror_angles=mirror_angles,
                    camera_view=camera_view,
                )
            landmarks = {
                name: ProjectedPoint(
                    x=point.x, y=point.y, confidence=point.confidence, valid=point.valid
                )
                for name, point in vision.landmarks.items()
            }
            engine.process(
                landmarks,
                vision.timestamp_ms,
                person_count=1 if vision.person_detected else 0,
                model_version=vision.model,
                mapping_version=vision.mapping_version,
                simulated=vision.simulated,
            )
            processed += 1
    finally:
        await client.aclose()

    if engine is None:
        print("Replay failed: no frames were read from the video file.")
        return 1

    print(f"frames_processed={processed}")
    for key, value in engine.metrics().items():
        print(f"{key}={value}")
    print(f"quality_flags={engine.quality_flags}")
    if args.exercise_type is not None and triplet_confidences:
        # Arm-mode confidence summary only; the default knee output is unchanged.
        mean_confidence = sum(triplet_confidences) / len(triplet_confidences)
        print(f"triplet_confidence_count={len(triplet_confidences)}")
        print(f"triplet_confidence_mean={round(mean_confidence, 3)}")
        print(f"triplet_confidence_min={round(min(triplet_confidences), 3)}")
    print(NON_CLINICAL_NOTE)
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("video_path", type=Path)
    parser.add_argument("--vision-url", default="http://127.0.0.1:8001")
    parser.add_argument("--sample-fps", type=float, default=8.0)
    parser.add_argument("--max-frames", type=int, default=240)
    parser.add_argument("--target-reps", type=int, required=True)
    parser.add_argument("--rest-min-deg", type=float, required=True)
    parser.add_argument("--rest-max-deg", type=float, required=True)
    parser.add_argument("--target-min-deg", type=float, required=True)
    parser.add_argument("--target-max-deg", type=float, required=True)
    parser.add_argument("--dwell-ms", type=int, default=200)
    parser.add_argument("--hold-ms", type=int, default=400)
    parser.add_argument("--min-rep-duration-ms", type=int, default=250)
    parser.add_argument("--min-confidence", type=float, default=0.6)
    parser.add_argument("--smoothing-alpha", type=float, default=0.4)
    parser.add_argument(
        "--exercise-type",
        choices=["knee_extension", "elbow_flexion", "shoulder_abduction", "shoulder_flexion"],
        default=None,
        help="catalog exercise hint for the vision service and engine (default: knee)",
    )
    parser.add_argument("--side", choices=["left", "right"], default=None)
    parser.add_argument("--direction", choices=["opens", "closes"], default=None)
    parser.add_argument(
        "--mirror-angles",
        action=argparse.BooleanOptionalAction,
        default=None,
        help="mirror closing angles internally (default: on for closes exercises)",
    )
    args = parser.parse_args()

    if not args.video_path.is_file():
        print(f"Replay failed: video file not found at {args.video_path}")
        return 1
    return asyncio.run(run(args))


if __name__ == "__main__":
    raise SystemExit(main())
