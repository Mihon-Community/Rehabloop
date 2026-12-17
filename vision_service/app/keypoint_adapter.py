"""Versioned adapter from raw model output to RehabLoop named landmarks."""

from __future__ import annotations

from pathlib import Path
from typing import Any

import yaml  # type: ignore[import-untyped]
from pydantic import BaseModel

MOVENET_MAPPING_PATH = (
    Path(__file__).resolve().parent.parent / "config" / "movenet_keypoint_mapping.yaml"
)
MOVENET_MULTI_MAPPING_PATH = (
    Path(__file__).resolve().parent.parent / "config" / "movenet_keypoint_mapping_multi.yaml"
)
REQUIRED_LANDMARKS = ("selected_hip", "selected_knee", "selected_ankle")


class KeypointMappingError(RuntimeError):
    """Raised when the mapping is missing or still a placeholder."""


class Mapping(BaseModel):
    version: str
    status: str
    landmarks: dict[str, Any]
    required_confidence: float = 0.6
    sides: dict[str, dict[str, int]] | None = None
    source: str = ""

    @property
    def is_placeholder(self) -> bool:
        if "PLACEHOLDER" in self.status.upper():
            return True
        if self.sides is not None:
            # A side-table mapping only needs the knee trio to be resolvable;
            # arm joints are optional for knee-only mappings, but a missing
            # side or a missing knee joint is fail-closed. A missing arm
            # joint still fails closed later: resolve() raises for it.
            if any(side not in self.sides for side in ("left", "right")):
                return True
            return any(
                joint not in self.sides[side]
                for side in ("left", "right")
                for joint in ("hip", "knee", "ankle")
            )
        return any(self.landmarks.get(name, {}).get("index") is None for name in REQUIRED_LANDMARKS)

    def resolve(self, name: str, side: str) -> int:
        """Resolve one landmark name for a side from the mapping tables.

        Accepts the catalog's ``selected_hip``/``selected_knee``/``selected_ankle``
        names and the named COCO-17 arm names (``left_shoulder``, ...). The
        side table is authoritative when present; anything unresolved raises
        rather than falling back to a different joint.
        """
        if self.sides is not None:
            if side not in self.sides:
                raise KeypointMappingError(f"unsupported target side={side!r}; use left or right")
            side_map = self.sides[side]
            if name.startswith("selected_"):
                key = name[len("selected_") :]
            elif name.startswith(("left_", "right_")):
                named_side = name.split("_", 1)[0]
                if named_side != side:
                    # Never silently return the other side's joint for a
                    # name that pins a side.
                    raise KeypointMappingError(
                        f"raw keypoint {name!r} does not belong to side {side!r}"
                    )
                key = name.split("_", 1)[1]
            else:
                key = name
            if key not in side_map:
                raise KeypointMappingError(f"raw keypoint {name!r} is not mapped for side {side!r}")
            return int(side_map[key])
        landmark = self.landmarks.get(name)
        if landmark is None or landmark.get("index") is None:
            raise KeypointMappingError(f"raw keypoint {name!r} is not mapped")
        return int(landmark["index"])


def load_mapping(path: Path = MOVENET_MAPPING_PATH) -> Mapping:
    with path.open(encoding="utf-8") as handle:
        data = yaml.safe_load(handle)
    return Mapping.model_validate(data)


def map_raw_keypoints(
    raw: list[dict[str, Any]],
    mapping: Mapping,
    side: str = "left",
    names: tuple[str, ...] = REQUIRED_LANDMARKS,
) -> dict[str, Any]:
    """Map raw model keypoints. Refuse when indices are unresolved."""
    if mapping.is_placeholder:
        raise KeypointMappingError(
            "keypoint mapping indices are placeholders; resolve them from the official "
            "model specification before real inference"
        )
    indices = {name: mapping.resolve(name, side) for name in names}
    result: dict[str, Any] = {}
    for name in names:
        index = indices[name]
        if index < 0 or index >= len(raw):
            raise KeypointMappingError(f"raw keypoint index {index} for {name} is out of range")
        result[name] = raw[index]
    return result
