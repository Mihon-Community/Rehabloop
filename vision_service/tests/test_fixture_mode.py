import sys
from types import SimpleNamespace

import pytest
from app.config import VisionSettings
from app.errors import VisionUnavailableError
from app.inference import InferenceEngine
from app.keypoint_adapter import (
    MOVENET_MAPPING_PATH,
    KeypointMappingError,
    Mapping,
    load_mapping,
    map_raw_keypoints,
)
from app.schemas import FrameRequest
from fastapi.testclient import TestClient

FRAME = FrameRequest(sequence=1, timestamp_ms=100, image_b64="aGVsbG8=").model_dump()


def fixture_settings(**overrides: object) -> VisionSettings:
    values = {"vision_mode": "fixture"}
    values.update(overrides)
    return VisionSettings(**values)  # type: ignore[arg-type]


def test_health_is_simulated_in_fixture_mode():
    from app.main import app

    response = TestClient(app).get("/health")
    assert response.status_code == 200
    assert response.json()["simulated"] is True
    assert response.json()["mode"] == "fixture"


def test_every_fixture_inference_is_labelled_simulated():
    engine = InferenceEngine(fixture_settings())
    for sequence in range(8):
        result = engine.infer(sequence, sequence * 100, "aGVsbG8=")
        assert result.simulated is True
        assert result.model == "fixture-simulated"
        assert set(result.landmarks) == {"selected_hip", "selected_knee", "selected_ankle"}
        assert all(landmark.valid for landmark in result.landmarks.values())


def test_fixture_mapping_version_is_distinct_from_movenet_mapping():
    """Regression: the backend expects a different mapping_version for fixture
    sessions than for real MoveNet sessions; fixture output must not report the
    MoveNet YAML's version or every backend frame fails MAPPING_VERSION_MISMATCH."""
    engine = InferenceEngine(fixture_settings())
    result = engine.infer(0, 0, "aGVsbG8=")
    assert result.mapping_version == "rehabloop-knee-map-1.0"
    assert result.mapping_version != load_mapping(MOVENET_MAPPING_PATH).version


def test_fixture_sequence_wraps_around_to_first_frame():
    engine = InferenceEngine(fixture_settings())
    assert engine.fixture is not None
    sequence = engine.fixture.sequence
    first = engine.infer(0, 0, "aGVsbG8=")
    # One call per authored timestamp walks every frame exactly once ...
    timestamps = [frame.timestamp_ms for frame in sequence.frames]
    for i, timestamp in enumerate(timestamps[1:], start=1):
        assert engine.infer(i, timestamp, "aGVsbG8=").quality["fixture_frame_index"] == i
    # ... and the next authored step wraps back to frame 0.
    wrapped = engine.infer(len(timestamps), timestamps[-1] + sequence.steps_ms[-1], "aGVsbG8=")
    assert wrapped.quality["fixture_frame_index"] == 0
    assert wrapped.landmarks == first.landmarks


def test_placeholder_mapping_is_refused():
    placeholder = Mapping(
        version="test",
        status="PLACEHOLDER_INDICES_NOT_RESOLVED",
        landmarks={
            name: {"index": None} for name in ("selected_hip", "selected_knee", "selected_ankle")
        },
    )
    with pytest.raises(KeypointMappingError, match="placeholders"):
        map_raw_keypoints([{"x": 0.1, "y": 0.2}], placeholder)


def test_movenet_mapping_uses_published_coco17_side_indices():
    mapping = load_mapping(MOVENET_MAPPING_PATH)
    assert mapping.version == "rehabloop-movenet-knee-map-1.0"
    assert not mapping.is_placeholder
    raw = [
        {"x": i / 17, "y": 0.5, "x_px": float(i), "y_px": 0.0, "confidence": 0.9, "valid": True}
        for i in range(17)
    ]
    left = map_raw_keypoints(raw, mapping, "left")
    right = map_raw_keypoints(raw, mapping, "right")
    assert [left[n]["x_px"] for n in ("selected_hip", "selected_knee", "selected_ankle")] == [
        11,
        13,
        15,
    ]
    assert [right[n]["x_px"] for n in ("selected_hip", "selected_knee", "selected_ankle")] == [
        12,
        14,
        16,
    ]


def test_movenet_inference_engine_uses_model_specific_runner(monkeypatch):
    class FakeMoveNetRunner:
        def __init__(self, _settings):
            pass

        def infer(self, _image_b64):
            return [
                {
                    "x": i / 17,
                    "y": 0.5,
                    "x_px": float(i),
                    "y_px": 20.0,
                    "confidence": 0.9,
                    "valid": True,
                }
                for i in range(17)
            ]

    monkeypatch.setitem(
        sys.modules,
        "app.movenet_runner",
        SimpleNamespace(MoveNetRunner=FakeMoveNetRunner),
    )
    engine = InferenceEngine(fixture_settings(vision_mode="movenet", movenet_target_side="right"))
    result = engine.infer(1, 100, "aGVsbG8=")
    assert result.model == "movenet-singlepose-lightning"
    assert result.simulated is False
    assert result.person_detected is True
    assert result.quality["source"] == "movenet-singlepose-lightning"
    assert [
        result.landmarks[name].x_px for name in ("selected_hip", "selected_knee", "selected_ankle")
    ] == [12, 14, 16]


def test_movenet_mode_without_model_path_fails_clearly():
    # movenet_model_path must be pinned to "" explicitly rather than left to
    # the fixture_settings() default: a real deployment container sets
    # MOVENET_MODEL_PATH as a literal process env var (docker-compose.yml),
    # which pydantic-settings would otherwise pick up ahead of the empty
    # field default, defeating the "without model path" precondition this
    # test depends on.
    with pytest.raises(VisionUnavailableError, match="MOVENET_MODEL_PATH"):
        InferenceEngine(fixture_settings(vision_mode="movenet", movenet_model_path=""))


def test_invalid_mode_fails_clearly():
    with pytest.raises(VisionUnavailableError, match="unsupported VISION_MODE"):
        InferenceEngine(fixture_settings(vision_mode="bogus"))
