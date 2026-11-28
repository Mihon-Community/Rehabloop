"""Clinician follow-up overview: authorization, status rules, ordering, validation.

All patients, names and dates here are synthetic.
"""

from __future__ import annotations

import asyncio
import json
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from app.api.v1.follow_up import follow_up_service
from app.core.auth import DEV_CLINICIAN_ID, DEV_PATIENT_ID, AuthUser
from app.core.config import Settings
from app.main import create_app
from app.services.follow_up import FollowUpService, follow_up_entry, follow_up_status
from app.services.in_memory_repository import DEMO_CONSENT_ID, InMemoryRepository
from app.services.nvidia_summary import DISALLOWED_CLAIMS
from fastapi.testclient import TestClient

PATIENT = {"Authorization": "Bearer demo-patient-token"}
CLINICIAN = {"Authorization": "Bearer demo-clinician-token"}
URL = "/api/v1/clinicians/me/follow-up"
NOW = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
PROTOCOL_PARAMETERS = {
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
    }
    values.update(overrides)
    return Settings(**values)


def _patient_id(number: int) -> str:
    return f"00000000-0000-0000-0000-{number:012d}"


class AssignedPatientsRepository(InMemoryRepository):
    """In-memory storage with extra synthetic assignment links for the demo clinician."""

    def __init__(self, links: dict[str, tuple[str, str]]) -> None:
        super().__init__()
        # patient_id -> (display_name, link status)
        self.links = links

    async def clinician_has_patient(self, clinician_id: str, patient_id: str) -> bool:
        if await super().clinician_has_patient(clinician_id, patient_id):
            return True
        link = self.links.get(patient_id)
        return clinician_id == DEV_CLINICIAN_ID and link is not None and link[1] == "active"

    async def list_clinician_patients(self, clinician_id: str) -> list[dict[str, Any]]:
        if clinician_id != DEV_CLINICIAN_ID:
            return []
        return [
            {"patient_id": patient_id, "display_name": name}
            for patient_id, (name, status) in self.links.items()
            if status == "active"
        ]


def _store_protocol(
    repository: InMemoryRepository,
    patient_id: str,
    *,
    approved_at: datetime | None,
    interval: object = None,
    version: int = 1,
    active: bool = True,
    protocol_id: str | None = None,
) -> str:
    parameters: dict[str, Any] = dict(PROTOCOL_PARAMETERS)
    if interval is not None:
        parameters["follow_up_interval_days"] = interval
    protocol_id = protocol_id or f"protocol-{len(repository._protocols) + 1}"
    repository._protocols[protocol_id] = {
        "id": protocol_id,
        "patient_id": patient_id,
        "clinician_id": DEV_CLINICIAN_ID,
        "protocol_name": "Synthetic knee extension",
        "version": version,
        "parameters": parameters,
        "approved_at": approved_at.isoformat() if approved_at is not None else None,
        "active": active,
        "persisted": False,
    }
    return protocol_id


def _store_session(
    repository: InMemoryRepository,
    patient_id: str,
    protocol_id: str,
    *,
    started_at: str | None,
    status: str = "completed",
    quality_flags: list[str] | None = None,
    created_at: datetime = NOW,
) -> str:
    session_id = f"session-{len(repository._sessions) + 1}"
    repository._sessions[session_id] = {
        "session_id": session_id,
        "protocol_id": protocol_id,
        "protocol_version": repository._protocols[protocol_id]["version"],
        "patient_id": patient_id,
        "clinician_id": DEV_CLINICIAN_ID,
        "model_version": "fixture-simulated",
        "keypoint_mapping_version": "synthetic-map",
        "analytics_version": "synthetic-analytics",
        "status": status,
        "metrics": {},
        "quality_flags": quality_flags or ["SIMULATED_INPUT"],
        "raw_video_stored": False,
        "persisted": False,
        "created_at": created_at.isoformat(),
        "started_at": started_at,
        "ended_at": (created_at + timedelta(minutes=5)).isoformat(),
    }
    return session_id


def _client(repository: InMemoryRepository, *, fixed_clock: bool = True) -> TestClient:
    app = create_app(_settings(), repository=repository)
    if fixed_clock:
        app.dependency_overrides[follow_up_service] = lambda: FollowUpService(
            repository, clock=lambda: NOW
        )
    return TestClient(app)


