"""Supabase repository round-trip for the stored angle trace.

The completion RPC persists numeric metrics only, so the per-frame trace
travels as JSON text in session_metrics.text_value under the angle_trace
key. These tests pin both directions with the HTTP layer stubbed out.
"""

import asyncio
import json
from typing import Any

from app.core.config import Settings
from app.services.supabase_repository import SupabaseRepository

TRACE = [
    {
        "timestamp_ms": 0,
        "angle_deg": 12.5,
        "rep_count": 0,
        "state": "REST",
        "usable": True,
    },
    {
        "timestamp_ms": 33,
        "angle_deg": 90.0,
        "rep_count": 1,
        "state": "TARGET_HOLD",
        "usable": True,
    },
]


def _repo() -> SupabaseRepository:
    settings = Settings(
        app_env="local",
        auth_mode="dev",
        vision_mode="fixture",
        supabase_url="https://example.invalid",
        supabase_service_role_key="test-service-role-key",
    )
    return SupabaseRepository(settings)


def test_complete_session_persists_angle_trace_as_json_text() -> None:
    repo = _repo()
    calls: list[tuple[str, str, Any]] = []

    async def fake_request(method: str, path: str, **kwargs: Any) -> Any:
        calls.append((method, path, kwargs.get("body")))
        if path.startswith("rpc/"):
            return [{"status": "completed", "ended_at": "2026-12-17T00:00:00Z"}]
        return None

    async def fake_get_session(session_id: str) -> dict[str, Any]:
        return {"session_id": session_id, "metrics": {}, "quality_flags": []}

    repo._request = fake_request  # type: ignore[method-assign]
    repo.get_session = fake_get_session  # type: ignore[method-assign]

    result = asyncio.run(
        repo.complete_session(
            "session-1",
            "2026-12-17T00:00:00Z",
            {"completed_reps": 3, "angle_trace": TRACE},
            [],
            [],
        )
    )

    assert result is not None
    assert result["metrics"]["angle_trace"] == TRACE
    assert result["metrics"]["completed_reps"] == 3
    metric_posts = [body for _method, path, body in calls if path == "session_metrics"]
    assert len(metric_posts) == 1
    row = metric_posts[0][0]
    assert row["metric_key"] == "angle_trace"
    assert row["numeric_value"] is None
    assert json.loads(row["text_value"]) == TRACE


def _session_rows() -> list[dict[str, Any]]:
    return [
        {
            "id": "session-1",
            "protocol_id": "protocol-1",
            "patient_id": "patient-1",
            "status": "completed",
            "model_version": "fixture",
            "mapping_version": "v1",
            "analytics_version": "v1",
            "started_at": None,
            "ended_at": None,
        }
    ]


def _stub_reads(repo: SupabaseRepository, trace_text: str) -> None:
    async def fake_request(method: str, path: str, **kwargs: Any) -> Any:
        if path == "exercise_protocols":
            return [
                {
                    "id": "protocol-1",
                    "version": 1,
                    "clinician_id": "clinician-1",
                    "parameters": {},
                }
            ]
        if path == "session_metrics":
            return [
                {
                    "session_id": "session-1",
                    "metric_key": "angle_trace",
                    "numeric_value": None,
                    "text_value": trace_text,
                },
                {
                    "session_id": "session-1",
                    "metric_key": "completed_reps",
                    "numeric_value": 3,
                    "text_value": None,
                },
            ]
        return []

    repo._request = fake_request  # type: ignore[method-assign]


def test_assemble_sessions_parses_stored_angle_trace() -> None:
    repo = _repo()
    _stub_reads(repo, json.dumps(TRACE))

    sessions = asyncio.run(repo._assemble_sessions(_session_rows()))
    assert sessions[0]["metrics"]["angle_trace"] == TRACE
    assert sessions[0]["metrics"]["completed_reps"] == 3

    listed = asyncio.run(repo._assemble_sessions(_session_rows(), include_traces=False))
    assert "angle_trace" not in listed[0]["metrics"]
    assert listed[0]["metrics"]["completed_reps"] == 3


def test_assemble_sessions_drops_malformed_angle_trace() -> None:
    repo = _repo()
    _stub_reads(repo, "not json")

    sessions = asyncio.run(repo._assemble_sessions(_session_rows()))
    assert "angle_trace" not in sessions[0]["metrics"]
    assert sessions[0]["metrics"]["completed_reps"] == 3
