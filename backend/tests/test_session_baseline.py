"""Phase 4 personal baselines: distribution maths, wording, and API wiring.

All patients, sessions and values here are synthetic. The baseline reports
stored measurements across a patient's own earlier comparable sessions;
these tests pin that it never computes a ranked change and its wording
carries no recovery/progression meaning.
"""

from __future__ import annotations

import re

from app.main import create_app
from app.services.in_memory_repository import InMemoryRepository
from app.services.nvidia_summary import DISALLOWED_CLAIMS
from app.services.schemas_metrics import SessionMetrics
from app.services.session_baseline import (
    baseline_lines,
    build_baseline,
    summarise_metric,
)
from fastapi.testclient import TestClient

from tests.test_session_api import (
    PATIENT,
    _client,
    _complete_session,
    _create_protocol,
    _settings,
)


def _metrics(**overrides: object) -> SessionMetrics:
    values: dict[str, object] = {
        "completed_reps": 6,
        "target_reps": 8,
        "projected_angle_min_deg": 70.0,
        "projected_angle_max_deg": 118.0,
        "target_range_hit_count": 6,
        "usable_frame_pct": 92.0,
        "median_rep_duration_seconds": 2.5,
    }
    values.update(overrides)
    return SessionMetrics.model_validate(values)


_IDENTITY = {
    "protocol_id": "protocol-1",
    "protocol_version": 1,
    "model_version": "fixture-simulated",
    "keypoint_mapping_version": "fixture-knee-map",
    "analytics_version": "analytics-1",
}


def test_summarise_metric_reports_median_middle_half_and_range() -> None:
    summary = summarise_metric([8.0, 5.0, 6.0, 7.0])
    assert summary is not None
    assert summary.n == 4
    assert summary.median == 6.5
    assert summary.q1 == 5.75
    assert summary.q3 == 7.25
    assert summary.minimum == 5.0
    assert summary.maximum == 8.0


def test_summarise_metric_single_value_and_empty() -> None:
    single = summarise_metric([3.0])
    assert single is not None
    assert (single.median, single.q1, single.q3) == (3.0, 3.0, 3.0)
    assert summarise_metric([]) is None


def test_build_baseline_requires_two_earlier_sessions() -> None:
    assert build_baseline([], **_IDENTITY) is None
    assert build_baseline([_metrics()], **_IDENTITY) is None

    baseline = build_baseline(
        [_metrics(completed_reps=5), _metrics(completed_reps=7), _metrics(completed_reps=9)],
        **_IDENTITY,
    )
    assert baseline is not None
    assert baseline.session_count == 3
    reps = baseline.metrics["completed_reps"]
    assert (reps.n, reps.median, reps.minimum, reps.maximum) == (3, 7.0, 5.0, 9.0)


def test_baseline_lines_describe_distribution_without_ranking_change() -> None:
    baseline = build_baseline(
        [
            _metrics(completed_reps=5),
            _metrics(completed_reps=6),
            _metrics(completed_reps=7),
        ],
        **_IDENTITY,
    )
    assert baseline is not None
    lines = baseline_lines(baseline, joint_label="knee")
    assert lines[0].startswith(
        "Earlier comparable sessions recorded for this protocol (3 sessions):"
    )
    assert any(
        line.startswith("Repetitions counted: median 6 (middle half 5.5 to 6.5") for line in lines
    )
    joined = " ".join(lines)
    assert not DISALLOWED_CLAIMS.search(joined)
    assert not re.search(r"improv|recover|progress|better|worse|declin", joined, re.IGNORECASE)


def test_summary_baseline_appears_from_third_comparable_session() -> None:
    repository = InMemoryRepository()
    app = create_app(_settings(), repository=repository)
    with TestClient(app) as client:
        protocol_id = _create_protocol(client)

        first = _complete_session(client, protocol_id)
        first_summary = client.post(
            f"/api/v1/sessions/{first['session_id']}/summary", headers=PATIENT, json={}
        )
        assert first_summary.status_code == 200
        assert first_summary.json()["baseline"] is None

        second = _complete_session(client, protocol_id)
        second_summary = client.post(
            f"/api/v1/sessions/{second['session_id']}/summary", headers=PATIENT, json={}
        )
        assert second_summary.status_code == 200
        # One earlier comparable session: carried by `comparison`, no baseline yet.
        assert second_summary.json()["comparison"] is not None
        assert second_summary.json()["baseline"] is None

        third = _complete_session(client, protocol_id)
        third_summary = client.post(
            f"/api/v1/sessions/{third['session_id']}/summary", headers=PATIENT, json={}
        )
        assert third_summary.status_code == 200
        body = third_summary.json()
        assert body["comparison"]["previous_session_id"] == second["session_id"]
        baseline = body["baseline"]
        assert baseline is not None
        assert baseline["session_count"] == 2
        assert baseline["protocol_id"] == protocol_id
        assert baseline["metrics"]["completed_reps"]["n"] == 2
        assert any(
            line.startswith("Earlier comparable sessions recorded")
            for line in body["observed_values"]
        )

        # Cached summaries keep the baseline they were generated with.
        cached = client.post(
            f"/api/v1/sessions/{third['session_id']}/summary", headers=PATIENT, json={}
        )
        assert cached.json()["baseline"]["session_count"] == 2


def test_summary_baseline_is_null_for_older_cached_summaries() -> None:
    repository = InMemoryRepository()
    app = create_app(_settings(), repository=repository)
    with TestClient(app) as client:
        protocol_id = _create_protocol(client)
        session = _complete_session(client, protocol_id)
        url = f"/api/v1/sessions/{session['session_id']}/summary"
        generated = client.post(url, headers=PATIENT, json={})
        assert generated.status_code == 200
        repository._summaries[session["session_id"]].pop("baseline")
        cached = client.post(url, headers=PATIENT, json={})
        assert cached.status_code == 200
        assert cached.json()["baseline"] is None


def test_client_helper_still_works() -> None:
    # Guard against accidental import breakage of the shared harness.
    with _client() as client:
        response = client.get("/api/v1/health")
        assert response.status_code == 200