def _by_name(body: dict[str, Any]) -> dict[str, dict[str, Any]]:
    return {patient["display_name"]: patient for patient in body["patients"]}


def _mixed_repository() -> AssignedPatientsRepository:
    """One synthetic patient per status rule, named out of status order."""
    names = ["Alpha", "Bravo", "Charlie", "Delta", "Echo", "Foxtrot", "Golf"]
    links = {_patient_id(10 + i): (f"Synthetic {name}", "active") for i, name in enumerate(names)}
    repository = AssignedPatientsRepository(links)
    alpha, bravo, charlie, delta, echo, foxtrot, golf = links

    # Alpha: interval set, never recorded, approved long ago -> overdue.
    _store_protocol(repository, alpha, approved_at=NOW - timedelta(days=30), interval=7)
    # Bravo: no protocol and no sessions -> no_sessions_recorded.
    # Charlie: sessions but no interval -> no_interval_set, nothing flagged.
    protocol = _store_protocol(repository, charlie, approved_at=NOW - timedelta(days=90))
    _store_session(
        repository, charlie, protocol, started_at=(NOW - timedelta(days=40)).isoformat()
    )
    # Delta: interval set, last session longer ago than the interval -> overdue.
    protocol = _store_protocol(repository, delta, approved_at=NOW - timedelta(days=60), interval=7)
    _store_session(repository, delta, protocol, started_at=(NOW - timedelta(days=10)).isoformat())
    # Echo: interval set, never recorded, approved within the interval.
    _store_protocol(repository, echo, approved_at=NOW - timedelta(days=2), interval=7)
    # Foxtrot: recorded within the interval.
    protocol = _store_protocol(
        repository, foxtrot, approved_at=NOW - timedelta(days=60), interval=14
    )
    _store_session(
        repository, foxtrot, protocol, started_at=(NOW - timedelta(days=3)).isoformat()
    )
    # Golf: 7 days 23 hours ago with a 7-day interval is 7 whole days: not "more than".
    protocol = _store_protocol(repository, golf, approved_at=NOW - timedelta(days=60), interval=7)
    _store_session(
        repository, golf, protocol, started_at=(NOW - timedelta(days=7, hours=23)).isoformat()
    )
    return repository


def test_overview_requires_an_authenticated_clinician() -> None:
    with _client(_mixed_repository()) as client:
        unauthenticated = client.get(URL)
        assert unauthenticated.status_code == 401
        assert unauthenticated.json()["code"] == "UNAUTHENTICATED"
        forbidden = client.get(URL, headers=PATIENT)
        assert forbidden.status_code == 403
        assert forbidden.json() == {"detail": "Clinician role required", "code": "FORBIDDEN"}


def test_service_rejects_non_clinician_roles() -> None:
    service = FollowUpService(InMemoryRepository(), clock=lambda: NOW)
    for role in ("patient", "admin"):
        user = AuthUser(DEV_CLINICIAN_ID, role, "Synthetic user")  # type: ignore[arg-type]
        with pytest.raises(Exception) as excinfo:
            asyncio.run(service.overview(user))
        assert getattr(excinfo.value, "status_code", None) == 403


def test_overview_lists_only_active_assignments_and_ignores_query_ids() -> None:
    active, inactive, unassigned = _patient_id(21), _patient_id(22), _patient_id(23)
    repository = AssignedPatientsRepository(
        {active: ("Synthetic Active", "active"), inactive: ("Synthetic Ended", "inactive")}
    )
    for patient_id in (active, inactive, unassigned):
        protocol = _store_protocol(repository, patient_id, approved_at=NOW, interval=7)
        _store_session(repository, patient_id, protocol, started_at=NOW.isoformat())
    with _client(repository) as client:
        response = client.get(URL, headers=CLINICIAN, params={"patient_id": unassigned})
    assert response.status_code == 200
    body = response.json()
    assert body["clinician_id"] == DEV_CLINICIAN_ID
    assert body["persisted"] is False
    assert [patient["patient_id"] for patient in body["patients"]] == [active]


