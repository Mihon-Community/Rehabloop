"""Pin backend-recorded mapping versions to what the vision service reports.

For every enabled catalog exercise, the fixture JSON the vision service
replays in fixture mode and the YAML it selects in MoveNet mode must carry
exactly the version strings the backend records for that exercise in the
matching mode. A drift on either side would otherwise surface only as a
MAPPING_VERSION_MISMATCH on a live session.
"""

from __future__ import annotations

import json
import re
from pathlib import Path

import pytest
from app.services.exercise_catalog import Exercise, enabled_exercises

REPO_ROOT = Path(__file__).resolve().parents[2]
FIXTURE_DIR = REPO_ROOT / "fixtures" / "synthetic_keypoint_sequences"
VISION_CONFIG_DIR = REPO_ROOT / "vision_service" / "config"

_VERSION_RE = re.compile(r"^version:\s*(\S+)\s*$", re.MULTILINE)


def _yaml_version(path: Path) -> str:
    match = _VERSION_RE.search(path.read_text(encoding="utf-8"))
    assert match is not None, f"no version: line in {path}"
    return match.group(1)


def _fixture_files(exercise_id: str) -> list[Path]:
    if exercise_id == "knee_extension":
        return [FIXTURE_DIR / "clean_8_reps.json"]
    return [
        FIXTURE_DIR / f"{exercise_id}_clean.json",
        FIXTURE_DIR / f"{exercise_id}_clean_right.json",
    ]


@pytest.mark.parametrize("exercise", enabled_exercises(), ids=lambda e: e.id)
def test_fixture_mapping_version_matches_catalog(exercise: Exercise) -> None:
    for path in _fixture_files(exercise.id):
        document = json.loads(path.read_text(encoding="utf-8"))
        assert document["simulated"] is True
        assert document["mapping_version"] == exercise.mapping_version, path.name


@pytest.mark.parametrize("exercise", enabled_exercises(), ids=lambda e: e.id)
def test_movenet_mapping_version_matches_catalog(exercise: Exercise) -> None:
    # The vision service selects the knee YAML for knee_extension and the
    # multi-map YAML for every arm exercise in MoveNet mode.
    yaml_name = (
        "movenet_keypoint_mapping.yaml"
        if exercise.id == "knee_extension"
        else "movenet_keypoint_mapping_multi.yaml"
    )
    assert _yaml_version(VISION_CONFIG_DIR / yaml_name) == exercise.movenet_mapping_version
