"""Generate deterministic, labelled synthetic lower-body keypoint sequences."""

from __future__ import annotations

import json
import math
import random
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[2]
OUTPUT = ROOT / "fixtures" / "synthetic_keypoint_sequences"
MODEL = "fixture-simulated"
MAPPING = "rehabloop-knee-map-1.0"
MULTI_MAPPING = "rehabloop-multi-map-1.0"
CYCLE = (
    90.0,
    105.0,
    115.0,
    120.0,
    120.0,
    120.0,
    120.0,
    115.0,
    100.0,
    85.0,
    75.0,
    75.0,
    75.0,
    75.0,
)
CLOSING_CYCLE = (
    180.0,
    165.0,
    150.0,
    120.0,
    110.0,
    110.0,
    110.0,
    110.0,
    110.0,
    110.0,
    120.0,
    150.0,
    165.0,
    180.0,
    180.0,
    180.0,
    180.0,
)
# Shoulder raises open the hip-shoulder-elbow angle: the arm hangs at the
# side at rest (~12, elbow below the shoulder) and rises to about horizontal
# at the peak (~96). Plateaus at rest and peak let the smoothing=0.4 engine
# settle; consecutive cycles meet at rest.
OPEN_CYCLE = (
    12.0,
    12.0,
    36.0,
    58.0,
    78.0,
    92.0,
    96.0,
    96.0,
    96.0,
    96.0,
    92.0,
    78.0,
    58.0,
    36.0,
    12.0,
    12.0,
    12.0,
)
# The sign picks which side of the hip->shoulder axis the elbow is placed on,
# so the arm hangs below the shoulder at rest and lifts out to shoulder
# height at the peak for each side's own anatomical side of the torso.
ROTATION_SIGN: dict[str, dict[str, int]] = {
    "shoulder_abduction": {"left": 1, "right": -1},
    "shoulder_flexion": {"left": 1, "right": -1},
}


def landmarks_for_angle(angle_deg: float, jitter: random.Random | None = None) -> dict[str, Any]:
    """Construct three named points with a known projected angle."""
    angle = math.radians(angle_deg)
    knee_x, knee_y = 0.5, 0.5
    ankle_angle = math.pi - angle
    noise = (lambda: jitter.uniform(-0.0008, 0.0008)) if jitter is not None else (lambda: 0.0)
    return {
        "selected_hip": {
            "x": round(0.2 + noise(), 6),
            "y": round(0.5 + noise(), 6),
            "confidence": 0.94,
            "valid": True,
        },
        "selected_knee": {
            "x": round(knee_x + noise(), 6),
            "y": round(knee_y + noise(), 6),
            "confidence": 0.93,
            "valid": True,
        },
        "selected_ankle": {
            "x": round(knee_x + 0.3 * math.cos(ankle_angle) + noise(), 6),
            "y": round(knee_y + 0.3 * math.sin(ankle_angle) + noise(), 6),
            "confidence": 0.92,
            "valid": True,
        },
    }


def _point(
    x: float, y: float, confidence: float, jitter: random.Random | None = None
) -> dict[str, Any]:
    if jitter is None:
        return {
            "x": round(x, 6),
            "y": round(y, 6),
            "confidence": confidence,
            "valid": True,
        }
    return {
        "x": round(x + jitter.uniform(-0.0008, 0.0008), 6),
        "y": round(y + jitter.uniform(-0.0008, 0.0008), 6),
        "confidence": confidence,
        "valid": True,
    }


# Both sides of every COCO-17 point the catalog can measure. The values are
# labelled synthetic geometry, not an anatomical or clinical model.
BASE_POSE: dict[str, tuple[float, float]] = {
    "left_shoulder": (0.35, 0.30),
    "left_elbow": (0.55, 0.48),
    "left_wrist": (0.72, 0.62),
    "left_hip": (0.25, 0.65),
    "left_knee": (0.45, 0.65),
    "left_ankle": (0.70, 0.80),
    "right_shoulder": (0.65, 0.30),
    "right_elbow": (0.45, 0.48),
    "right_wrist": (0.28, 0.62),
    "right_hip": (0.75, 0.65),
    "right_knee": (0.55, 0.65),
    "right_ankle": (0.30, 0.80),
}