def test_each_status_rule_and_sort_order() -> None:
    with _client(_mixed_repository()) as client:
        response = client.get(URL, headers=CLINICIAN)
    assert response.status_code == 200
    body = response.json()
    assert body["generated_at"] == NOW.isoformat()
    assert [(p["display_name"], p["follow_up_status"]) for p in body["patients"]] == [
        ("Synthetic Alpha", "overdue"),
        ("Synthetic Delta", "overdue"),
        ("Synthetic Bravo", "no_sessions_recorded"),
        ("Synthetic Echo", "no_sessions_recorded"),
        ("Synthetic Charlie", "no_interval_set"),
        ("Synthetic Foxtrot", "within_interval"),
        ("Synthetic Golf", "within_interval"),
    ]
    patients = _by_name(body)

    alpha = patients["Synthetic Alpha"]
    assert alpha["completed_session_count"] == 0
    assert alpha["last_completed_session"] is None
    assert alpha["days_since_last_session"] is None
    assert alpha["active_protocol"]["follow_up_interval_days"] == 7

    bravo = patients["Synthetic Bravo"]
    assert bravo["active_protocol"] is None
    assert bravo["completed_session_count"] == 0

    charlie = patients["Synthetic Charlie"]
    assert charlie["days_since_last_session"] == 40
    assert charlie["active_protocol"]["follow_up_interval_days"] is None

    delta = patients["Synthetic Delta"]
    assert delta["days_since_last_session"] == 10
    assert delta["completed_session_count"] == 1
    assert delta["last_completed_session"]["quality_flags"] == ["SIMULATED_INPUT"]
    assert delta["active_protocol"]["version"] == 1
    assert delta["active_protocol"]["protocol_name"] == "Synthetic knee extension"

    assert patients["Synthetic Golf"]["days_since_last_session"] == 7


def test_days_since_last_session_uses_the_latest_started_at() -> None:
    patient_id = _patient_id(31)
    repository = AssignedPatientsRepository({patient_id: ("Synthetic Patient", "active")})
    protocol = _store_protocol(
        repository, patient_id, approved_at=NOW - timedelta(days=90), interval=30
    )
    # Created most recently but started earliest: creation order must not matter.
    _store_session(
        repository,
        patient_id,
        protocol,
        started_at=(NOW - timedelta(days=20)).isoformat(),
        created_at=NOW,
    )
    # PostgREST-style "Z" timestamp; this is the latest start.
    latest = _store_session(
        repository,
        patient_id,
        protocol,
        started_at="2026-06-10T08:30:00Z",
        created_at=NOW - timedelta(days=40),
        quality_flags=["SIMULATED_INPUT", "TEMPORAL_GAP"],
    )
    # Not completed, or undated: never counted, even when more recent.
    _store_session(repository, patient_id, protocol, started_at=NOW.isoformat(), status="active")
    _store_session(repository, patient_id, protocol, started_at=NOW.isoformat(), status="aborted")
    _store_session(repository, patient_id, protocol, started_at=None)
    with _client(repository) as client:
        patient = client.get(URL, headers=CLINICIAN).json()["patients"][0]
    assert patient["completed_session_count"] == 2
    assert patient["last_completed_session"] == {
        "session_id": latest,
        "started_at": "2026-06-10T08:30:00Z",
        "protocol_id": protocol,
        "protocol_version": 1,
        "quality_flags": ["SIMULATED_INPUT", "TEMPORAL_GAP"],
    }
    # 2026-06-10T08:30Z to 2026-06-15T12:00Z is 5 days 3.5 hours.
    assert patient["days_since_last_session"] == 5
    assert patient["follow_up_status"] == "within_interval"


def test_most_recently_approved_active_protocol_is_used() -> None:
    patient_id = _patient_id(41)
    repository = AssignedPatientsRepository({patient_id: ("Synthetic Patient", "active")})
    older = _store_protocol(
        repository, patient_id, approved_at=NOW - timedelta(days=50), interval=7
    )
    newer = _store_protocol(repository, patient_id, approved_at=NOW - timedelta(days=5))
    # An inactive, later-approved version is never selected.
    _store_protocol(
        repository, patient_id, approved_at=NOW - timedelta(days=1), interval=1, active=False
    )
    _store_session(repository, patient_id, older, started_at=(NOW - timedelta(days=20)).isoformat())
    with _client(repository) as client:
        patient = client.get(URL, headers=CLINICIAN).json()["patients"][0]
    assert patient["active_protocol"]["protocol_id"] == newer
    assert patient["active_protocol"]["follow_up_interval_days"] is None
    # The older protocol's interval does not apply once a newer one is approved.
    assert patient["follow_up_status"] == "no_interval_set"


