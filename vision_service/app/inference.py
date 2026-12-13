"""Pose inference engine with fixture and MoveNet modes.

fixture (default): replays a labelled synthetic keypoint sequence from
fixtures/synthetic_keypoint_sequences/ (see fixture_replay.py). EVERY response
is marked simulated=True so fixture output cannot be presented as real inference.
movenet: CPU MoveNet SinglePose Lightning with a locally mounted LiteRT model.
"""

from __future__ import annotations

import base64
import time
from typing import Any, Protocol

from .config import VisionSettings
from .errors import VisionUnavailableError
from .fixture_replay import (
    FIXTURE_MAPPING_VERSION,
    FIXTURE_MODEL_NAME,
    FixtureReplay,
    load_fixture_replay,
    load_fixture_replay_for_exercise,
)
from .keypoint_adapter import (
    MOVENET_MAPPING_PATH,
    KeypointMappingError,
    load_mapping,
    map_raw_keypoints,
)
from .schemas import InferenceResponse, Landmark


class PoseRunner(Protocol):
    def infer(self, image_b64: str) -> list[dict[str, Any]]: ...


class InferenceEngine:
    def __init__(self, settings: VisionSettings) -> None:
        self.settings = settings
        self.mapping = load_mapping(MOVENET_MAPPING_PATH)
        self.runner: PoseRunner | None = None
        if settings.mode == "movenet":
            from .movenet_runner import MoveNetRunner

            self.runner = MoveNetRunner(settings)
        if settings.mode not in ("fixture", "movenet"):
            raise VisionUnavailableError(
                f"vision service unavailable: unsupported VISION_MODE={settings.mode!r}; "
                "use 'fixture' or 'movenet'"
            )
        self.fixture: FixtureReplay | None = None
        if settings.mode == "fixture":
            self.fixture = load_fixture_replay(settings.fixture_sequence_path)
        # Exercise-specific fixture cursors. Knee uses the default sequence; new
        # exercises use their own labelled files so /infer can select one by
        # exercise without the backend knowing about fixture file layout.
        self._fixture_replays: dict[tuple[str, str], FixtureReplay] = {}
        if settings.mode == "movenet" and settings.movenet_target_side not in ("left", "right"):
            raise VisionUnavailableError(
                "vision service unavailable: MOVENET_TARGET_SIDE must be left or right"
            )

    @property
    def simulated(self) -> bool:
        return self.settings.mode == "fixture"

    def model_name(self) -> str:
        if self.simulated:
            return FIXTURE_MODEL_NAME
        return self.settings.movenet_model_name

    def mapping_version(self) -> str:
        if self.simulated:
            return FIXTURE_MAPPING_VERSION
        return self.mapping.version

    def _fixture_replay(self, exercise_type: str, side: str) -> FixtureReplay:
        if exercise_type == "knee_extension":
            # Knee extension keeps the configured/default sequence, so the old
            # single-fixture behaviour (including FIXTURE_SEQUENCE_PATH) is
            # unchanged. Other exercises select their own labelled file.
            assert self.fixture is not None
            return self.fixture
        key = (exercise_type, side)
        replay = self._fixture_replays.get(key)
        if replay is None:
            replay = load_fixture_replay_for_exercise(exercise_type, side)
            self._fixture_replays[key] = replay
        return replay

    def infer(
        self,
        sequence: int,
        timestamp_ms: int,
        image_b64: str,
        exercise_type: str = "knee_extension",
        side: str = "left",
    ) -> InferenceResponse:
        started = time.perf_counter()
        # Decode only to validate that a frame was supplied; never persist bytes.
        try:
            base64.b64decode(image_b64, validate=True)
        except Exception as exc:  # noqa: BLE001
            raise VisionUnavailableError(
                "vision service unavailable: invalid frame payload"
            ) from exc
        mapping_version: str
        if self.simulated:
            assert self.fixture is not None
            replay = self._fixture_replay(exercise_type, side)
            frame = replay.next_frame(sequence, timestamp_ms)
            mapping_version = replay.sequence.mapping_version
            # person_detected is a boolean contract; only exactly one labelled
            # person counts as detected so multi-person fixtures stay rejectable.
            person = frame.person_count == 1
            landmarks = {
                name: Landmark(
                    x=point.x,
                    y=point.y,
                    x_px=point.x * 640,
                    y_px=point.y * 480,
                    confidence=point.confidence,
                    valid=point.valid,
                )
                for name, point in frame.landmarks.items()
            }
            quality = {
                "source": "labelled_synthetic_fixture",
                "person_detected": person,
                "person_count": frame.person_count,
                "fixture_id": replay.sequence.fixture_id,
                "fixture_frame_index": frame.index,
                "mapping_version": replay.sequence.mapping_version,
            }
        else:
            assert self.runner is not None
            mapping_version = self.mapping.version
            try:
                raw = self.runner.infer(image_b64)
                side = self.settings.movenet_target_side
                mapped = map_raw_keypoints(raw, self.mapping, side)
            except KeypointMappingError as exc:
                raise VisionUnavailableError(f"vision service unavailable: {exc}") from exc
            for values in mapped.values():
                values["valid"] = (
                    float(values["confidence"]) >= self.mapping.required_confidence
                    and 0.0 <= float(values["x"]) <= 1.0
                    and 0.0 <= float(values["y"]) <= 1.0
                )
            landmarks = {name: Landmark(**values) for name, values in mapped.items()}
            person = any(values["valid"] for values in mapped.values())
            quality = {
                "source": "movenet-singlepose-lightning",
                "person_detected": person,
                "side": side,
                "mapping_source": self.mapping.source,
            }

        return InferenceResponse(
            frame_id=f"frame-{sequence:06d}",
            timestamp_ms=timestamp_ms,
            sequence=sequence,
            model=self.model_name(),
            mapping_version=mapping_version,
            landmarks=landmarks,
            inference_ms=round((time.perf_counter() - started) * 1000, 3),
            person_detected=person,
            simulated=self.simulated,
            quality=quality,
        )
