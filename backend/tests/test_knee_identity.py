"""Knee identity regression against the engine at 18f9c87.

The golden files were produced by running the old MovementEngine in a temporary
worktree at 18f9c87 on all nine knee fixtures. They record the old per-frame
result, metrics and rep events. This test runs today's knee path with the same
configuration and asserts that the old-identical fields are unchanged.

Today's EngineFrameResult adds provenance fields (projected_angle_deg,
exercise_type, measured_joint, side); those are not part of the old output and
are deliberately not compared.
"""

from __future__ import annotations

import json
from dataclasses import asdict
from pathlib import Path
from typing import Any

import pytest
from app.services.movement_engine import (
    MovementEngine,
    ProjectedPoint,
    RepConfig,
)

GOLDEN_DIR = Path(__file__).parent / "golden" / "knee_identity"
FIXTURE_ROOT = Path(__file__).resolve().parents[2] / "fixtures" / "synthetic_keypoint_sequences"

FIXTURES = (
    "clean_8_reps.json",
    "noisy.json",
    "dropout.json",
    "low_confidence.json",
    "partial_reps.json",
    "second_person_in_frame.json",
    "variable_speed.json",
    "camera_drift.json",
    "persistent_partial_visibility.json",
)

CONFIG = {
    "rest_min_deg": 70,
    "rest_max_deg": 80,
    "target_min_deg": 110,
    "target_max_deg": 125,
    "dwell_ms": 200,
    "hold_ms": 400,
    "min_rep_duration_ms": 250,
}

# The fields present in the old EngineFrameResult at 18f9c87.
OLD_FRAME_FIELDS = (
    "timestamp_ms",
    "projected_knee_angle_deg",
    "rep_count",
    "state",
    "usable",
    "quality_flags",
    "simulated",
)


def _run_current(
    filename: str,
) -> tuple[list[dict[str, Any]], dict[str, Any], list[dict[str, Any]]]:
    data = json.loads((FIXTURE_ROOT / filename).read_text(encoding="utf-8"))
    settings = data.get("engine_settings", {})
    engine = MovementEngine(
        rep_config=RepConfig(**CONFIG),
        target_reps=8,
        min_confidence=0.6,
        smoothing_alpha=float(settings.get("smoothing_alpha", 0.4)),
        model_version=data["model"],
        mapping_version=data["mapping_version"],
        side_view_confirmed=False,
        exercise_type="knee_extension",
        measured_joint="knee",
        side="left",
        landmark_names=("selected_hip", "selected_knee", "selected_ankle"),
        angle_direction="opens",
        mirror_angles=False,
        camera_view="side",
    )
    frames = []
    for frame in data["frames"]:
        landmarks = {name: ProjectedPoint(**point) for name, point in frame["landmarks"].items()}
        result = engine.process(
            landmarks,
            frame["timestamp_ms"],
            person_count=frame["person_count"],
            model_version=data["model"],
            mapping_version=data["mapping_version"],
            simulated=data["simulated"],
        )
        frames.append(
            {
                field: list(getattr(result, field))
                if field == "quality_flags"
                else getattr(result, field)
                for field in OLD_FRAME_FIELDS
            }
        )
    return frames, engine.metrics(), [asdict(event) for event in engine.rep_events]


@pytest.mark.parametrize("filename", FIXTURES)
def test_knee_output_matches_18f9c87(filename: str) -> None:
    golden = json.loads((GOLDEN_DIR / filename).read_text(encoding="utf-8"))
    frames, metrics, rep_events = _run_current(filename)
    assert frames == golden["frames"]
    # Today's metrics add the generic angle/provenance keys used by the multi-
    # exercise catalog; the old knee metric keys must still be present and
    # identical, with no old key silently renamed or dropped.
    old_metric_keys = tuple(golden["metrics"])
    assert all(key in metrics for key in old_metric_keys)
    assert {key: metrics[key] for key in old_metric_keys} == golden["metrics"]
    assert rep_events == golden["rep_events"]


def test_knee_identity_golden_set_has_all_nine_fixtures() -> None:
    assert len(FIXTURES) == 9
    assert all((GOLDEN_DIR / filename).is_file() for filename in FIXTURES)