# exercise -> side -> (a name, a xy, b name, b xy, c name, c xy). The angle
# is measured at b. Shoulder rows use hip-shoulder-elbow; the elbow row uses
# shoulder-elbow-wrist.
TRIANGLE_BASE: dict[
    str,
    dict[str, tuple[str, tuple[float, float], str, tuple[float, float], str, tuple[float, float]]],
] = {
    "elbow_flexion": {
        "left": (
            "left_shoulder",
            (0.35, 0.30),
            "left_elbow",
            (0.55, 0.48),
            "left_wrist",
            (0.72, 0.62),
        ),
        "right": (
            "right_shoulder",
            (0.65, 0.30),
            "right_elbow",
            (0.45, 0.48),
            "right_wrist",
            (0.28, 0.62),
        ),
    },
    "shoulder_abduction": {
        "left": (
            "left_hip",
            (0.36, 0.62),
            "left_shoulder",
            (0.34, 0.28),
            "left_elbow",
            (0.16, 0.30),
        ),
        "right": (
            "right_hip",
            (0.64, 0.62),
            "right_shoulder",
            (0.66, 0.28),
            "right_elbow",
            (0.84, 0.30),
        ),
    },
    "shoulder_flexion": {
        "left": (
            "left_hip",
            (0.46, 0.64),
            "left_shoulder",
            (0.44, 0.28),
            "left_elbow",
            (0.26, 0.30),
        ),
        "right": (
            "right_hip",
            (0.54, 0.64),
            "right_shoulder",
            (0.56, 0.28),
            "right_elbow",
            (0.74, 0.30),
        ),
    },
}


def _angle_between(a: tuple[float, float], b: tuple[float, float], c: tuple[float, float]) -> float:
    ux, uy = a[0] - b[0], a[1] - b[1]
    vx, vy = c[0] - b[0], c[1] - b[1]
    la, lc = math.hypot(ux, uy), math.hypot(vx, vy)
    if la == 0 or lc == 0:
        return 180.0
    cosine = max(-1.0, min(1.0, (ux * vx + uy * vy) / (la * lc)))
    return math.degrees(math.acos(cosine))


def _rotate_around(
    point: tuple[float, float],
    pivot: tuple[float, float],
    delta_radians: float,
) -> tuple[float, float]:
    dx, dy = point[0] - pivot[0], point[1] - pivot[1]
    cos, sin = math.cos(delta_radians), math.sin(delta_radians)
    return (pivot[0] + dx * cos - dy * sin, pivot[1] + dx * sin + dy * cos)


def _place_triplet(exercise_id: str, side: str, angle_deg: float) -> dict[str, dict[str, Any]]:
    a_name, a_xy, b_name, b_xy, c_name, c_xy = TRIANGLE_BASE[exercise_id][side]
    # Put c on the circle centred at b at the requested interior angle from
    # b->a. This is deterministic for every target and avoids sign flips when
    # the triangle is folded back through 180 degrees. Shoulders choose the
    # branch via ROTATION_SIGN so the elbow sits below the shoulder at rest
    # and out at shoulder height at the peak for that side's anatomy.
    theta_a = math.atan2(a_xy[1] - b_xy[1], a_xy[0] - b_xy[0])
    radius_c = math.hypot(c_xy[0] - b_xy[0], c_xy[1] - b_xy[1])
    sign = ROTATION_SIGN.get(exercise_id, {}).get(side, 1)
    theta_c = theta_a + sign * math.radians(angle_deg)
    c_xy_new = (
        b_xy[0] + radius_c * math.cos(theta_c),
        b_xy[1] + radius_c * math.sin(theta_c),
    )
    return {
        a_name: _point(*a_xy, 0.94),
        b_name: _point(*b_xy, 0.93),
        c_name: _point(c_xy_new[0], c_xy_new[1], 0.92),
    }


def landmarks_for_exercise(
    exercise_id: str,
    angle_deg: float,
    side: str = "left",
    jitter: random.Random | None = None,
) -> dict[str, Any]:
    """Build every named point, with the exercise's triplet at the target angle.

    The target exercise is written last so shared points keep its values. Other
    exercises' triplets may be inconsistent in this fixture, but the engine only
    reads the session's triplet; the extra points keep the response shaped like
    a full COCO-17 output.
    """
    landmarks = {name: _point(x, y, 0.94, jitter) for name, (x, y) in BASE_POSE.items()}
    for name, point in _place_triplet(exercise_id, side, angle_deg).items():
        landmarks[name] = point
    if exercise_id in ROTATION_SIGN:
        # Keep the forearm attached to the moved elbow so the full skeleton
        # stays coherent for overlays and vision replay.
        shoulder = landmarks[f"{side}_shoulder"]
        elbow = landmarks[f"{side}_elbow"]
        dx, dy = elbow["x"] - shoulder["x"], elbow["y"] - shoulder["y"]
        length = math.hypot(dx, dy)
        if length:
            ux, uy = dx / length, dy / length
            landmarks[f"{side}_wrist"] = _point(
                elbow["x"] + ux * 0.17,
                elbow["y"] + uy * 0.17,
                0.92,
                jitter,
            )
    # Keep the legacy knee keys present for clients that still request them.
    landmarks["selected_hip"] = landmarks["left_hip"]
    landmarks["selected_knee"] = landmarks["left_knee"]
    landmarks["selected_ankle"] = landmarks["left_ankle"]
    return landmarks