def test_status_rules_directly() -> None:
    def status(interval: int | None, last: int | None, approval: int | None) -> str:
        return follow_up_status(
            interval_days=interval, days_since_last_session=last, days_since_approval=approval
        )

    assert status(None, None, None) == "no_sessions_recorded"
    assert status(None, None, 400) == "no_sessions_recorded"
    assert status(7, None, 7) == "no_sessions_recorded"
    assert status(7, None, 8) == "overdue"
    # No approval time to measure from: never flagged.
    assert status(7, None, None) == "no_sessions_recorded"
    assert status(None, 400, 400) == "no_interval_set"
    assert status(7, 7, 400) == "within_interval"
    assert status(7, 8, 0) == "overdue"


def test_invalid_stored_interval_is_reported_as_unset_and_never_flags() -> None:
    patient_id = _patient_id(51)
    for stored in (True, 0, 366, 7.5, "7"):
        repository = InMemoryRepository()
        protocol = _store_protocol(
            repository, patient_id, approved_at=NOW - timedelta(days=400), interval=stored
        )
        _store_session(
            repository, patient_id, protocol, started_at=(NOW - timedelta(days=400)).isoformat()
        )
        entry = follow_up_entry(
            patient_id,
            "Synthetic Patient",
            asyncio.run(repository.list_sessions(patient_id)),
            asyncio.run(repository.list_protocols(patient_id)),
            NOW,
        )
        assert entry.active_protocol is not None
        assert entry.active_protocol.follow_up_interval_days is None
        assert entry.follow_up_status == "no_interval_set"


def test_future_start_time_counts_as_zero_days() -> None:
    patient_id = _patient_id(61)
    repository = InMemoryRepository()
    protocol = _store_protocol(repository, patient_id, approved_at=NOW, interval=7)
    _store_session(
        repository, patient_id, protocol, started_at=(NOW + timedelta(hours=2)).isoformat()
    )
    entry = follow_up_entry(
        patient_id,
        None,
        asyncio.run(repository.list_sessions(patient_id)),
        asyncio.run(repository.list_protocols(patient_id)),
        NOW,
    )
    assert entry.days_since_last_session == 0
    assert entry.follow_up_status == "within_interval"


def test_unnamed_patients_sort_after_named_ones_within_a_group() -> None:
    named, unnamed = _patient_id(71), _patient_id(72)
    repository = AssignedPatientsRepository(
        {unnamed: (None, "active"), named: ("Synthetic Zulu", "active")}  # type: ignore[dict-item]
    )
    with _client(repository) as client:
        patients = client.get(URL, headers=CLINICIAN).json()["patients"]
    assert [patient["patient_id"] for patient in patients] == [named, unnamed]


def test_patient_reads_run_concurrently_within_the_limit() -> None:
    links = {_patient_id(80 + i): (f"Synthetic {i}", "active") for i in range(5)}

    class CountingRepository(AssignedPatientsRepository):
        in_flight = 0
        peak = 0

        async def list_sessions(self, patient_id: str) -> list[dict[str, Any]]:
            type(self).in_flight += 1
            type(self).peak = max(type(self).peak, type(self).in_flight)
            await asyncio.sleep(0.01)
            type(self).in_flight -= 1
            return await super().list_sessions(patient_id)

    repository = CountingRepository(links)
    service = FollowUpService(repository, clock=lambda: NOW, max_concurrent_patients=2)
    user = AuthUser(DEV_CLINICIAN_ID, "clinician", "Demo Clinician")
    body = asyncio.run(service.overview(user))
    assert len(body.patients) == 5
    assert CountingRepository.peak == 2


def test_overview_text_contains_no_disallowed_claims() -> None:
    with _client(_mixed_repository()) as client:
        body = client.get(URL, headers=CLINICIAN).json()
    assert DISALLOWED_CLAIMS.search(json.dumps(body)) is None


