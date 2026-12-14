"""Local-only lifecycle, authorization, consent, and persistence metadata checks."""

from __future__ import annotations

import asyncio
import json
from collections.abc import Mapping

import httpx
import pytest
from app.core.auth import DEV_CLINICIAN_ID, DEV_PATIENT_ID
from app.core.config import Settings
from app.main import create_app
from app.services.in_memory_repository import DEMO_CONSENT_ID, InMemoryRepository
from app.services.supabase_repository import (
    CAMERA_CONSENT_PURPOSE,
    CAMERA_CONSENT_VERSION,
    SupabaseRepository,
)
from fastapi.testclient import TestClient

PATIENT = {"Authorization": "Bearer demo-patient-token"}
CLINICIAN = {"Authorization": "Bearer demo-clinician-token"}
PROTOCOL_PARAMETERS = {
    "rest_min_deg": 70,
    "rest_max_deg": 80,
    "target_min_deg": 110,
    "target_max_deg": 125,
    "target_reps": 8,
    "hold_ms": 400,
}


def _settings(**overrides: object) -> Settings:
    values: dict[str, object] = {
        "app_env": "local",
        "auth_mode": "dev",
        "vision_mode": "fixture",
        "supabase_url": "",
        "supabase_service_role_key": "",
        "nvidia_api_key": "",
        "nvidia_model_id": "",
    }
    values.update(overrides)
    return Settings(**values)


def _client() -> TestClient:
    app = create_app(_settings(), repository=InMemoryRepository())
    return TestClient(app)


def _create_protocol(client: TestClient) -> str:
    response = client.post(
        "/api/v1/protocols",
        headers=CLINICIAN,
        json={
            "patient_id": DEV_PATIENT_ID,
            "protocol_name": "Synthetic knee extension",
            "parameters": PROTOCOL_PARAMETERS,
        },
    )
    assert response.status_code == 200
    assert response.json()["persisted"] is False
    return response.json()["id"]


def test_movenet_session_records_selected_model_and_mapping_versions() -> None:
    app = create_app(
        _settings(vision_mode="movenet"),
        repository=InMemoryRepository(),
    )
    with TestClient(app) as client:
        protocol_id = _create_protocol(client)
        response = client.post(
            "/api/v1/sessions", headers=PATIENT, json={"protocol_id": protocol_id}
        )
        assert response.status_code == 200
        session = response.json()
        assert session["model_version"] == "movenet-singlepose-lightning"
        assert session["keypoint_mapping_version"] == "rehabloop-movenet-knee-map-1.0"


def test_in_memory_session_lifecycle_and_safe_summary() -> None:
    with _client() as client:
        health = client.get("/api/v1/health")
        assert health.json()["storage_mode"] == "memory"
        assert client.get("/api/v1/me").status_code == 401
        assert client.get("/api/v1/me", headers=PATIENT).json()["id"] == DEV_PATIENT_ID

        protocol_id = _create_protocol(client)
        assert len(client.get("/api/v1/patients/me/protocols", headers=PATIENT).json()) == 1
        assert (
            client.post(
                "/api/v1/protocols",
                headers=PATIENT,
                json={
                    "patient_id": DEV_PATIENT_ID,
                    "protocol_name": "Not authorized",
                    "parameters": PROTOCOL_PARAMETERS,
                },
            ).status_code
            == 403
        )

        created = client.post(
            "/api/v1/sessions", headers=PATIENT, json={"protocol_id": protocol_id}
        )
        assert created.status_code == 200
        session = created.json()
        assert session["status"] == "draft"
        assert session["persisted"] is False
        assert session["raw_video_stored"] is False
        session_id = session["session_id"]

        started = client.post(
            f"/api/v1/sessions/{session_id}/start",
            headers=PATIENT,
            json={"consent_record_id": DEMO_CONSENT_ID, "camera_checks_passed": True},
        )
        assert started.status_code == 200
        assert started.json()["status"] == "active"
        assert started.json()["persisted"] is False
        assert started.json()["stream_token"]
        assert (
            client.post(
                f"/api/v1/sessions/{session_id}/start",
                headers=PATIENT,
                json={"consent_record_id": DEMO_CONSENT_ID, "camera_checks_passed": True},
            ).status_code
            == 409
        )

        completed = client.post(f"/api/v1/sessions/{session_id}/complete", headers=PATIENT, json={})
        assert completed.status_code == 200
        assert completed.json()["status"] == "completed"
        assert completed.json()["persisted"] is False
        assert "NO_VALID_FRAMES" in completed.json()["quality_flags"]
        assert client.get(f"/api/v1/sessions/{session_id}", headers=PATIENT).status_code == 200
        assert (
            client.get(f"/api/v1/patients/{DEV_PATIENT_ID}/progress", headers=PATIENT).json()[
                "persisted"
            ]
            is False
        )

        summary = client.post(
            f"/api/v1/sessions/{session_id}/summary",
            headers=PATIENT,
            json={"regenerate": False},
        )
        assert summary.status_code == 200
        assert summary.json()["source"] == "deterministic_fallback"
        assert summary.json()["model_id"] is None
        assert summary.json()["persisted"] is False
        assert "non-clinical" in summary.json()["disclaimer"]
        cached_summary = client.post(f"/api/v1/sessions/{session_id}/summary", headers=PATIENT)
        assert cached_summary.status_code == 200
        assert cached_summary.json() == summary.json()


def test_consent_is_required_before_start_and_demo_auth_is_local_only() -> None:
    with _client() as client:
        protocol_id = _create_protocol(client)
        session = client.post(
            "/api/v1/sessions", headers=PATIENT, json={"protocol_id": protocol_id}
        ).json()
        response = client.post(
            f"/api/v1/sessions/{session['session_id']}/start",
            headers=PATIENT,
            json={"consent_record_id": "unknown-consent", "camera_checks_passed": True},
        )
        assert response.status_code == 403

    try:
        Settings(app_env="production", auth_mode="dev")
    except ValueError as exc:
        assert "APP_ENV=local" in str(exc)
    else:
        raise AssertionError("development auth must fail outside local environment")