def build_exercise_frames(
    exercise_id: str,
    angles: list[float],
    *,
    side: str = "left",
    noise_seed: int | None = None,
    person_count: int = 1,
) -> list[dict[str, Any]]:
    jitter = random.Random(noise_seed) if noise_seed is not None else None
    frames: list[dict[str, Any]] = []
    for sequence, angle in enumerate(angles, start=1):
        measured_angle = angle + (jitter.uniform(-0.6, 0.6) if jitter is not None else 0.0)
        frames.append(
            {
                "sequence": sequence,
                "timestamp_ms": (sequence - 1) * 200,
                "expected_projected_angle_deg": round(measured_angle, 1),
                "person_count": person_count,
                "landmarks": landmarks_for_exercise(exercise_id, measured_angle, side, jitter),
            }
        )
    return frames


def build_frames(
    angles: list[float], *, noise_seed: int | None = None, person_count: int = 1
) -> list[dict[str, Any]]:
    jitter = random.Random(noise_seed) if noise_seed is not None else None
    frames: list[dict[str, Any]] = []
    for sequence, angle in enumerate(angles, start=1):
        measured_angle = angle + (jitter.uniform(-0.6, 0.6) if jitter is not None else 0.0)
        frames.append(
            {
                "sequence": sequence,
                "timestamp_ms": (sequence - 1) * 200,
                "expected_projected_angle_deg": round(measured_angle, 1),
                "person_count": person_count,
                "landmarks": landmarks_for_angle(measured_angle, jitter),
            }
        )
    return frames


def apply_camera_drift(
    frames: list[dict[str, Any]], *, drift_per_frame: tuple[float, float] = (0.0015, 0.0008)
) -> list[dict[str, Any]]:
    """Add a constant per-frame translation to every landmark in place.

    The projected angle depends only on the relative hip->knee->ankle vectors,
    so translating all three landmarks together by the same growing offset
    must not change `expected_projected_angle_deg` or rep counting if the
    engine's angle math is truly translation-invariant.
    """
    dx, dy = drift_per_frame
    for frame in frames:
        offset_x = dx * (frame["sequence"] - 1)
        offset_y = dy * (frame["sequence"] - 1)
        for point in frame["landmarks"].values():
            point["x"] = round(point["x"] + offset_x, 6)
            point["y"] = round(point["y"] + offset_y, 6)
    return frames


def build_variable_speed_frames(segments: list[tuple[list[float], int]]) -> list[dict[str, Any]]:
    """Build frames from (angles, step_ms) segments with per-segment sample intervals.

    Unlike `build_frames`, the timestamp delta between samples can vary from
    one segment to the next, so the same CYCLE shape can be replayed at
    different sampling speeds while keeping the measured angles identical.
    """
    frames: list[dict[str, Any]] = []
    timestamp_ms = 0
    for angles, step_ms in segments:
        for angle in angles:
            frames.append(
                {
                    "sequence": len(frames) + 1,
                    "timestamp_ms": timestamp_ms,
                    "expected_projected_angle_deg": round(angle, 1),
                    "person_count": 1,
                    "landmarks": landmarks_for_angle(angle),
                }
            )
            timestamp_ms += step_ms
    return frames


def fixture(
    name: str,
    frames: list[dict[str, Any]],
    expected_reps: int,
    note: str,
    *,
    smoothing_alpha: float = 0.4,
    mapping_version: str = MAPPING,
    exercise_type: str | None = None,
    side: str | None = None,
) -> dict[str, Any]:
    metadata: dict[str, Any] = {}
    if exercise_type is not None:
        metadata["exercise_type"] = exercise_type
    if side is not None:
        metadata["side"] = side
    return {
        "fixture_id": name,
        "simulated": True,
        "warning": "Synthetic keypoints only; not live model output or clinical data.",
        "model": MODEL,
        "mapping_version": mapping_version,
        "engine_settings": {"smoothing_alpha": smoothing_alpha},
        "expected_completed_reps": expected_reps,
        "note": note,
        "frames": frames,
        **metadata,
    }


