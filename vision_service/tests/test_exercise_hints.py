"""Exercise/side hint selection for fixture and MoveNet modes.

The hint fields on FrameRequest are optional: a missing hint must keep the
legacy knee behaviour exactly, while a present-but-unknown hint must fail
closed in both modes instead of falling back to another exercise or side.
"""

import sys
from types import SimpleNamespace

import pytest
from app.config import VisionSettings
from app.errors import VisionUnavailableError
from app.inference import InferenceEngine
from app.keypoint_adapter import (
    MOVENET_MAPPING_PATH,
    MOVENET_MULTI_MAPPING_PATH,
    KeypointMappingError,
    load_mapping,
)

FRAME_B64 = "aGVsbG8="

ARM_TRIPLETS = {
    "elbow_flexion": {
        "left": ("left_shoulder", "left_elbow", "left_wrist"),
        "right": ("right_shoulder", "right_elbow", "right_wrist"),
    },
    "shoulder_abduction": {
        "left": ("left_hip", "left_shoulder", "left_elbow"),
        "right": ("right_hip", "right_shoulder", "right_elbow"),
    },
    "shoulder_flexion": {
        "left": ("left_hip", "left_shoulder", "left_elbow"),
        "right": ("right_hip", "right_shoulder", "right_elbow"),
    },
}


def _settings(**overrides: object) -> VisionSettings:
    values: dict[str, object] = {"vision_mode": "fixture"}
    values.update(overrides)
    return VisionSettings(**values)  # type: ignore[arg-type]


def _movenet_engine(
    monkeypatch: pytest.MonkeyPatch,
    *,
    confidence: float = 0.9,
    target_side: str = "left",
) -> InferenceEngine:
    class FakeMoveNetRunner:
        def __init__(self, _settings: VisionSettings) -> None:
            pass

        def infer(self, _image_b64: str) -> list[dict[str, object]]:
            return [
                {
                    "x": i / 17,
                    "y": 0.5,
                    "x_px": float(i),
                    "y_px": 20.0,
                    "confidence": confidence,
                    "valid": True,
                }
                for i in range(17)
            ]

    monkeypatch.setitem(
        sys.modules,
        "app.movenet_runner",
        SimpleNamespace(MoveNetRunner=FakeMoveNetRunner),
    )
    return InferenceEngine(
        _settings(
            vision_mode="movenet",
            movenet_model_path="/models/fake.tflite",
            movenet_target_side=target_side,
        )
    )


def test_fixture_no_hint_keeps_legacy_knee_behaviour() -> None:
    engine = InferenceEngine(_settings())
    result = engine.infer(0, 0, FRAME_B64)
    assert result.simulated is True
    assert result.mapping_version == "rehabloop-knee-map-1.0"
    assert set(result.landmarks) == {"selected_hip", "selected_knee", "selected_ankle"}


@pytest.mark.parametrize(
    ("exercise", "side", "expected_stem"),
    [
        ("elbow_flexion", "left", "elbow_flexion_clean"),
        ("elbow_flexion", "right", "elbow_flexion_clean_right"),
        ("shoulder_abduction", "left", "shoulder_abduction_clean"),
        ("shoulder_abduction", "right", "shoulder_abduction_clean_right"),
        ("shoulder_flexion", "left", "shoulder_flexion_clean"),
        ("shoulder_flexion", "right", "shoulder_flexion_clean_right"),
    ],
)
def test_fixture_arm_hint_selects_matching_sequence(
    exercise: str, side: str, expected_stem: str
) -> None:
    # Fresh engine per case: fixture replay is a stateful cursor.
    engine = InferenceEngine(_settings())
    result = engine.infer(0, 0, FRAME_B64, exercise_type=exercise, side=side)
    assert result.simulated is True
    assert result.mapping_version == "rehabloop-multi-map-1.0"
    for name in ARM_TRIPLETS[exercise][side]:
        assert name in result.landmarks
    # quality["fixture_id"] is the document label (identical for the left and
    # right variants of an exercise), so the selected file is pinned via the
    # replay's path stem instead.
    assert exercise in str(result.quality["fixture_id"])
    replay = engine._fixture_replay(exercise, side)  # noqa: SLF001 - pins file selection
    assert replay.sequence.path.stem == expected_stem


def test_fixture_knee_hint_side_right_still_uses_default_knee_sequence() -> None:
    # Knee keeps the configured/default sequence even with an explicit side
    # hint; only the MoveNet knee mapping honours the hinted side. This pins
    # that fixture asymmetry deliberately.
    engine = InferenceEngine(_settings())
    result = engine.infer(0, 0, FRAME_B64, exercise_type="knee_extension", side="right")
    assert result.mapping_version == "rehabloop-knee-map-1.0"
    assert set(result.landmarks) == {"selected_hip", "selected_knee", "selected_ankle"}
    assert engine.fixture is not None
    assert engine.fixture.sequence.path.stem == "clean_8_reps"


@pytest.mark.parametrize("exercise", ["bogus_exercise", "mini_squat", "seated_hip_flexion"])
def test_fixture_unknown_exercise_fails_closed(exercise: str) -> None:
    engine = InferenceEngine(_settings())
    with pytest.raises(VisionUnavailableError, match="unknown exercise_type"):
        engine.infer(0, 0, FRAME_B64, exercise_type=exercise, side="left")