def test_protocol_update_creates_new_version() -> None:
    with _client() as client:
        protocol_id = _create_protocol(client)
        response = client.patch(
            f"/api/v1/protocols/{protocol_id}",
            headers=CLINICIAN,
            json={"parameters": {**PROTOCOL_PARAMETERS, "target_reps": 6}},
        )
        assert response.status_code == 200
        assert response.json()["id"] != protocol_id
        assert response.json()["version"] == 2
        assert response.json()["parameters"]["target_reps"] == 6
        assert len(client.get("/api/v1/patients/me/protocols", headers=PATIENT).json()) == 1


def _create_protocol_parameters(
    client: TestClient, name: str, parameters: Mapping[str, object]
) -> str:
    response = client.post(
        "/api/v1/protocols",
        headers=CLINICIAN,
        json={
            "patient_id": DEV_PATIENT_ID,
            "protocol_name": name,
            "parameters": parameters,
        },
    )
    assert response.status_code == 200
    return response.json()["id"]


def test_protocol_update_merges_and_preserves_missing_exercise_type() -> None:
    parameters = {
        **PROTOCOL_PARAMETERS,
        "exercise_type": "knee_extension",
        "dwell_ms": 300,
    }
    with _client() as client:
        protocol_id = _create_protocol_parameters(client, "Knee merge", parameters)
        patch = {
            key: value
            for key, value in parameters.items()
            if key not in ("exercise_type", "dwell_ms")
        }
        patch["target_reps"] = 6
        response = client.patch(
            f"/api/v1/protocols/{protocol_id}",
            headers=CLINICIAN,
            json={"parameters": patch},
        )
        assert response.status_code == 200
        saved = response.json()["parameters"]
        assert saved["exercise_type"] == "knee_extension"
        assert saved["dwell_ms"] == 300
        assert saved["target_reps"] == 6


def test_protocol_update_rejects_different_exercise_type() -> None:
    knee = {**PROTOCOL_PARAMETERS, "exercise_type": "knee_extension"}
    elbow = {
        "exercise_type": "elbow_flexion",
        "side": "right",
        "rest_min_deg": 150,
        "rest_max_deg": 175,
        "target_min_deg": 95,
        "target_max_deg": 115,
        "target_reps": 8,
        "hold_ms": 400,
    }
    with _client() as client:
        protocol_id = _create_protocol_parameters(client, "Knee fixed", knee)
        response = client.patch(
            f"/api/v1/protocols/{protocol_id}",
            headers=CLINICIAN,
            json={"parameters": elbow},
        )
        assert response.status_code == 422
        protocols = client.get("/api/v1/patients/me/protocols", headers=PATIENT).json()
        assert len(protocols) == 1
        assert protocols[0]["version"] == 1
        assert protocols[0]["parameters"]["exercise_type"] == "knee_extension"


def test_protocol_update_preserves_missing_side_for_non_knee() -> None:
    parameters = {
        "exercise_type": "elbow_flexion",
        "side": "right",
        "rest_min_deg": 150,
        "rest_max_deg": 175,
        "target_min_deg": 95,
        "target_max_deg": 115,
        "target_reps": 8,
        "hold_ms": 400,
    }
    with _client() as client:
        protocol_id = _create_protocol_parameters(client, "Elbow side preserved", parameters)
        patch = {key: value for key, value in parameters.items() if key != "side"}
        patch["target_reps"] = 6
        response = client.patch(
            f"/api/v1/protocols/{protocol_id}",
            headers=CLINICIAN,
            json={"parameters": patch},
        )
        assert response.status_code == 200
        assert response.json()["parameters"]["side"] == "right"
        assert response.json()["parameters"]["target_reps"] == 6


def test_protocol_update_accepts_a_valid_side_change() -> None:
    parameters = {
        "exercise_type": "elbow_flexion",
        "side": "right",
        "rest_min_deg": 150,
        "rest_max_deg": 175,
        "target_min_deg": 95,
        "target_max_deg": 115,
        "target_reps": 8,
        "hold_ms": 400,
    }
    with _client() as client:
        protocol_id = _create_protocol_parameters(client, "Elbow side change", parameters)
        patch = {**parameters, "side": "left"}
        response = client.patch(
            f"/api/v1/protocols/{protocol_id}",
            headers=CLINICIAN,
            json={"parameters": patch},
        )
        assert response.status_code == 200
        assert response.json()["parameters"]["side"] == "left"


def test_protocol_requires_clinician_configured_angle_ranges() -> None:
    with _client() as client:
        response = client.post(
            "/api/v1/protocols",
            headers=CLINICIAN,
            json={
                "patient_id": DEV_PATIENT_ID,
                "protocol_name": "Incomplete protocol",
                "parameters": {"target_reps": 8},
            },
        )
        assert response.status_code == 422


def test_supabase_repository_uses_mocked_postgrest_calls() -> None:
    settings = _settings(
        app_env="staging",
        auth_mode="supabase",
        supabase_url="https://supabase.test",
        supabase_service_role_key="unit-test-key",
    )
    protocol = {
        "id": "11111111-1111-4111-8111-111111111111",
        "patient_id": DEV_PATIENT_ID,
        "clinician_id": DEV_CLINICIAN_ID,
        "protocol_name": "test",
        "version": 1,
        "parameters": PROTOCOL_PARAMETERS,
        "approved_at": None,
        "active": True,
    }
    calls = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(request)
        if request.method == "POST":
            return httpx.Response(201, json=[protocol])
        return httpx.Response(200, json=[protocol])

    repo = SupabaseRepository(settings, transport=httpx.MockTransport(handler))
    created = asyncio.run(repo.create_protocol(protocol))
    loaded = asyncio.run(repo.get_protocol(protocol["id"]))
    assert repo.storage_mode == "supabase"
    assert created["persisted"] is True
    assert loaded is not None and loaded["id"] == protocol["id"]
    assert len(calls) == 2
    assert calls[0].url.path.endswith("/rest/v1/exercise_protocols")
    assert calls[0].headers["Authorization"].startswith("Bearer ")