def exercise_fixtures(exercise_id: str) -> dict[str, dict[str, Any]]:
    """Labelled clean/partial/dropout/low-confidence sequences for one arm exercise.

    The measured joint is the middle point of the catalog triplet. Fixtures are
    generated for both assigned sides so a right-side protocol can be replayed
    in fixture mode without falling back to the left-sided geometry. The
    fixture is labelled with the multi-landmark mapping version and always
    carries ``simulated: true``.
    """
    if exercise_id in ROTATION_SIGN:
        clean_angles = list(OPEN_CYCLE) * 8
        dropout_angles = [
            12.0,
            36.0,
            58.0,
            96.0,
            12.0,
            12.0,
            12.0,
            12.0,
        ] + list(OPEN_CYCLE)
        partial_angles = [12.0, 96.0, 12.0]
        low_angles = [12.0] + list(OPEN_CYCLE)
        clean_note = "Eight complete opening cycles at a steady sample interval."
    else:
        clean_angles = [180.0] + list(CLOSING_CYCLE) * 8
        dropout_angles = [180.0, 150.0, 120.0, 180.0, 180.0, 180.0, 180.0, 180.0] + list(
            CLOSING_CYCLE
        )
        partial_angles = [180.0, 120.0, 100.0, 180.0]
        low_angles = [180.0] + list(CLOSING_CYCLE)
        clean_note = "Eight complete closing cycles at a steady sample interval."
    result: dict[str, dict[str, Any]] = {}
    for side in ("left", "right"):
        suffix = "" if side == "left" else f"_{side}"
        joint = TRIANGLE_BASE[exercise_id][side][2]
        clean = build_exercise_frames(exercise_id, clean_angles, side=side)
        dropout = build_exercise_frames(exercise_id, dropout_angles, side=side)
        dropout[3]["timestamp_ms"] = 1800
        dropout[3]["landmarks"][joint]["confidence"] = 0.2
        for index in range(4, len(dropout)):
            dropout[index]["timestamp_ms"] = 2000 + (index - 4) * 200
        low = build_exercise_frames(exercise_id, low_angles, side=side)
        for frame in low:
            frame["landmarks"][joint]["confidence"] = 0.3
        partial = build_exercise_frames(exercise_id, partial_angles, side=side)
        result[f"{exercise_id}_clean{suffix}.json"] = fixture(
            f"synthetic-{exercise_id}-clean-8-reps",
            clean,
            8,
            clean_note,
            mapping_version=MULTI_MAPPING,
            exercise_type=exercise_id,
            side=side,
        )
        result[f"{exercise_id}_dropout{suffix}.json"] = fixture(
            f"synthetic-{exercise_id}-dropout",
            dropout,
            1,
            "A low-confidence frame and a timestamp gap interrupt the first "
            "partial cycle; only the later full cycle may count.",
            mapping_version=MULTI_MAPPING,
            exercise_type=exercise_id,
            side=side,
        )
        result[f"{exercise_id}_low_confidence{suffix}.json"] = fixture(
            f"synthetic-{exercise_id}-low-confidence",
            low,
            0,
            "The measured joint remains below the configured confidence gate.",
            mapping_version=MULTI_MAPPING,
            exercise_type=exercise_id,
            side=side,
        )
        result[f"{exercise_id}_partial_reps{suffix}.json"] = fixture(
            f"synthetic-{exercise_id}-partial-reps",
            partial,
            0,
            "The target range is reached briefly but not held long enough.",
            smoothing_alpha=0.8,
            mapping_version=MULTI_MAPPING,
            exercise_type=exercise_id,
            side=side,
        )
    return result