@pytest.mark.parametrize("exercise", ["elbow_flexion", "knee_extension"])
def test_fixture_unknown_side_fails_closed(exercise: str) -> None:
    engine = InferenceEngine(_settings())
    with pytest.raises(VisionUnavailableError, match="unsupported side"):
        engine.infer(0, 0, FRAME_B64, exercise_type=exercise, side="center")


def test_movenet_no_hint_uses_target_side_and_knee_mapping(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    engine = _movenet_engine(monkeypatch, target_side="right")
    result = engine.infer(1, 100, FRAME_B64)
    assert result.simulated is False
    assert result.mapping_version == "rehabloop-movenet-knee-map-1.0"
    assert set(result.landmarks) == {"selected_hip", "selected_knee", "selected_ankle"}
    assert [
        result.landmarks[name].x_px for name in ("selected_hip", "selected_knee", "selected_ankle")
    ] == [12, 14, 16]


def test_movenet_knee_hint_side_left_overrides_target_side(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    engine = _movenet_engine(monkeypatch, target_side="right")
    result = engine.infer(1, 100, FRAME_B64, exercise_type="knee_extension", side="left")
    assert result.mapping_version == "rehabloop-movenet-knee-map-1.0"
    assert [
        result.landmarks[name].x_px for name in ("selected_hip", "selected_knee", "selected_ankle")
    ] == [11, 13, 15]


@pytest.mark.parametrize(
    ("exercise", "side", "expected_indices"),
    [
        ("elbow_flexion", "left", [5, 7, 9]),
        ("elbow_flexion", "right", [6, 8, 10]),
        ("shoulder_abduction", "left", [11, 5, 7]),
        ("shoulder_abduction", "right", [12, 6, 8]),
        ("shoulder_flexion", "left", [11, 5, 7]),
        ("shoulder_flexion", "right", [12, 6, 8]),
    ],
)
def test_movenet_arm_hint_selects_catalog_triplet(
    monkeypatch: pytest.MonkeyPatch, exercise: str, side: str, expected_indices: list[int]
) -> None:
    engine = _movenet_engine(monkeypatch)
    result = engine.infer(1, 100, FRAME_B64, exercise_type=exercise, side=side)
    assert result.simulated is False
    assert result.mapping_version == "rehabloop-movenet-multi-map-1.0"
    names = ARM_TRIPLETS[exercise][side]
    assert set(result.landmarks) == set(names)
    assert [result.landmarks[name].x_px for name in names] == expected_indices


@pytest.mark.parametrize("exercise", ["bogus_exercise", "mini_squat", "seated_hip_flexion"])
def test_movenet_unknown_exercise_fails_closed(
    monkeypatch: pytest.MonkeyPatch, exercise: str
) -> None:
    engine = _movenet_engine(monkeypatch)
    with pytest.raises(VisionUnavailableError, match="unknown exercise_type"):
        engine.infer(1, 100, FRAME_B64, exercise_type=exercise, side="left")


@pytest.mark.parametrize("exercise", ["elbow_flexion", "knee_extension"])
def test_movenet_unknown_side_fails_closed(monkeypatch: pytest.MonkeyPatch, exercise: str) -> None:
    engine = _movenet_engine(monkeypatch)
    with pytest.raises(VisionUnavailableError, match="unsupported side"):
        engine.infer(1, 100, FRAME_B64, exercise_type=exercise, side="center")


def test_movenet_low_confidence_landmarks_present_but_invalid(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    engine = _movenet_engine(monkeypatch, confidence=0.3)
    result = engine.infer(1, 100, FRAME_B64, exercise_type="elbow_flexion", side="left")
    assert set(result.landmarks) == {"left_shoulder", "left_elbow", "left_wrist"}
    assert all(landmark.confidence == 0.3 for landmark in result.landmarks.values())
    assert all(not landmark.valid for landmark in result.landmarks.values())
    assert result.person_detected is False


def test_multi_mapping_resolve_uses_side_tables() -> None:
    mapping = load_mapping(MOVENET_MULTI_MAPPING_PATH)
    assert mapping.version == "rehabloop-movenet-multi-map-1.0"
    assert not mapping.is_placeholder
    assert mapping.resolve("left_shoulder", "left") == 5
    assert mapping.resolve("right_wrist", "right") == 10
    assert mapping.resolve("selected_hip", "right") == 12
    assert mapping.resolve("selected_knee", "left") == 13


def test_multi_mapping_resolve_rejects_unknown_and_mismatched_names() -> None:
    mapping = load_mapping(MOVENET_MULTI_MAPPING_PATH)
    with pytest.raises(KeypointMappingError, match="not mapped"):
        mapping.resolve("left_nose", "left")
    with pytest.raises(KeypointMappingError, match="does not belong"):
        mapping.resolve("left_shoulder", "right")
    with pytest.raises(KeypointMappingError, match="unsupported target side"):
        mapping.resolve("selected_hip", "center")


def test_knee_mapping_is_not_placeholder_and_resolves_both_sides() -> None:
    mapping = load_mapping(MOVENET_MAPPING_PATH)
    assert mapping.version == "rehabloop-movenet-knee-map-1.0"
    assert not mapping.is_placeholder
    assert mapping.resolve("selected_ankle", "right") == 16