def test_supabase_consent_requires_camera_scope_and_version() -> None:
    settings = _settings(
        app_env="staging",
        auth_mode="supabase",
        supabase_url="https://supabase.test",
        supabase_service_role_key="unit-test-key",
    )
    calls: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(request)
        return httpx.Response(200, json=[{"id": "33333333-3333-4333-8333-333333333333"}])

    repo = SupabaseRepository(settings, transport=httpx.MockTransport(handler))
    consent_id = "33333333-3333-4333-8333-333333333333"
    valid = asyncio.run(repo.consent_is_valid(consent_id, DEV_PATIENT_ID))

    assert valid is True
    assert len(calls) == 1
    params = dict(calls[0].url.params)
    assert params["purpose"] == f"eq.{CAMERA_CONSENT_PURPOSE}"
    assert params["consent_version"] == f"eq.{CAMERA_CONSENT_VERSION}"
    assert params["revoked_at"] == "is.null"


def test_supabase_repository_uses_atomic_backend_write_functions() -> None:
    settings = _settings(
        app_env="staging",
        auth_mode="supabase",
        supabase_url="https://supabase.test",
        supabase_service_role_key="unit-test-key",
    )
    protocol = {
        "id": "11111111-1111-4111-8111-111111111112",
        "patient_id": DEV_PATIENT_ID,
        "clinician_id": DEV_CLINICIAN_ID,
        "protocol_name": "test",
        "version": 2,
        "parameters": PROTOCOL_PARAMETERS,
        "approved_at": None,
        "active": True,
    }
    session = {
        "id": "22222222-2222-4222-8222-222222222222",
        "patient_id": DEV_PATIENT_ID,
        "protocol_id": protocol["id"],
        "status": "completed",
        "model_version": "fixture-simulated",
        "mapping_version": "rehabloop-knee-map-1.0",
        "analytics_version": "knee-extension-engine-0.1.0",
        "raw_video_stored": False,
    }
    calls: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(request)
        if request.url.path.endswith("/rpc/backend_update_protocol_version"):
            return httpx.Response(200, json=[protocol])
        if request.url.path.endswith("/rpc/backend_complete_session_with_reps"):
            return httpx.Response(200, json=[session])
        if request.url.path.endswith("/sessions"):
            return httpx.Response(200, json=[session])
        if request.url.path.endswith("/exercise_protocols"):
            return httpx.Response(200, json=[protocol])
        if request.url.path.endswith("/session_metrics"):
            return httpx.Response(200, json=[])
        if request.url.path.endswith("/session_flags"):
            return httpx.Response(200, json=[])
        raise AssertionError(f"Unexpected PostgREST path: {request.url.path}")

    repo = SupabaseRepository(settings, transport=httpx.MockTransport(handler))

    async def run() -> tuple[dict[str, object] | None, dict[str, object] | None]:
        updated_protocol = await repo.update_protocol_version(
            "11111111-1111-4111-8111-111111111111",
            {**protocol, "version": 2, "id": protocol["id"]},
        )
        completed_session = await repo.complete_session(
            session["id"],
            "2026-11-24T10:00:00+00:00",
            {"completed_reps": 4, "usable_frame_pct": 80.0},
            ["SYNTHETIC_INPUT"],
            [{"rep_index": 1, "start_ms": 0, "end_ms": 900, "valid": True}],
        )
        return updated_protocol, completed_session

    updated_protocol, completed_session = asyncio.run(run())
    assert updated_protocol is not None and updated_protocol["version"] == 2
    assert completed_session is not None and completed_session["status"] == "completed"
    assert completed_session["metrics"]["completed_reps"] == 4
    assert "SYNTHETIC_INPUT" in completed_session["quality_flags"]
    assert "REP_EVENTS_NOT_STORED" not in completed_session["quality_flags"]
    rpc_calls = [call for call in calls if "/rpc/" in call.url.path]
    assert [call.url.path for call in rpc_calls] == [
        "/rest/v1/rpc/backend_update_protocol_version",
        "/rest/v1/rpc/backend_complete_session_with_reps",
    ]
    assert json.loads(rpc_calls[-1].content)["p_rep_events"] == [
        {"rep_index": 1, "start_ms": 0, "end_ms": 900, "valid": True}
    ]


def _supabase_settings() -> Settings:
    return _settings(
        app_env="staging",
        auth_mode="supabase",
        supabase_url="https://supabase.test",
        supabase_service_role_key="unit-test-key",
    )


def _session_row(session_id: str, protocol_id: str = "p-1", status: str = "paused") -> dict:
    return {
        "id": session_id,
        "patient_id": DEV_PATIENT_ID,
        "protocol_id": protocol_id,
        "status": status,
        "model_version": "fixture-simulated",
        "mapping_version": "rehabloop-knee-map-1.0",
        "analytics_version": "knee-extension-engine-0.1.0",
        "started_at": "2026-11-27T10:00:00+00:00",
        "raw_video_stored": False,
    }


