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

import numpy as np

from .config import VisionSettings
from .errors import VisionUnavailableError
from .exercise_shadow import KEYPOINT_NAMES, ShadowClassifier
from .fixture_replay import (
    FIXTURE_MAPPING_VERSION,
    FIXTURE_MODEL_NAME,
    FixtureReplay,
    load_fixture_replay,
    load_fixture_replay_for_exercise,
)
from .keypoint_adapter import (
    MOVENET_MAPPING_PATH,
    MOVENET_MULTI_MAPPING_PATH,
    KeypointMappingError,
    Mapping,
    load_mapping,
    map_raw_keypoints,
)
from .schemas import InferenceResponse, Landmark


class PoseRunner(Protocol):
    def infer(self, image_b64: str) -> list[dict[str, Any]]: ...


# The only exercise ids the vision service can honour. Disabled catalog
# entries (mini_squat, seated_hip_flexion) are unknown here and fail closed,
# exactly like a bogus id, instead of silently replaying the knee sequence.
SUPPORTED_EXERCISES = frozenset(
    {"knee_extension", "elbow_flexion", "shoulder_abduction", "shoulder_flexion"}
)
SUPPORTED_SIDES = frozenset({"left", "right"})


class InferenceEngine:
    def __init__(self, settings: VisionSettings) -> None:
        self.settings = settings
        # Shadow classifier: observes raw keypoints beside the production
        # path and influences nothing. Disabled unless a bundle is configured.
        self.shadow = ShadowClassifier(settings.exercise_shadow_model_path)
        self.mapping = load_mapping(MOVENET_MAPPING_PATH)
        self.multi_mapping = load_mapping(MOVENET_MULTI_MAPPING_PATH)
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

    def _select_movenet_mapping(
        self, exercise_type: str | None, side: str | None
    ) -> tuple[Mapping, tuple[str, ...], str]:
        """Choose the mapping, landmark names and version for a /infer hint.

        Old requests without a hint use the knee mapping and the configured
        target side; a hint selects the arm multi-map or the knee map for
        the requested side. Unknown exercises/ sides fail closed.
        """
        exercise = exercise_type or "knee_extension"
        target_side = side or self.settings.movenet_target_side
        if target_side not in ("left", "right"):
            raise VisionUnavailableError(
                "vision service unavailable: unsupported target side="
                f"{target_side!r}; use left or right"
            )
        if exercise == "knee_extension":
            return (
                self.mapping,
                ("selected_hip", "selected_knee", "selected_ankle"),
                self.mapping.version,
            )
        if exercise == "elbow_flexion":
            # Catalog elbow triplet: shoulder/elbow/wrist on the hinted side.
            return (
                self.multi_mapping,
                (
                    f"{target_side}_shoulder",
                    f"{target_side}_elbow",
                    f"{target_side}_wrist",
                ),
                self.multi_mapping.version,
            )
        if exercise in {"shoulder_abduction", "shoulder_flexion"}:
            # Catalog shoulder triplet: hip/shoulder/elbow (measured at the
            # shoulder), NOT shoulder/elbow/wrist.
            return (
                self.multi_mapping,
                (
                    f"{target_side}_hip",
                    f"{target_side}_shoulder",
                    f"{target_side}_elbow",
                ),
                self.multi_mapping.version,
            )
        raise VisionUnavailableError(
            "vision service unavailable: "
            f"unknown exercise_type {exercise!r}; expected knee_extension or an arm exercise"
        )

    @staticmethod
    def _validate_hint(exercise_type: str | None, side: str | None) -> None:
        """Fail closed on an explicit hint this service cannot honour.

        A missing hint (None) is the legacy request and keeps the old
        defaults in both modes; a present-but-unknown value must never fall
        back to the knee sequence, the left fixture, or another joint.
        """
        if exercise_type is not None and exercise_type not in SUPPORTED_EXERCISES:
            raise VisionUnavailableError(
                "vision service unavailable: "
                f"unknown exercise_type {exercise_type!r}; expected knee_extension "
                "or an enabled arm exercise"
            )
        if side is not None and side not in SUPPORTED_SIDES:
            raise VisionUnavailableError(
                f"vision service unavailable: unsupported side={side!r}; use left or right"
            )

    def infer(
        self,
        sequence: int,
        timestamp_ms: int,
        image_b64: str,
        exercise_type: str | None = None,
        side: str | None = None,
    ) -> InferenceResponse:
        self._validate_hint(exercise_type, side)
        started = time.perf_counter()
        # Decode only to validate that a frame was supplied; never persist bytes.
        try:
            base64.b64decode(image_b64, validate=True)
        except Exception as exc:  # noqa: BLE001
            raise VisionUnavailableError(
                "vision service unavailable: invalid frame payload"
            ) from exc
        effective_exercise = exercise_type or "knee_extension"
        if self.simulated:
            effective_side = side or "left"
        else:
            effective_side = side or self.settings.movenet_target_side
        mapping_version: str
        if self.simulated:
            assert self.fixture is not None
            replay = self._fixture_replay(effective_exercise, effective_side)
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
            if self.shadow.enabled:
                # Fixture frames carry named landmarks only; joints absent
                # from the landmark set enter at confidence 0. Shadow records
                # from this path are labelled simulated_input.
                shadow_kp = np.zeros((17, 3), dtype=np.float64)
                for idx, name in enumerate(KEYPOINT_NAMES):
                    point = frame.landmarks.get(name)
                    if point is not None:
                        shadow_kp[idx] = (point.x, point.y, point.confidence)
                self.shadow.observe(
                    shadow_kp,
                    hint_exercise=effective_exercise,
                    hint_side=effective_side,
                    simulated_input=True,
                )
        else:
            assert self.runner is not None
            mapping, names, mapping_version = self._select_movenet_mapping(exercise_type, side)
            try:
                raw = self.runner.infer(image_b64)
                mapped = map_raw_keypoints(raw, mapping, effective_side, names)
            except KeypointMappingError as exc:
                raise VisionUnavailableError(f"vision service unavailable: {exc}") from exc
            for values in mapped.values():
                values["valid"] = (
                    float(values["confidence"]) >= mapping.required_confidence
                    and 0.0 <= float(values["x"]) <= 1.0
                    and 0.0 <= float(values["y"]) <= 1.0
                )
            landmarks = {name: Landmark(**values) for name, values in mapped.items()}
            person = any(values["valid"] for values in mapped.values())
            quality = {
                "source": "movenet-singlepose-lightning",
                "person_detected": person,
                "side": effective_side,
                "exercise_type": effective_exercise,
                "mapping_source": mapping.source,
            }
            if self.shadow.enabled:
                # Raw runner output is all 17 COCO points, frame-normalised —
                # exactly the shadow classifier's training input space.
                shadow_kp = np.array(
                    [[p["x"], p["y"], p["confidence"]] for p in raw], dtype=np.float64
                )
                self.shadow.observe(
                    shadow_kp,
                    hint_exercise=effective_exercise,
                    hint_side=effective_side,
                    simulated_input=False,
                )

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
