"""Write a short, fully synthetic .mp4 from the existing validated seated-figure frame.

Every knee frame reuses the same generated drawing already relied on by
synthetic_movenet_smoke.py / synthetic_movenet_overlay.py for real MoveNet
wiring checks. No camera, video file, or patient data is read or produced;
this exists only to give the video-file replay scripts something to read.

The optional arm mode (--exercise) instead draws an animated synthetic
figure in the same filled-shape style, with one arm moving through smooth
repetitions (elbow flexion in side view, shoulder abduction in front view)
while the other arm and the legs stay static. Joint paths follow the
fixture angle cycles (elbow closing from straight, shoulder opening from
hanging) drawn in image coordinates. This is an engineering detection
check only, not a clinical range.
"""

from __future__ import annotations

import argparse
import base64
import math
import sys
from io import BytesIO
from pathlib import Path

import cv2
import numpy as np
from PIL import Image, ImageDraw
from synthetic_movenet_smoke import synthetic_frame

Point = tuple[float, float]
SKIN = (198, 143, 108)
SHIRT = (54, 112, 168)
SHIRT_FAR = (44, 92, 140)
PANTS = (47, 64, 91)
PANTS_FAR = (52, 70, 98)
HAIR = (60, 49, 43)
SHOE = (60, 58, 57)
CHAIR = (80, 94, 110)
FLOOR = (211, 205, 194)
BACKGROUND = (238, 242, 246)


def decoded_frame_array() -> np.ndarray:
    encoded = synthetic_frame()
    image = Image.open(BytesIO(base64.b64decode(encoded))).convert("RGB")
    return cv2.cvtColor(np.array(image), cv2.COLOR_RGB2BGR)


def _segment(
    draw: ImageDraw.ImageDraw, a: Point, b: Point, fill: tuple[int, int, int], width: int
) -> None:
    draw.line((a, b), fill=fill, width=width, joint="curve")
    radius = width / 2
    for point in (a, b):
        draw.ellipse(
            (point[0] - radius, point[1] - radius, point[0] + radius, point[1] + radius),
            fill=fill,
        )


def _background(draw: ImageDraw.ImageDraw) -> None:
    draw.rectangle((0, 0, 639, 479), fill=BACKGROUND)
    draw.rectangle((0, 410, 639, 479), fill=FLOOR)


def _head(draw: ImageDraw.ImageDraw, cx: float, facing_right: bool) -> None:
    draw.ellipse((cx - 36, 52, cx + 36, 138), fill=SKIN)
    draw.pieslice((cx - 40, 42, cx + 41, 128), 180, 360, fill=HAIR)
    if facing_right:
        draw.polygon([(cx + 33, 82), (cx + 55, 96), (cx + 33, 104)], fill=SKIN)
        draw.ellipse((cx + 11, 87, cx + 18, 94), fill=HAIR)
    else:
        # Simple face features so a front-facing figure reads as facing the
        # camera rather than away from it.
        draw.ellipse((cx - 16, 89, cx - 9, 96), fill=HAIR)
        draw.ellipse((cx + 9, 89, cx + 16, 96), fill=HAIR)
        draw.line((cx - 7, 113, cx + 7, 113), fill=HAIR, width=3)


def _elbow_frame(t: float) -> Image.Image:
    """Side-view seated figure; the near forearm bends forward/up with t in 0..1."""
    image = Image.new("RGB", (640, 480), BACKGROUND)
    draw = ImageDraw.Draw(image)
    _background(draw)
    # Chair the figure sits on.
    draw.rounded_rectangle((198, 185, 258, 350), radius=10, fill=CHAIR)
    draw.rounded_rectangle((230, 322, 478, 350), radius=9, fill=CHAIR)
    # Far leg, static, slightly behind the near leg.
    _segment(draw, (302, 272), (428, 282), PANTS_FAR, 32)
    _segment(draw, (428, 282), (432, 418), PANTS_FAR, 29)
    draw.line((432, 418, 466, 424), fill=SHOE, width=16)
    # Torso and head. The far arm is occluded by the torso in this side
    # view, so only the animated near arm is drawn.
    draw.polygon([(288, 148), (348, 144), (352, 290), (298, 294)], fill=SHIRT)
    _head(draw, 332, facing_right=True)
    # Near leg, static, thigh forward and shin down.
    _segment(draw, (326, 282), (462, 280), PANTS, 36)
    _segment(draw, (462, 280), (464, 426), PANTS, 32)
    draw.line((464, 426, 500, 432), fill=SHOE, width=17)
    # Near arm: upper arm hangs from the shoulder, kept just forward of the
    # torso silhouette so the elbow joint stays visible; the forearm rotates
    # from straight-down (rest) toward forward. At t=1 the bend is 70 degrees
    # from straight, i.e. a 110-degree interior elbow angle.
    shoulder: Point = (354.0, 162.0)
    elbow: Point = (370.0, 244.0)
    bend = math.radians(70.0 * t)
    wrist: Point = (elbow[0] + 78 * math.sin(bend), elbow[1] + 78 * math.cos(bend))
    _segment(draw, shoulder, elbow, SHIRT_FAR, 32)
    _segment(draw, elbow, wrist, SKIN, 26)
    draw.ellipse((wrist[0] - 17, wrist[1] - 15, wrist[0] + 19, wrist[1] + 17), fill=SKIN)
    return image