def test_supabase_completion_falls_back_and_flags_when_rep_rpc_is_missing() -> None:
    calls: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(request)
        path = request.url.path
        if path.endswith("/rpc/backend_complete_session_with_reps"):
            return httpx.Response(404, json={"code": "PGRST202", "message": "not found"})
        if path.endswith("/rpc/backend_complete_session"):
            return httpx.Response(200, json=[{**_session_row("s-1"), "status": "completed"}])
        if path.endswith("/sessions"):
            return httpx.Response(200, json=[_session_row("s-1")])
        if path.endswith("/exercise_protocols"):
            return httpx.Response(200, json=[{"id": "p-1", "version": 1, "clinician_id": "c"}])
        return httpx.Response(200, json=[])

    repo = SupabaseRepository(_supabase_settings(), transport=httpx.MockTransport(handler))
    completed = asyncio.run(
        repo.complete_session("s-1", "2026-11-27T10:05:00+00:00", {"completed_reps": 2}, [], [])
    )
    assert completed is not None and completed["status"] == "completed"
    assert "REP_EVENTS_NOT_STORED" in completed["quality_flags"]
    legacy = [call for call in calls if call.url.path.endswith("/rpc/backend_complete_session")]
    assert json.loads(legacy[0].content)["p_flags"] == ["REP_EVENTS_NOT_STORED"]

    # Any other RPC failure is not mistaken for a missing migration.
    def failing(request: httpx.Request) -> httpx.Response:
        if request.url.path.endswith("/rpc/backend_complete_session_with_reps"):
            return httpx.Response(500, json={"code": "XX000"})
        if request.url.path.endswith("/sessions"):
            return httpx.Response(200, json=[_session_row("s-1")])
        return httpx.Response(200, json=[])

    broken = SupabaseRepository(_supabase_settings(), transport=httpx.MockTransport(failing))
    with pytest.raises(httpx.HTTPStatusError):
        asyncio.run(broken.complete_session("s-1", "2026-11-27T10:05:00+00:00", {}, [], []))


def test_supabase_session_history_uses_a_fixed_number_of_requests() -> None:
    calls: list[httpx.Request] = []
    rows = [_session_row(f"s-{index}", protocol_id=f"p-{index % 2}") for index in range(25)]

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(request)
        path = request.url.path
        if path.endswith("/sessions"):
            return httpx.Response(200, json=rows)
        if path.endswith("/exercise_protocols"):
            return httpx.Response(
                200,
                json=[
                    {"id": "p-0", "version": 1, "clinician_id": "c"},
                    {"id": "p-1", "version": 3, "clinician_id": "c"},
                ],
            )
        if path.endswith("/session_metrics"):
            return httpx.Response(
                200,
                json=[
                    {
                        "session_id": "s-3",
                        "metric_key": "completed_reps",
                        "numeric_value": 5,
                        "text_value": None,
                    }
                ],
            )
        if path.endswith("/session_flags"):
            return httpx.Response(200, json=[{"session_id": "s-3", "flag_code": "SIMULATED_INPUT"}])
        raise AssertionError(path)

    repo = SupabaseRepository(_supabase_settings(), transport=httpx.MockTransport(handler))
    sessions = asyncio.run(repo.list_sessions(DEV_PATIENT_ID))
    assert len(sessions) == 25
    assert len(calls) == 4
    by_id = {session["session_id"]: session for session in sessions}
    assert by_id["s-3"]["metrics"] == {"completed_reps": 5}
    assert by_id["s-3"]["quality_flags"] == ["SIMULATED_INPUT"]
    assert by_id["s-3"]["protocol_version"] == 3
    assert by_id["s-4"]["metrics"] == {} and by_id["s-4"]["quality_flags"] == []
    assert by_id["s-4"]["started_at"] == "2026-11-27T10:00:00+00:00"


def test_supabase_abort_writes_are_conditional_compare_and_sets() -> None:
    calls: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(request)
        if request.method == "PATCH":
            return httpx.Response(200, json=[{"id": "s-1"}])
        return httpx.Response(200, json=[])

    repo = SupabaseRepository(_supabase_settings(), transport=httpx.MockTransport(handler))
    cutoff = "2026-11-28T08:00:00+00:00"
    assert asyncio.run(repo.abort_stale_sessions(cutoff, ["live-1", "live-2"])) == ["s-1"]
    stale = calls[0]
    assert stale.url.params["status"] == "in.(draft,ready,active,paused)"
    assert stale.url.params["or"] == (
        f"(started_at.lt.{cutoff},and(started_at.is.null,created_at.lt.{cutoff}))"
    )
    assert stale.url.params["id"] == "not.in.(live-1,live-2)"
    assert json.loads(stale.content)["status"] == "aborted"

    calls.clear()
    asyncio.run(repo.abort_session("s-1", cutoff))
    single = calls[0]
    assert single.url.params["id"] == "eq.s-1"
    assert single.url.params["status"] == "in.(draft,ready,active,paused)"


def test_closing_a_stream_never_reverts_a_completed_session() -> None:
    """Regression: closing a stream raced session completion.

    `pause_stream` used to read the status and then write 'paused' in a
    separate round trip. A session that completed inside that window was
    reverted to 'paused', which permanently blocked its summary with 409 —
    observed in the live stack on 2026-11-27.
    """
    repository = InMemoryRepository()
    app = create_app(_settings(), repository=repository)
    with TestClient(app) as client:
        protocol_id = _create_protocol(client)
        session_id = client.post(
            "/api/v1/sessions", headers=PATIENT, json={"protocol_id": protocol_id}
        ).json()["session_id"]
        started = client.post(
            f"/api/v1/sessions/{session_id}/start",
            headers=PATIENT,
            json={"consent_record_id": DEMO_CONSENT_ID, "camera_checks_passed": True},
        )
        assert started.status_code == 200
        assert (
            client.post(
                f"/api/v1/sessions/{session_id}/complete", headers=PATIENT, json={}
            ).status_code
            == 200
        )

        # The stream close lands after completion, as it did in the live race.
        asyncio.run(app.state.session_service.pause_stream(session_id))
        assert asyncio.run(repository.pause_active_session(session_id)) is False

        session = client.get(f"/api/v1/sessions/{session_id}", headers=PATIENT).json()
        assert session["status"] == "completed"
        assert (
            client.post(f"/api/v1/sessions/{session_id}/summary", headers=PATIENT).status_code
            == 200
        )


