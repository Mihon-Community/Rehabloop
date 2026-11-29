"""Fixture-mode loading and replay pacing for the labelled synthetic sequence."""

import json
import math
from pathlib import Path
from typing import Any

import pytest
from app.config import VisionSettings
from app.errors import VisionUnavailableError
from app.fixture_replay import (
    DEFAULT_FIXTURE_SEQUENCE_PATH,
    FIXTURE_MAPPING_VERSION,
    FixtureReplay,
    load_fixture_sequence,
)
from app.inference import InferenceEngine

IMAGE = "aGVsbG8="
SEQUENCES_DIR = DEFAULT_FIXTURE_SEQUENCE_PATH.parent


def settings(**overrides: object) -> VisionSettings:
    values: dict[str, object] = {"vision_mode": "fixture"}
    values.update(overrides)
    return VisionSettings(**values)  # type: ignore[arg-type]


def projected_angle(landmarks: dict[str, Any]) -> float:
    hip, knee, ankle = (landmarks[n] for n in ("selected_hip", "selected_knee", "selected_ankle"))
    ux, uy = hip.x - knee.x, hip.y - knee.y
    vx, vy = ankle.x - knee.x, ankle.y - knee.y
    cosine = (ux * vx + uy * vy) / (math.hypot(ux, uy) * math.hypot(vx, vy))
    return round(math.degrees(math.acos(max(-1.0, min(1.0, cosine)))), 1)


def write_sequence(tmp_path: Path, mutate: Any = None, raw: str | None = None) -> Path:
    document = json.loads((SEQUENCES_DIR / "clean_8_reps.json").read_text(encoding="utf-8"))
    if mutate is not None:
        mutate(document)
    path = tmp_path / "sequence.json"
    path.write_text(raw if raw is not None else json.dumps(document), encoding="utf-8")
    return path


def test_default_path_is_the_labelled_clean_8_reps_sequence():
    engine = InferenceEngine(settings())
    assert engine.fixture is not None
    sequence = engine.fixture.sequence
    assert sequence.path == DEFAULT_FIXTURE_SEQUENCE_PATH
    assert sequence.fixture_id == "synthetic-clean-8-reps"
    assert len(sequence.frames) == 113
    assert set(sequence.steps_ms) == {200}


def test_replayed_landmarks_reproduce_the_fixture_labelled_angles():
    """The landmarks served over /infer are the fixture's, not invented ones."""
    document = json.loads(DEFAULT_FIXTURE_SEQUENCE_PATH.read_text(encoding="utf-8"))
    engine = InferenceEngine(settings())
    for i, frame in enumerate(document["frames"]):
        result = engine.infer(i, frame["timestamp_ms"], IMAGE)
        assert result.simulated is True
        assert result.model == "fixture-simulated"
        assert result.mapping_version == FIXTURE_MAPPING_VERSION
        assert result.person_detected is True
        assert result.quality["fixture_frame_index"] == i
        assert projected_angle(result.landmarks) == pytest.approx(
            frame["expected_projected_angle_deg"], abs=0.1
        )


def test_fixture_sequence_path_env_var_selects_another_sequence(monkeypatch):
    monkeypatch.setenv("FIXTURE_SEQUENCE_PATH", str(SEQUENCES_DIR / "partial_reps.json"))
    engine = InferenceEngine(VisionSettings(vision_mode="fixture"))
    assert engine.fixture is not None
    assert engine.fixture.sequence.path.name == "partial_reps.json"


def test_multi_person_fixture_is_not_reported_as_one_detected_person():
    engine = InferenceEngine(
        settings(fixture_sequence_path=str(SEQUENCES_DIR / "second_person_in_frame.json"))
    )
    result = engine.infer(0, 0, IMAGE)
    assert result.person_detected is False
    assert result.quality["person_count"] == 2
    assert result.simulated is True


def frame_indices(replay: FixtureReplay, timestamps: list[int]) -> list[int]:
    return [replay.next_frame(seq, ts).index for seq, ts in enumerate(timestamps)]


def clean_replay() -> FixtureReplay:
    return FixtureReplay(load_fixture_sequence(DEFAULT_FIXTURE_SEQUENCE_PATH))


def test_replay_at_8_fps_follows_authored_200ms_steps_without_skipping():
    indices = frame_indices(clean_replay(), [i * 125 for i in range(40)])
    assert indices[0] == 0
    steps = {b - a for a, b in zip(indices, indices[1:], strict=False)}
    assert steps <= {0, 1}, "replay must never skip a fixture frame"
    # 39 * 125 ms = 4875 ms of client time at the authored 200 ms step.
    assert indices[-1] == 24


def test_slow_or_dropped_frames_still_advance_one_frame_at_a_time():
    # 250 ms (a frame dropped by the backend rate gate) and a long pause.
    indices = frame_indices(clean_replay(), [0, 250, 500, 750, 5000, 5250, 5500])
    assert indices == [0, 1, 2, 3, 4, 5, 6]


def test_new_stream_restarts_the_sequence_from_the_first_frame():
    replay = clean_replay()
    assert frame_indices(replay, [i * 200 for i in range(10)])[-1] == 9
    # Within one backend stream sequence and timestamp strictly increase, so a
    # restart means a new session began.
    assert replay.next_frame(0, 40).index == 0
    assert replay.next_frame(1, 240).index == 1
    assert replay.next_frame(1, 440).index == 0  # repeated sequence number


def test_movenet_mode_does_not_load_the_fixture(monkeypatch):
    import sys
    from types import SimpleNamespace

    class FakeRunner:
        def __init__(self, _settings: object) -> None:
            pass

    monkeypatch.setitem(
        sys.modules, "app.movenet_runner", SimpleNamespace(MoveNetRunner=FakeRunner)
    )
    engine = InferenceEngine(
        settings(vision_mode="movenet", fixture_sequence_path="/does/not/exist.json")
    )
    assert engine.fixture is None


@pytest.mark.parametrize(
    ("mutate", "raw", "match"),
    [
        (None, "{not json", "is not valid JSON"),
        (None, "[]", "is not a JSON object"),
        (lambda d: d.update(simulated=False), None, "simulated: true"),
        (lambda d: d.pop("simulated"), None, "simulated: true"),
        (lambda d: d.update(model="movenet-singlepose-lightning"), None, "fixture-simulated"),
        (lambda d: d.update(mapping_version="rehabloop-movenet-knee-map-1.0"), None, "mapping"),
        (lambda d: d.update(frames=d["frames"][:1]), None, "at least two frames"),
        (lambda d: d["frames"][3]["landmarks"].pop("selected_knee"), None, "selected_knee"),
        (lambda d: d["frames"][3].update(timestamp_ms=0), None, "non-increasing"),
        (lambda d: d["frames"][2]["landmarks"]["selected_hip"].update(x="0.2"), None, "numeric"),
        (
            lambda d: d["frames"][2]["landmarks"]["selected_hip"].update(confidence=1.5),
            None,
            "confidence outside",
        ),
    ],
)
def test_malformed_or_unlabelled_sequences_fail_closed(tmp_path, mutate, raw, match):
    path = write_sequence(tmp_path, mutate, raw)
    with pytest.raises(VisionUnavailableError, match=match):
        InferenceEngine(settings(fixture_sequence_path=str(path)))


def test_missing_sequence_fails_clearly_instead_of_falling_back(tmp_path):
    missing = tmp_path / "absent.json"
    with pytest.raises(VisionUnavailableError, match="was not found") as excinfo:
        InferenceEngine(settings(fixture_sequence_path=str(missing)))
    assert "FIXTURE_SEQUENCE_PATH" in str(excinfo.value)