@pytest.mark.parametrize("interval", [True, False, 0, 366, -1, 7.5, 7.0, "7", None, [7]])
def test_protocol_rejects_invalid_follow_up_interval(interval: object) -> None:
    with _client(InMemoryRepository(), fixed_clock=False) as client:
        response = client.post(
            "/api/v1/protocols",
            headers=CLINICIAN,
            json={
                "patient_id": DEV_PATIENT_ID,
                "protocol_name": "Synthetic knee extension",
                "parameters": {**PROTOCOL_PARAMETERS, "follow_up_interval_days": interval},
            },
        )
    assert response.status_code == 422
    assert response.json()["detail"] == "Invalid clinician protocol parameters"


@pytest.mark.parametrize("interval", [1, 7, 365])
def test_protocol_accepts_integer_follow_up_interval(interval: int) -> None:
    with _client(InMemoryRepository(), fixed_clock=False) as client:
        response = client.post(
            "/api/v1/protocols",
            headers=CLINICIAN,
            json={
                "patient_id": DEV_PATIENT_ID,
                "protocol_name": "Synthetic knee extension",
                "parameters": {**PROTOCOL_PARAMETERS, "follow_up_interval_days": interval},
            },
        )
    assert response.status_code == 200
    assert response.json()["parameters"]["follow_up_interval_days"] == interval


def test_protocol_update_validates_follow_up_interval() -> None:
    with _client(InMemoryRepository(), fixed_clock=False) as client:
        created = client.post(
            "/api/v1/protocols",
            headers=CLINICIAN,
            json={
                "patient_id": DEV_PATIENT_ID,
                "protocol_name": "Synthetic knee extension",
                "parameters": PROTOCOL_PARAMETERS,
            },
        )
        assert created.status_code == 200
        assert "follow_up_interval_days" not in created.json()["parameters"]
        url = f"/api/v1/protocols/{created.json()['id']}"
        rejected = client.patch(
            url,
            headers=CLINICIAN,
            json={"parameters": {**PROTOCOL_PARAMETERS, "follow_up_interval_days": 0}},
        )
        assert rejected.status_code == 422
        accepted = client.patch(
            url,
            headers=CLINICIAN,
            json={"parameters": {**PROTOCOL_PARAMETERS, "follow_up_interval_days": 14}},
        )
        assert accepted.status_code == 200
        assert accepted.json()["version"] == 2


def test_overview_reflects_the_real_protocol_and_session_flow() -> None:
    """End to end over HTTP with the real clock and the stock in-memory repository."""
    with _client(InMemoryRepository(), fixed_clock=False) as client:
        before = client.get(URL, headers=CLINICIAN).json()
        assert before["patients"] == [
            {
                "patient_id": DEV_PATIENT_ID,
                "display_name": "Demo Patient",
                "completed_session_count": 0,
                "last_completed_session": None,
                "days_since_last_session": None,
                "active_protocol": None,
                "follow_up_status": "no_sessions_recorded",
            }
        ]
        protocol = client.post(
            "/api/v1/protocols",
            headers=CLINICIAN,
            json={
                "patient_id": DEV_PATIENT_ID,
                "protocol_name": "Synthetic knee extension",
                "parameters": {**PROTOCOL_PARAMETERS, "follow_up_interval_days": 7},
            },
        ).json()
        pending = client.get(URL, headers=CLINICIAN).json()["patients"][0]
        assert pending["follow_up_status"] == "no_sessions_recorded"
        assert pending["active_protocol"] == {
            "protocol_id": protocol["id"],
            "protocol_name": "Synthetic knee extension",
            "version": 1,
            "approved_at": protocol["approved_at"],
            "follow_up_interval_days": 7,
        }

        session_id = client.post(
            "/api/v1/sessions", headers=PATIENT, json={"protocol_id": protocol["id"]}
        ).json()["session_id"]
        started = client.post(
            f"/api/v1/sessions/{session_id}/start",
            headers=PATIENT,
            json={"consent_record_id": DEMO_CONSENT_ID, "camera_checks_passed": True},
        ).json()
        completed = client.post(f"/api/v1/sessions/{session_id}/complete", headers=PATIENT, json={})
        assert completed.status_code == 200

        after = client.get(URL, headers=CLINICIAN).json()["patients"][0]
        assert after["follow_up_status"] == "within_interval"
        assert after["completed_session_count"] == 1
        assert after["days_since_last_session"] == 0
        assert after["last_completed_session"]["session_id"] == session_id
        assert after["last_completed_session"]["started_at"] == started["started_at"]
        assert after["last_completed_session"]["quality_flags"] == completed.json()["quality_flags"]