def test_previous_session_selection_requires_earlier_compatible_session() -> None:
    """Regression target: a comparison must never cross protocols or protocol
    versions, mix measurement versions, include an unfinished session, or pick
    a session that started after the current one."""
    from app.core.auth import SessionTokenStore
    from app.services.session_service import SessionService

    repository = InMemoryRepository()
    service = SessionService(_settings(), repository, SessionTokenStore())
    identity = {
        "patient_id": DEV_PATIENT_ID,
        "protocol_id": "protocol-a",
        "protocol_version": 1,
        "model_version": "fixture-simulated",
        "keypoint_mapping_version": "map-1",
        "analytics_version": "engine-1",
    }

    async def seed(session_id: str, started_at: str | None, reps: int, **overrides: object) -> None:
        await repository.create_session(
            {
                **identity,
                "session_id": session_id,
                "status": "completed",
                "started_at": started_at,
                "quality_flags": ["CAMERA_SIDE_VIEW_ASSUMED"],
                "metrics": {
                    "completed_reps": reps,
                    "target_reps": 8,
                    "projected_knee_angle_min_deg": 70.0,
                    "projected_knee_angle_max_deg": 110.0,
                    "target_range_hit_count": 1,
                    "usable_frame_pct": 80.0,
                    "session_duration_seconds": 30.0,
                },
                **overrides,
            }
        )

    current = {
        **identity,
        "session_id": "current",
        "status": "completed",
        "started_at": "2026-01-05T00:00:00+00:00",
    }
    later = "2026-01-04T00:00:00+00:00"

    async def run() -> object:
        await seed("older", "2026-01-01T12:00:00+00:00", 50)
        await seed("newest-earlier", "2026-01-03T00:00:00Z", 7)
        await seed("started-later", "2026-01-06T00:00:00+00:00", 97)
        await seed("never-started", None, 96)
        await seed("active", later, 98, status="active")
        await seed("other-protocol", later, 99, protocol_id="protocol-b")
        await seed("other-version", later, 95, protocol_version=2)
        await seed("other-model", later, 94, model_version="movenet")
        await seed("other-mapping", later, 93, keypoint_mapping_version="map-2")
        await seed("other-engine", later, 92, analytics_version="engine-2")
        return await service._previous_comparable_session(current)

    result = asyncio.run(run())
    assert isinstance(result, tuple)
    record, metrics = result
    assert record["session_id"] == "newest-earlier"
    assert metrics.completed_reps == 7
    comparison = service._comparison(record)
    assert comparison.previous_started_at == "2026-01-03T00:00:00Z"
    assert comparison.metrics == record["metrics"]
    assert comparison.quality_flags == ["CAMERA_SIDE_VIEW_ASSUMED"]

    # The earliest session has nothing earlier to compare against.
    first = {**current, "session_id": "older", "started_at": "2026-01-01T12:00:00+00:00"}
    assert asyncio.run(service._previous_comparable_session(first)) is None
    # Missing measurement provenance is never compatible, even with itself.
    unknown = {**current, "session_id": "unknown-current", "model_version": "unknown"}
    asyncio.run(seed("unknown-earlier", "2026-01-04T00:00:00+00:00", 91, model_version="unknown"))
    assert asyncio.run(service._previous_comparable_session(unknown)) is None
    # An unstarted session cannot be ordered, so it is never compared.
    unstarted = {**current, "started_at": None}
    assert asyncio.run(service._previous_comparable_session(unstarted)) is None


def _complete_session(client: TestClient, protocol_id: str) -> dict:
    session_id = client.post(
        "/api/v1/sessions", headers=PATIENT, json={"protocol_id": protocol_id}
    ).json()["session_id"]
    started = client.post(
        f"/api/v1/sessions/{session_id}/start",
        headers=PATIENT,
        json={"consent_record_id": DEMO_CONSENT_ID, "camera_checks_passed": True},
    )
    assert started.status_code == 200
    assert started.json()["started_at"]
    completed = client.post(f"/api/v1/sessions/{session_id}/complete", headers=PATIENT, json={})
    assert completed.status_code == 200
    assert completed.json()["started_at"] == started.json()["started_at"]
    return completed.json()