def _abduction_frame(t: float) -> Image.Image:
    """Front-view standing figure; the person's left arm raises out to horizontal."""
    image = Image.new("RGB", (640, 480), BACKGROUND)
    draw = ImageDraw.Draw(image)
    _background(draw)
    # Legs, static.
    _segment(draw, (298, 298), (292, 374), PANTS, 36)
    _segment(draw, (292, 374), (290, 448), PANTS, 32)
    draw.line((290, 448, 322, 453), fill=SHOE, width=16)
    _segment(draw, (342, 298), (348, 374), PANTS, 36)
    _segment(draw, (348, 374), (350, 448), PANTS, 32)
    draw.line((350, 448, 382, 453), fill=SHOE, width=16)
    # Torso and head.
    draw.polygon([(268, 150), (372, 150), (358, 302), (282, 302)], fill=SHIRT)
    draw.rectangle((282, 288, 358, 322), fill=PANTS)
    _head(draw, 320, facing_right=False)
    # Person's right arm (image left) hangs static.
    _segment(draw, (268, 158), (248, 238), SHIRT, 27)
    _segment(draw, (248, 238), (242, 315), SKIN, 21)
    # Person's left arm (image right) rotates out from hanging to horizontal.
    shoulder: Point = (372.0, 158.0)
    phi = math.radians(8.0 + 82.0 * t)
    direction: Point = (math.sin(phi), math.cos(phi))
    elbow: Point = (shoulder[0] + 82 * direction[0], shoulder[1] + 82 * direction[1])
    wrist: Point = (elbow[0] + 76 * direction[0], elbow[1] + 76 * direction[1])
    _segment(draw, shoulder, elbow, SHIRT_FAR, 30)
    _segment(draw, elbow, wrist, SKIN, 24)
    draw.ellipse((wrist[0] - 17, wrist[1] - 15, wrist[0] + 19, wrist[1] + 17), fill=SKIN)
    return image


def arm_frame_image(exercise: str, t: float) -> Image.Image:
    """One synthetic arm frame; t=0 is rest and t=1 is the raised/flexed peak."""
    if exercise == "elbow_flexion":
        return _elbow_frame(t)
    if exercise == "shoulder_abduction":
        return _abduction_frame(t)
    raise ValueError(f"unsupported synthetic arm exercise {exercise!r}")


def _smoothstep(x: float) -> float:
    clamped = max(0.0, min(1.0, x))
    return clamped * clamped * (3.0 - 2.0 * clamped)


def _rep_phase(frame_index: int, total_frames: int, reps: int) -> float:
    """0 at rest, 1 at peak: rest dwell, smooth raise, peak hold, smooth lower."""
    frames_per_rep = total_frames / max(1, reps)
    u = (frame_index % frames_per_rep) / frames_per_rep if frames_per_rep else 0.0
    if u < 0.15:
        return 0.0
    if u < 0.45:
        return _smoothstep((u - 0.15) / 0.3)
    if u < 0.8:
        return 1.0
    if u < 1.0:
        return 1.0 - _smoothstep((u - 0.8) / 0.2)
    return 0.0


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    parser.add_argument(
        "--frames", type=int, default=None, help="defaults: 24 knee, 32 per rep for arm mode"
    )
    parser.add_argument("--fps", type=float, default=8.0)
    parser.add_argument(
        "--exercise",
        choices=["elbow_flexion", "shoulder_abduction"],
        default=None,
        help="arm mode: animate this exercise instead of repeating the static knee frame",
    )
    parser.add_argument("--reps", type=int, default=2, help="repetitions for arm mode")
    args = parser.parse_args()

    if args.reps < 1:
        print("--reps must be at least 1")
        return 1
    if args.exercise is None:
        total_frames = 24 if args.frames is None else args.frames
    else:
        total_frames = args.frames if args.frames is not None else 32 * args.reps
    if total_frames < 1:
        print("--frames must be at least 1")
        return 1

    height, width = 480, 640
    args.output.parent.mkdir(parents=True, exist_ok=True)
    writer = cv2.VideoWriter(
        str(args.output), cv2.VideoWriter_fourcc(*"mp4v"), args.fps, (width, height)
    )
    if not writer.isOpened():
        print(f"Failed to open video writer for {args.output}")
        return 1
    if args.exercise is None:
        frame = decoded_frame_array()
        for _ in range(total_frames):
            writer.write(frame)
    else:
        for index in range(total_frames):
            phase = _rep_phase(index, total_frames, args.reps)
            image = arm_frame_image(args.exercise, phase)
            writer.write(cv2.cvtColor(np.array(image), cv2.COLOR_RGB2BGR))
    writer.release()
    print(f"wrote {total_frames} frames to {args.output}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