def generated_fixtures() -> dict[str, dict[str, Any]]:
    clean_angles = [75.0] + list(CYCLE) * 8
    noisy = build_frames(clean_angles, noise_seed=20261124)

    dropout_angles = [75.0, 90.0, 115.0, 120.0, 75.0, 75.0, 75.0, 75.0] + list(CYCLE)
    dropout = build_frames(dropout_angles)
    dropout[3]["timestamp_ms"] = 1800
    dropout[3]["landmarks"]["selected_knee"]["confidence"] = 0.2
    for index in range(4, len(dropout)):
        dropout[index]["timestamp_ms"] = 2000 + (index - 4) * 200

    low_confidence = build_frames([75.0] + list(CYCLE))
    for frame in low_confidence:
        frame["landmarks"]["selected_knee"]["confidence"] = 0.3

    partial = build_frames([75.0, 120.0, 100.0, 75.0])
    two_people = build_frames([75.0] + list(CYCLE), person_count=2)

    camera_drift = apply_camera_drift(build_frames(clean_angles))

    persistent_partial_visibility = build_frames([75.0] + list(CYCLE) * 2)
    for frame in persistent_partial_visibility:
        frame["landmarks"]["selected_ankle"]["confidence"] = 0.3

    # Rep 1: normal 200ms sampling (counts). Rep 2: the same cycle compressed
    # to a 50ms step, so the in-target dwell (6 samples * 50ms = 300ms) falls
    # below RepConfig.hold_ms=400ms used in tests, so TARGET_HOLD exits
    # without clearing the hold and the rep is discarded (does not count).
    # Rep 3: the same cycle stretched to a 400ms step (2x the normal rate),
    # comfortably clearing hold_ms/dwell_ms/min_rep_duration_ms, so it counts.
    variable_speed = build_variable_speed_frames(
        [
            ([75.0], 200),
            (list(CYCLE), 200),
            (list(CYCLE), 50),
            (list(CYCLE), 400),
        ]
    )

    result = {
        "clean_8_reps.json": fixture(
            "synthetic-clean-8-reps",
            build_frames(clean_angles),
            8,
            "Eight complete cycles at a steady sample interval.",
        ),
        "noisy.json": fixture(
            "synthetic-noisy-8-reps",
            noisy,
            8,
            "Seeded sub-degree coordinate and angle jitter; output is repeatable.",
        ),
        "dropout.json": fixture(
            "synthetic-dropout",
            dropout,
            1,
            "A long occlusion interrupts a partial cycle; only the later full cycle may count.",
        ),
        "low_confidence.json": fixture(
            "synthetic-low-confidence",
            low_confidence,
            0,
            "Required knee landmarks remain below the configured confidence gate.",
        ),
        "partial_reps.json": fixture(
            "synthetic-partial-reps",
            partial,
            0,
            "The target range is reached briefly but not held long enough.",
            smoothing_alpha=0.8,
        ),
        "second_person_in_frame.json": fixture(
            "synthetic-second-person",
            two_people,
            0,
            "The person-count gate rejects every frame containing two people.",
        ),
        "camera_drift.json": fixture(
            "synthetic-camera-drift",
            camera_drift,
            8,
            "A slow constant per-frame translation is added to hip, knee, and "
            "ankle together, simulating camera drift; the projected angle only "
            "depends on relative joint vectors, so all 8 reps should still "
            "count if the engine's angle math is translation-invariant.",
        ),
        "persistent_partial_visibility.json": fixture(
            "synthetic-persistent-partial-visibility",
            persistent_partial_visibility,
            0,
            "The ankle landmark's confidence stays below the configured gate "
            "for the entire sequence (not a transient dropout). The engine "
            "requires every REQUIRED_LANDMARK (hip, knee, and ankle) to clear "
            "min_confidence on every frame, so this is fully gated rather than "
            "degraded gracefully: no reps count and every frame is unusable.",
        ),
        "variable_speed.json": fixture(
            "synthetic-variable-speed",
            variable_speed,
            2,
            "The same cycle shape repeats at three different sample intervals: "
            "normal (200ms), compressed (50ms), and stretched (400ms). The "
            "compressed cycle's in-target dwell is too short to satisfy "
            "RepConfig.hold_ms, so it is discarded; the normal and stretched "
            "cycles both satisfy hold_ms/dwell_ms/min_rep_duration_ms and count.",
        ),
    }
    for exercise_id in (
        "elbow_flexion",
        "shoulder_abduction",
        "shoulder_flexion",
    ):
        result.update(exercise_fixtures(exercise_id))
    return result


def main() -> None:
    OUTPUT.mkdir(parents=True, exist_ok=True)
    for filename, data in generated_fixtures().items():
        (OUTPUT / filename).write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8")
    print(f"Generated {len(generated_fixtures())} labelled fixtures in {OUTPUT}")


if __name__ == "__main__":
    main()