def test_follow_up_summary_returns_structured_side_by_side_comparison() -> None:
    repository = InMemoryRepository()
    app = create_app(_settings(), repository=repository)
    with TestClient(app) as client:
        protocol_id = _create_protocol(client)
        draft = client.post("/api/v1/sessions", headers=PATIENT, json={"protocol_id": protocol_id})
        assert draft.json()["started_at"] is None

        first = _complete_session(client, protocol_id)
        # Pin the first session clearly earlier so ordering never depends on
        # clock resolution; started_at is the ordering key under test.
        stored_first = repository._sessions[first["session_id"]]
        stored_first["started_at"] = "2026-01-01T09:00:00+00:00"
        stored_first["metrics"].update(
            {
                "completed_reps": 3,
                "projected_knee_angle_min_deg": 72.5,
                "projected_knee_angle_max_deg": 111.0,
                "usable_frame_pct": 64.0,
            }
        )
        first_summary = client.post(
            f"/api/v1/sessions/{first['session_id']}/summary", headers=PATIENT
        )
        assert first_summary.status_code == 200
        assert first_summary.json()["comparison"] is None
        assert first_summary.json()["observed_values"][0] == "Repetitions counted: 3 of 8 target."

        second = _complete_session(client, protocol_id)
        response = client.post(
            f"/api/v1/sessions/{second['session_id']}/summary", headers=CLINICIAN
        )
        assert response.status_code == 200
        body = response.json()
        assert body["source"] == "deterministic_fallback"
        assert body["persisted"] is False
        previous = client.get(f"/api/v1/sessions/{first['session_id']}", headers=PATIENT).json()
        assert body["comparison"] == {
            "previous_session_id": first["session_id"],
            "previous_started_at": "2026-01-01T09:00:00+00:00",
            "protocol_id": protocol_id,
            "protocol_version": 1,
            "model_version": previous["model_version"],
            "keypoint_mapping_version": previous["keypoint_mapping_version"],
            "analytics_version": previous["analytics_version"],
            "metrics": previous["metrics"],
            "quality_flags": previous["quality_flags"],
        }
        observed = " ".join(body["observed_values"])
        assert "Repetitions counted: 0 of 8 target (previous session: 3)." in observed
        assert "not available (no valid angle estimates)" in observed
        assert "(previous session: 72.5 to 111 degrees)" in observed
        assert "Frames that passed quality checks: 0% (previous session: 64%)." in observed
        assert body["headline"] == "No measurable movement was recorded in this session"
        assert "no movement could be measured" in body["data_quality_note"]

        # The earlier session's summary is not retroactively compared with
        # the later one.
        first_again = client.post(
            f"/api/v1/sessions/{first['session_id']}/summary",
            headers=PATIENT,
            json={"regenerate": True},
        )
        assert first_again.json()["comparison"] is None

        progress = client.get(f"/api/v1/patients/{DEV_PATIENT_ID}/progress", headers=PATIENT)
        started = {item["session_id"]: item["started_at"] for item in progress.json()["sessions"]}
        assert started[first["session_id"]] == "2026-01-01T09:00:00+00:00"
        assert started[second["session_id"]] == second["started_at"]
        assert started[draft.json()["session_id"]] is None


def test_resuming_a_paused_session_keeps_its_original_start_time() -> None:
    with _client() as client:
        protocol_id = _create_protocol(client)
        session_id = client.post(
            "/api/v1/sessions", headers=PATIENT, json={"protocol_id": protocol_id}
        ).json()["session_id"]
        start = {"consent_record_id": DEMO_CONSENT_ID, "camera_checks_passed": True}
        url = f"/api/v1/sessions/{session_id}/start"
        first = client.post(url, headers=PATIENT, json=start).json()["started_at"]
        app_service = client.app.state.session_service  # type: ignore[attr-defined]
        asyncio.run(app_service.pause_stream(session_id))
        resumed = client.post(url, headers=PATIENT, json=start)
        assert resumed.status_code == 200
        assert resumed.json()["status"] == "active"
        assert resumed.json()["started_at"] == first


def test_cached_summary_without_comparison_metadata_returns_null_comparison() -> None:
    repository = InMemoryRepository()
    app = create_app(_settings(), repository=repository)
    with TestClient(app) as client:
        protocol_id = _create_protocol(client)
        session = _complete_session(client, protocol_id)
        url = f"/api/v1/sessions/{session['session_id']}/summary"
        generated = client.post(url, headers=PATIENT)
        repository._summaries[session["session_id"]].pop("comparison")
        cached = client.post(url, headers=PATIENT)
        assert cached.status_code == 200
        assert cached.json()["comparison"] is None
        assert cached.json()["headline"] == generated.json()["headline"]


def test_clinician_lists_only_their_active_patient_assignments() -> None:
    with _client() as client:
        response = client.get("/api/v1/clinicians/me/patients", headers=CLINICIAN)
        assert response.status_code == 200
        assert response.json() == {
            "clinician_id": DEV_CLINICIAN_ID,
            "patients": [{"patient_id": DEV_PATIENT_ID, "display_name": "Demo Patient"}],
            "persisted": False,
        }
        assert client.get("/api/v1/clinicians/me/patients", headers=PATIENT).status_code == 403
        assert client.get("/api/v1/clinicians/me/patients").status_code == 401


def test_supabase_lists_active_links_scoped_to_the_clinician() -> None:
    settings = _settings(
        app_env="staging",
        auth_mode="supabase",
        supabase_url="https://supabase.test",
        supabase_service_role_key="unit-test-key",
    )
    other_patient = "33333333-3333-4333-8333-333333333333"
    calls: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(request)
        if request.url.path.endswith("/clinician_patient_links"):
            return httpx.Response(
                200, json=[{"patient_id": DEV_PATIENT_ID}, {"patient_id": other_patient}]
            )
        # The second linked id has no patient profile and must be dropped.
        return httpx.Response(200, json=[{"id": DEV_PATIENT_ID, "display_name": "Synthetic"}])

    repo = SupabaseRepository(settings, transport=httpx.MockTransport(handler))
    rows = asyncio.run(repo.list_clinician_patients(DEV_CLINICIAN_ID))
    assert rows == [{"patient_id": DEV_PATIENT_ID, "display_name": "Synthetic"}]
    links, profiles = calls
    assert links.url.params["clinician_id"] == f"eq.{DEV_CLINICIAN_ID}"
    assert links.url.params["status"] == "eq.active"
    assert profiles.url.params["id"] == f"in.({DEV_PATIENT_ID},{other_patient})"
    assert profiles.url.params["role"] == "eq.patient"

    empty = SupabaseRepository(
        settings, transport=httpx.MockTransport(lambda request: httpx.Response(200, json=[]))
    )
    assert asyncio.run(empty.list_clinician_patients(DEV_CLINICIAN_ID)) == []


