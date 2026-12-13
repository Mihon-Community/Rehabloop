"""Single-exercise catalog: the backend source of truth for exercise geometry.

Every entry is one projected joint angle from three COCO-17 landmarks on one
side. The catalog owns the measured joint, landmark triplet, camera view, angle
direction, visibility wording, voice cues and version strings. Protocols only
choose an exercise and a side; they never carry a landmark triplet or a clinical
threshold. All bands remain clinician-supplied protocol parameters.

COCO-17 indices come from the official MoveNet model card cited in
vision_service/config/movenet_keypoint_mapping.yaml: shoulder 5/6, elbow 7/8,
wrist 9/10, hip 11/12, knee 13/14, ankle 15/16 (left/right).
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Literal, cast

ExerciseId = str
Side = Literal["left", "right"]
Direction = Literal["opens", "closes"]
CameraView = Literal["side", "front"]


@dataclass(frozen=True)
class Exercise:
    id: ExerciseId
    name: str
    measured_joint: str
    # side -> (a, b, c) landmark names; the angle is measured at b.
    landmarks: dict[Side, tuple[str, str, str]]
    camera_view: CameraView
    direction: Direction
    visibility: str
    form_cues: dict[str, str]
    visibility_cue_id: str
    cue_ids: tuple[str, ...]
    # Fixture and MoveNet mapping versions are separate because the two
    # implementations are versioned separately. Knee keeps the existing strings.
    mapping_version: str
    movenet_mapping_version: str
    analytics_version: str
    enabled: bool = True

    def triplet(self, side: Side) -> tuple[str, str, str]:
        try:
            return self.landmarks[side]
        except KeyError as exc:
            raise KeyError(f"exercise {self.id!r} has no {side} triplet") from exc


# Knee keeps the exact existing version strings and cue ids so old sessions and
# old clients remain compatible. New exercises have their own analytics and
# mapping versions; they never share the knee analytics version.
_KEEPS_CUE_IDS = (
    "start_position",
    "straighten_knee",
    "hold",
    "lower_slowly",
    "visibility_camera",
    "one_person",
    "session_complete",
)

_EXERCISES: dict[ExerciseId, Exercise] = {
    "knee_extension": Exercise(
        id="knee_extension",
        name="Seated knee extension",
        measured_joint="knee",
        landmarks={
            "left": ("selected_hip", "selected_knee", "selected_ankle"),
            "right": ("selected_hip", "selected_knee", "selected_ankle"),
        },
        camera_view="side",
        direction="opens",
        visibility="leg",
        form_cues={
            "EXTENDING": "straighten_knee",
            "TARGET_HOLD": "hold",
            "RETURNING": "lower_slowly",
        },
        visibility_cue_id="visibility_camera",
        cue_ids=_KEEPS_CUE_IDS,
        mapping_version="rehabloop-knee-map-1.0",
        movenet_mapping_version="rehabloop-movenet-knee-map-1.0",
        analytics_version="knee-extension-engine-0.1.0",
    ),
    "elbow_flexion": Exercise(
        id="elbow_flexion",
        name="Elbow flexion",
        measured_joint="elbow",
        landmarks={
            "left": ("left_shoulder", "left_elbow", "left_wrist"),
            "right": ("right_shoulder", "right_elbow", "right_wrist"),
        },
        camera_view="side",
        direction="closes",
        visibility="arm",
        form_cues={
            "EXTENDING": "bend_arm",
            "TARGET_HOLD": "hold",
            "RETURNING": "return_arm",
        },
        visibility_cue_id="visibility_camera_arm",
        cue_ids=(
            "start_position",
            "bend_arm",
            "hold",
            "return_arm",
            "visibility_camera_arm",
            "one_person",
            "session_complete",
        ),
        mapping_version="rehabloop-multi-map-1.0",
        movenet_mapping_version="rehabloop-movenet-multi-map-1.0",
        analytics_version="elbow-flexion-engine-0.1.0",
    ),
    "shoulder_abduction": Exercise(
        id="shoulder_abduction",
        name="Shoulder abduction",
        measured_joint="shoulder",
        landmarks={
            "left": ("left_hip", "left_shoulder", "left_elbow"),
            "right": ("right_hip", "right_shoulder", "right_elbow"),
        },
        camera_view="front",
        direction="closes",
        visibility="arm",
        form_cues={
            "EXTENDING": "raise_arm",
            "TARGET_HOLD": "hold",
            "RETURNING": "return_arm",
        },
        visibility_cue_id="visibility_camera_arm",
        cue_ids=(
            "start_position",
            "raise_arm",
            "hold",
            "return_arm",
            "visibility_camera_arm",
            "one_person",
            "session_complete",
        ),
        mapping_version="rehabloop-multi-map-1.0",
        movenet_mapping_version="rehabloop-movenet-multi-map-1.0",
        analytics_version="shoulder-abduction-engine-0.1.0",
    ),
    "shoulder_flexion": Exercise(
        id="shoulder_flexion",
        name="Shoulder flexion",
        measured_joint="shoulder",
        landmarks={
            "left": ("left_hip", "left_shoulder", "left_elbow"),
            "right": ("right_hip", "right_shoulder", "right_elbow"),
        },
        camera_view="side",
        direction="closes",
        visibility="arm",
        form_cues={
            "EXTENDING": "raise_arm",
            "TARGET_HOLD": "hold",
            "RETURNING": "return_arm",
        },
        visibility_cue_id="visibility_camera_arm",
        cue_ids=(
            "start_position",
            "raise_arm",
            "hold",
            "return_arm",
            "visibility_camera_arm",
            "one_person",
            "session_complete",
        ),
        mapping_version="rehabloop-multi-map-1.0",
        movenet_mapping_version="rehabloop-movenet-multi-map-1.0",
        analytics_version="shoulder-flexion-engine-0.1.0",
    ),
    # Stretch entries are catalogued but not enabled until the must-haves are
    # gated and committed. They are documented, not offered by the API yet.
    "mini_squat": Exercise(
        id="mini_squat",
        name="Mini squat",
        measured_joint="knee",
        landmarks={
            "left": ("left_hip", "left_knee", "left_ankle"),
            "right": ("right_hip", "right_knee", "right_ankle"),
        },
        camera_view="side",
        direction="closes",
        visibility="leg",
        form_cues={
            "EXTENDING": "bend_leg",
            "TARGET_HOLD": "hold",
            "RETURNING": "return_leg",
        },
        visibility_cue_id="visibility_camera_leg",
        cue_ids=(
            "start_position",
            "bend_leg",
            "hold",
            "return_leg",
            "visibility_camera_leg",
            "one_person",
            "session_complete",
        ),
        mapping_version="rehabloop-multi-map-1.0",
        movenet_mapping_version="rehabloop-movenet-multi-map-1.0",
        analytics_version="mini-squat-engine-0.1.0",
        enabled=False,
    ),
    "seated_hip_flexion": Exercise(
        id="seated_hip_flexion",
        name="Seated hip flexion",
        measured_joint="hip",
        landmarks={
            "left": ("left_shoulder", "left_hip", "left_knee"),
            "right": ("right_shoulder", "right_hip", "right_knee"),
        },
        camera_view="side",
        direction="closes",
        visibility="leg",
        form_cues={
            "EXTENDING": "bend_leg",
            "TARGET_HOLD": "hold",
            "RETURNING": "return_leg",
        },
        visibility_cue_id="visibility_camera_leg",
        cue_ids=(
            "start_position",
            "bend_leg",
            "hold",
            "return_leg",
            "visibility_camera_leg",
            "one_person",
            "session_complete",
        ),
        mapping_version="rehabloop-multi-map-1.0",
        movenet_mapping_version="rehabloop-movenet-multi-map-1.0",
        analytics_version="seated-hip-flexion-engine-0.1.0",
        enabled=False,
    ),
}


def get_exercise(exercise_id: str) -> Exercise:
    try:
        return _EXERCISES[exercise_id]
    except KeyError as exc:
        raise KeyError(f"unknown exercise_type {exercise_id!r}") from exc


def require_exercise(exercise_id: str) -> Exercise:
    """Catalog lookup that turns an unknown id into a clear error."""
    if exercise_id not in _EXERCISES:
        raise KeyError(f"unknown exercise_type {exercise_id!r}")
    return _EXERCISES[exercise_id]


def enabled_exercises() -> tuple[Exercise, ...]:
    return tuple(entry for entry in _EXERCISES.values() if entry.enabled)


def effective_side(parameters: dict[str, object]) -> Side | None:
    side = parameters.get("side")
    if isinstance(side, str) and side in ("left", "right"):
        return cast(Side, side)
    return None


def effective_exercise(parameters: dict[str, object]) -> Exercise:
    """Resolve a protocol's exercise_type, defaulting missing to knee."""
    exercise_id = parameters.get("exercise_type", "knee_extension")
    if not isinstance(exercise_id, str):
        raise KeyError("exercise_type must be a string")
    return require_exercise(exercise_id)
