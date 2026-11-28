"""Patient-to-clinician record sharing: authorization, recipients, viewed state."""

from __future__ import annotations

import asyncio
import json

import httpx
from app.core.auth import DEV_CLINICIAN_ID, DEV_PATIENT_ID
from app.core.config import Settings
from app.main import create_app
from app.services.in_memory_repository import DEMO_CONSENT_ID, InMemoryRepository
from app.services.supabase_repository import SupabaseRepository
from fastapi.testclient import TestClient

PATIENT = {"Authorization": "Bearer demo-patient-token"}
CLINICIAN = {"Authorization": "Bearer demo-clinician-token"}
PARAMETERS = {
    "rest_min_deg": 70,
    "rest_max_deg": 80,
    "target_min_deg": 110,
    "target_max_deg": 125,
    "target_reps": 8,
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
        "session_sweep_interval_seconds": 0,
    }
    values.update(overrides)
    return Settings(**values)


def _session(client: TestClient, *, complete: bool = True) -> str:
    protocol_id = client.post(
        "/api/v1/protocols",
        headers=CLINICIAN,
        json={"patient_id": DEV_PATIENT_ID, "protocol_name": "share", "parameters": PARAMETERS},
    ).json()["id"]
    session_id = client.post(
        "/api/v1/sessions", headers=PATIENT, json={"protocol_id": protocol_id}
    ).json()["session_id"]
    client.post(
        f"/api/v1/sessions/{session_id}/start",
        headers=PATIENT,
        json={"consent_record_id": DEMO_CONSENT_ID, "camera_checks_passed": True},
    )
    if complete:
        client.post(f"/api/v1/sessions/{session_id}/complete", headers=PATIENT, json={})
    return session_id


def test_patient_shares_a_completed_session_with_the_assigned_clinician() -> None:
    with TestClient(create_app(_settings(), repository=InMemoryRepository())) as client:
        session_id = _session(client)
        shared = client.post(f"/api/v1/sessions/{session_id}/share", headers=PATIENT)
        assert shared.status_code == 200
        body = shared.json()
        assert body["shared_with"] == [
            {"clinician_id": DEV_CLINICIAN_ID, "display_name": "Demo Clinician"}
        ]
        assert body["persisted"] is False

        inbox = client.get("/api/v1/clinicians/me/shared-records", headers=CLINICIAN).json()
        assert inbox["unviewed_count"] == 1
        [record] = inbox["records"]
        assert record["session_id"] == session_id
        assert record["patient_display_name"] == "Demo Patient"
        assert record["session_status"] == "completed"
        assert record["session_started_at"] and record["viewed_at"] is None

        viewed = client.post(f"/api/v1/sessions/{session_id}/share/viewed", headers=CLINICIAN)
        assert viewed.json() == {"session_id": session_id, "viewed": True}
        again = client.get("/api/v1/clinicians/me/shared-records", headers=CLINICIAN).json()
        assert again["unviewed_count"] == 0 and again["records"][0]["viewed_at"]

        # Re-sharing refreshes it as new and does not duplicate it.
        client.post(f"/api/v1/sessions/{session_id}/share", headers=PATIENT)
        resent = client.get("/api/v1/clinicians/me/shared-records", headers=CLINICIAN).json()
        assert len(resent["records"]) == 1 and resent["unviewed_count"] == 1


def test_sharing_is_owner_only_and_needs_a_completed_session() -> None:
    with TestClient(create_app(_settings(), repository=InMemoryRepository())) as client:
        active = _session(client, complete=False)
        assert client.post(f"/api/v1/sessions/{active}/share", headers=PATIENT).status_code == 409
        done = _session(client)
        assert client.post(f"/api/v1/sessions/{done}/share", headers=CLINICIAN).status_code == 403
        assert client.post(f"/api/v1/sessions/{done}/share").status_code == 401
        unknown = "11111111-1111-4111-8111-111111111111"
        assert client.post(f"/api/v1/sessions/{unknown}/share", headers=PATIENT).status_code == 404
        assert (
            client.get("/api/v1/clinicians/me/shared-records", headers=PATIENT).status_code == 403
        )
        assert (
            client.post(f"/api/v1/sessions/{done}/share/viewed", headers=PATIENT).status_code == 403
        )


def test_no_assigned_clinician_means_nothing_to_share_with() -> None:
    class Unassigned(InMemoryRepository):
        async def list_patient_clinicians(self, patient_id: str) -> list:
            return []

    with TestClient(create_app(_settings(), repository=Unassigned())) as client:
        session_id = _session(client)
        response = client.post(f"/api/v1/sessions/{session_id}/share", headers=PATIENT)
        assert response.status_code == 409
        assert "No assigned clinician" in response.json()["detail"]


def test_revoked_assignment_hides_earlier_shares() -> None:
    repository = InMemoryRepository()
    with TestClient(create_app(_settings(), repository=repository)) as client:
        session_id = _session(client)
        client.post(f"/api/v1/sessions/{session_id}/share", headers=PATIENT)

        async def no_patients(clinician_id: str) -> list:
            return []

        repository.list_clinician_patients = no_patients  # type: ignore[method-assign]
        inbox = client.get("/api/v1/clinicians/me/shared-records", headers=CLINICIAN).json()
        assert inbox["records"] == [] and inbox["unviewed_count"] == 0


def test_supabase_share_writes_are_scoped_upserts() -> None:
    settings = _settings(
        app_env="staging",
        auth_mode="supabase",
        supabase_url="https://supabase.test",
        supabase_service_role_key="unit-test-key",
    )
    calls: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(request)
        path = request.url.path
        if path.endswith("/clinician_patient_links"):
            return httpx.Response(200, json=[{"clinician_id": DEV_CLINICIAN_ID}])
        if path.endswith("/profiles"):
            return httpx.Response(200, json=[{"id": DEV_CLINICIAN_ID, "display_name": "C"}])
        return httpx.Response(200, json=[{"id": "s1", "session_id": "x", "viewed_at": None}])

    repo = SupabaseRepository(settings, transport=httpx.MockTransport(handler))
    assert asyncio.run(repo.list_patient_clinicians(DEV_PATIENT_ID)) == [
        {"clinician_id": DEV_CLINICIAN_ID, "display_name": "C"}
    ]
    links, profiles = calls
    assert links.url.params["status"] == "eq.active"
    assert profiles.url.params["role"] == "eq.clinician"

    calls.clear()
    share = {"session_id": "x", "patient_id": DEV_PATIENT_ID, "clinician_id": DEV_CLINICIAN_ID}
    asyncio.run(repo.share_session([{**share, "shared_at": "2026-11-29T00:00:00+00:00"}]))
    [upsert] = calls
    assert upsert.url.params["on_conflict"] == "session_id,clinician_id"
    assert "merge-duplicates" in upsert.headers["Prefer"]
    assert json.loads(upsert.content)[0]["viewed_at"] is None

    calls.clear()
    asyncio.run(repo.mark_share_viewed("x", DEV_CLINICIAN_ID, "2026-11-29T01:00:00+00:00"))
    [patch] = calls
    assert patch.method == "PATCH" and patch.url.params["viewed_at"] == "is.null"
    assert patch.url.params["clinician_id"] == f"eq.{DEV_CLINICIAN_ID}"