def test_metrics_read_back_without_null_angle_keys_still_validate() -> None:
    """Supabase stores numeric metrics only, so a no-valid-frames session is
    read back without its None-valued angle keys."""
    from app.services.schemas_metrics import SessionMetrics

    metrics = SessionMetrics.model_validate(
        {
            "completed_reps": 0,
            "target_reps": 8,
            "target_range_hit_count": 0,
            "usable_frame_pct": 0,
            "session_duration_seconds": 0,
        }
    )
    assert metrics.projected_knee_angle_min_deg is None


def test_supabase_pause_is_a_single_conditional_patch() -> None:
    settings = _settings(
        app_env="staging",
        auth_mode="supabase",
        supabase_url="https://supabase.test",
        supabase_service_role_key="unit-test-key",
    )
    calls: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(request)
        return httpx.Response(200, json=[])

    repo = SupabaseRepository(settings, transport=httpx.MockTransport(handler))
    session_id = "22222222-2222-4222-8222-222222222222"
    paused = asyncio.run(repo.pause_active_session(session_id))

    # No row matched, so the session was not active and must not be touched.
    assert paused is False
    assert len(calls) == 1
    assert calls[0].method == "PATCH"
    params = dict(calls[0].url.params)
    assert params["id"] == f"eq.{session_id}"
    assert params["status"] == "eq.active"


def _started_session(client: TestClient, protocol_id: str) -> str:
    session_id = client.post(
        "/api/v1/sessions", headers=PATIENT, json={"protocol_id": protocol_id}
    ).json()["session_id"]
    started = client.post(
        f"/api/v1/sessions/{session_id}/start",
        headers=PATIENT,
        json={"consent_record_id": DEMO_CONSENT_ID, "camera_checks_passed": True},
    )
    assert started.status_code == 200
    return session_id


def test_abort_ends_unfinished_sessions_only() -> None:
    with _client() as client:
        protocol_id = _create_protocol(client)
        draft = client.post(
            "/api/v1/sessions", headers=PATIENT, json={"protocol_id": protocol_id}
        ).json()["session_id"]
        aborted = client.post(f"/api/v1/sessions/{draft}/abort", headers=PATIENT)
        assert aborted.status_code == 200
        assert aborted.json()["status"] == "aborted"
        assert client.post(f"/api/v1/sessions/{draft}/abort", headers=PATIENT).status_code == 409
        assert client.post(f"/api/v1/sessions/{draft}/summary", headers=PATIENT).status_code == 409

        active = _started_session(client, protocol_id)
        assert client.post(f"/api/v1/sessions/{active}/abort", headers=CLINICIAN).status_code == 200
        start = {"consent_record_id": DEMO_CONSENT_ID, "camera_checks_passed": True}
        assert (
            client.post(f"/api/v1/sessions/{active}/start", headers=PATIENT, json=start).status_code
            == 409
        )

        done = _started_session(client, protocol_id)
        client.post(f"/api/v1/sessions/{done}/complete", headers=PATIENT, json={})
        assert client.post(f"/api/v1/sessions/{done}/abort", headers=PATIENT).status_code == 409
        assert client.post(f"/api/v1/sessions/{done}/abort").status_code == 401


def test_lost_engine_completes_with_checkpoint_and_explicit_flag() -> None:
    repository = InMemoryRepository()
    app = create_app(_settings(), repository=repository)
    with TestClient(app) as client:
        protocol_id = _create_protocol(client)
        session_id = _started_session(client, protocol_id)
        service = app.state.session_service
        checkpoint = {
            **repository._sessions[session_id]["metrics"],
            "completed_reps": 3,
            "usable_frame_pct": 91.5,
        }
        asyncio.run(repository.checkpoint_metrics(session_id, checkpoint))
        service._engines.clear()  # what a backend restart/reload does
        asyncio.run(service.pause_stream(session_id))  # the stream closed

        # A started session cannot resume on a fresh engine...
        start = {"consent_record_id": DEMO_CONSENT_ID, "camera_checks_passed": True}
        resumed = client.post(f"/api/v1/sessions/{session_id}/start", headers=PATIENT, json=start)
        assert resumed.status_code == 409
        assert "lost" in resumed.json()["detail"]

        # ...but completing keeps the checkpoint and says it is partial.
        completed = client.post(f"/api/v1/sessions/{session_id}/complete", headers=PATIENT, json={})
        assert completed.status_code == 200
        body = completed.json()
        assert body["metrics"]["completed_reps"] == 3
        assert "PROCESSING_STATE_LOST" in body["quality_flags"]
        assert "NO_VALID_FRAMES" not in body["quality_flags"]

        # A never-started draft simply gets a fresh engine on start.
        draft = client.post(
            "/api/v1/sessions", headers=PATIENT, json={"protocol_id": protocol_id}
        ).json()["session_id"]
        service._engines.clear()
        started = client.post(f"/api/v1/sessions/{draft}/start", headers=PATIENT, json=start)
        assert started.status_code == 200
        assert draft in service._engines


def test_checkpoints_are_rate_limited_and_never_break_streaming() -> None:
    from app.core.auth import SessionTokenStore
    from app.services.session_service import SessionService

    class CountingRepository(InMemoryRepository):
        def __init__(self) -> None:
            super().__init__()
            self.checkpoints = 0
            self.fail = False

        async def checkpoint_metrics(self, session_id: str, metrics: dict) -> None:
            self.checkpoints += 1
            if self.fail:
                raise RuntimeError("storage unavailable")

    repository = CountingRepository()
    service = SessionService(
        _settings(metrics_checkpoint_seconds=60), repository, SessionTokenStore()
    )
    engine = service._build_engine(PROTOCOL_PARAMETERS, "fixture-simulated", "map")

    async def run() -> None:
        for _ in range(5):
            await service._record_activity("s-1", engine)
        repository.fail = True
        await service._record_activity("s-2", engine)
        for task in list(service._checkpoints.values()):
            await task  # a failed checkpoint is logged, never raised

    asyncio.run(run())
    assert repository.checkpoints == 2  # one per session within the interval


def test_idle_sweep_aborts_stale_sessions_but_not_recently_active_ones() -> None:
    from datetime import UTC, datetime, timedelta

    repository = InMemoryRepository()
    app = create_app(
        _settings(session_idle_timeout_seconds=3600, session_sweep_interval_seconds=0),
        repository=repository,
    )
    with TestClient(app) as client:
        protocol_id = _create_protocol(client)
        old = (datetime.now(UTC) - timedelta(hours=3)).isoformat()
        stale = _started_session(client, protocol_id)
        live = _started_session(client, protocol_id)
        stale_draft = client.post(
            "/api/v1/sessions", headers=PATIENT, json={"protocol_id": protocol_id}
        ).json()["session_id"]
        fresh_draft = client.post(
            "/api/v1/sessions", headers=PATIENT, json={"protocol_id": protocol_id}
        ).json()["session_id"]
        finished = _started_session(client, protocol_id)
        client.post(f"/api/v1/sessions/{finished}/complete", headers=PATIENT, json={})
        for session_id in (stale, live, finished):
            repository._sessions[session_id]["started_at"] = old
        repository._sessions[stale_draft]["created_at"] = old

        service = app.state.session_service
        service._last_activity.pop(stale)
        service._last_activity.pop(stale_draft)
        # `live` keeps its recent in-process activity, so it is excluded.
        aborted = asyncio.run(service.sweep_idle_sessions())

        assert sorted(aborted) == sorted([stale, stale_draft])
        statuses = {sid: repository._sessions[sid]["status"] for sid in repository._sessions}
        assert statuses[stale] == statuses[stale_draft] == "aborted"
        assert statuses[live] == "active"
        assert statuses[fresh_draft] == "draft"
        assert statuses[finished] == "completed"
        assert stale not in service._engines


def test_in_flight_checkpoint_never_lands_after_completion() -> None:
    """A slow checkpoint racing completion must finish before the final write,
    or the older aggregates would overwrite the completed session's metrics."""
    from app.core.auth import AuthUser, SessionTokenStore
    from app.schemas.protocol import CreateProtocolRequest
    from app.schemas.session import (
        CompleteSessionRequest,
        CreateSessionRequest,
        StartSessionRequest,
    )
    from app.services.session_service import SessionService

    order: list[str] = []

    class SlowCheckpointRepository(InMemoryRepository):
        async def checkpoint_metrics(self, session_id: str, metrics: dict) -> None:
            await asyncio.sleep(0.2)
            order.append("checkpoint")
            await super().checkpoint_metrics(session_id, metrics)

        async def complete_session(self, *args: object, **kwargs: object):  # type: ignore[override]
            order.append("complete")
            return await super().complete_session(*args, **kwargs)  # type: ignore[arg-type]

    repository = SlowCheckpointRepository()
    service = SessionService(_settings(), repository, SessionTokenStore())
    clinician = AuthUser(DEV_CLINICIAN_ID, "clinician", "Demo Clinician")
    patient = AuthUser(DEV_PATIENT_ID, "patient", "Demo Patient")

    async def run() -> dict:
        protocol = await service.create_protocol(
            clinician,
            CreateProtocolRequest(
                patient_id=DEV_PATIENT_ID, protocol_name="race", parameters=PROTOCOL_PARAMETERS
            ),
        )
        session = await service.create_session(
            patient, CreateSessionRequest(protocol_id=protocol["id"])
        )
        session_id = session["session_id"]
        await service.start_session(
            patient,
            session_id,
            StartSessionRequest(consent_record_id=DEMO_CONSENT_ID, camera_checks_passed=True),
        )
        await service._record_activity(session_id, service._engines[session_id])
        completed = await service.complete_session(patient, session_id, CompleteSessionRequest())
        return completed.model_dump()

    completed = asyncio.run(run())
    assert order == ["checkpoint", "complete"]
    assert completed["status"] == "completed"


def test_patient_protocols_are_readable_by_owner_and_assigned_clinician_only() -> None:
    other_patient = "33333333-3333-4333-8333-333333333333"
    with _client() as client:
        protocol_id = _create_protocol(client)
        url = f"/api/v1/patients/{DEV_PATIENT_ID}/protocols"
        for headers in (PATIENT, CLINICIAN):
            response = client.get(url, headers=headers)
            assert response.status_code == 200
            assert [protocol["id"] for protocol in response.json()] == [protocol_id]
            assert response.json()[0]["parameters"] == PROTOCOL_PARAMETERS
        # Unassigned patient: same 404 as any invisible resource.
        other = f"/api/v1/patients/{other_patient}/protocols"
        assert client.get(other, headers=CLINICIAN).status_code == 404
        assert client.get(other, headers=PATIENT).status_code == 404
        assert client.get(url).status_code == 401


def test_supabase_repository_reuses_one_http_client_per_event_loop() -> None:
    """Performance regression: every PostgREST call opened a new connection."""
    settings = _settings(
        app_env="staging",
        auth_mode="supabase",
        supabase_url="https://supabase.test",
        supabase_service_role_key="unit-test-key",
    )
    repo = SupabaseRepository(
        settings, transport=httpx.MockTransport(lambda request: httpx.Response(200, json=[]))
    )

    async def run() -> tuple[object, object]:
        await repo.get_profile(DEV_PATIENT_ID)
        first = repo._http
        await repo.list_sessions(DEV_PATIENT_ID)
        await repo.clinician_has_patient(DEV_CLINICIAN_ID, DEV_PATIENT_ID)
        second = repo._http
        await repo.aclose()
        return first, second

    first, second = asyncio.run(run())
    assert first is not None and first is second
    # A new event loop gets its own client instead of a closed one.
    asyncio.run(repo.get_profile(DEV_PATIENT_ID))
    assert repo._http is not first
