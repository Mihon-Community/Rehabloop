"""Review-record and rep-event routes: authorization, stored values, safety."""

from __future__ import annotations

import asyncio
import re
import time
from typing import Any
from uuid import uuid4

import httpx
from app.core.auth import DEV_CLINICIAN_ID, DEV_PATIENT_ID
from app.core.config import Settings
from app.main import create_app
from app.services.in_memory_repository import InMemoryRepository
from app.services.nvidia_summary import (
    ANGLE_NOTE,
    CLINICIAN_REVIEW_NOTE,
    DISALLOWED_CLAIMS,
    FLAG_NOTES,
    NON_CLINICAL_DISCLAIMER,
)
from app.services.review_record import MEASURES
from app.services.supabase_repository import SupabaseRepository
from fastapi.testclient import TestClient

from tests.test_stream_api import _create_and_start, _fixture_frames, _make_client

PATIENT = {"Authorization": "Bearer demo-patient-token"}
CLINICIAN = {"Authorization": "Bearer demo-clinician-token"}
PARAMETERS = {
    "rest_min_deg": 70,
    "rest_max_deg": 80,
    "target_min_deg": 110,
    "target_max_deg": 125,
    "target_reps": 8,
}
IDENTITY = {
    "protocol_version": 1,
    "model_version": "fixture-simulated",
    "keypoint_mapping_version": "map-1",
    "analytics_version": "engine-1",
}
METRICS = {
    "completed_reps": 6,
    "target_reps": 8,
    "projected_knee_angle_min_deg": 71.2,
    "projected_knee_angle_max_deg": 118.4,
    "projected_range_deg": 47.2,
    "target_range_hit_count": 6,
    "usable_frame_pct": 92.5,
    "median_rep_duration_seconds": 2.4,
    "session_duration_seconds": 31.0,
}
PREVIOUS_METRICS = {
    "completed_reps": 3,
    "target_reps": 8,
    "projected_knee_angle_min_deg": 72.5,
    "projected_knee_angle_max_deg": 111.0,
    "projected_range_deg": 38.5,
    "target_range_hit_count": 3,
    "usable_frame_pct": 64.0,
    "median_rep_duration_seconds": None,
    "session_duration_seconds": 28.5,
}
# Wording the record must never use, beyond DISALLOWED_CLAIMS itself.
EXTRA_DISALLOWED = re.compile(r"\b(?:progress\w*|risk\w*|healing|healed|deteriorat\w*)\b", re.I)


def _settings() -> Settings:
    return Settings(
        app_env="local",
        auth_mode="dev",
        vision_mode="fixture",
        supabase_url="",
        supabase_service_role_key="",
        nvidia_api_key="",
        nvidia_model_id="",
    )


def _app() -> tuple[TestClient, InMemoryRepository]:
    repository = InMemoryRepository()
    return TestClient(create_app(_settings(), repository=repository)), repository


def _protocol(client: TestClient, name: str = "Seated knee extension") -> str:
    response = client.post(
        "/api/v1/protocols",
        headers=CLINICIAN,
        json={"patient_id": DEV_PATIENT_ID, "protocol_name": name, "parameters": PARAMETERS},
    )
    assert response.status_code == 200
    return response.json()["id"]


def _seed(
    repository: InMemoryRepository,
    protocol_id: str,
    *,
    started_at: str | None,
    metrics: dict[str, Any],
    flags: list[str] | None = None,
    status: str = "completed",
    rep_events: list[dict[str, Any]] | None = None,
    **overrides: Any,
) -> str:
    session_id = str(uuid4())
    asyncio.run(
        repository.create_session(
            {
                **IDENTITY,
                "session_id": session_id,
                "protocol_id": protocol_id,
                "patient_id": DEV_PATIENT_ID,
                "clinician_id": DEV_CLINICIAN_ID,
                "status": status,
                "metrics": metrics,
                "quality_flags": flags if flags is not None else ["CAMERA_SIDE_VIEW_ASSUMED"],
                "raw_video_stored": False,
                "persisted": False,
                "started_at": started_at,
                "ended_at": None if started_at is None else started_at.replace("T10", "T11"),
                **overrides,
            }
        )
    )
    repository._rep_events[session_id] = list(rep_events or [])
    return session_id


def _strings(value: Any) -> list[str]:
    if isinstance(value, str):
        return [value]
    if isinstance(value, dict):
        return [text for item in value.values() for text in _strings(item)]
    if isinstance(value, list):
        return [text for item in value for text in _strings(item)]
    return []


def _assert_non_clinical(*texts: str) -> None:
    for text in texts:
        assert DISALLOWED_CLAIMS.search(text) is None, text
        assert EXTRA_DISALLOWED.search(text) is None, text


def test_streamed_session_rep_events_and_record_match_stored_values() -> None:
    data, vision = _fixture_frames()
    with _make_client(vision) as client:
        session_id, token = _create_and_start(client)
        # Before completion nothing is stored: an empty list, not an error.
        early = client.get(f"/api/v1/sessions/{session_id}/rep-events", headers=PATIENT)
        assert early.status_code == 200
        assert early.json()["rep_events"] == [] and early.json()["session_status"] == "active"

        with client.websocket_connect(
            f"/api/v1/sessions/{session_id}/stream?token={token}"
        ) as websocket:
            for source in data["frames"]:
                websocket.send_json(
                    {
                        "type": "frame",
                        "session_id": session_id,
                        "sequence": source["sequence"],
                        "timestamp_ms": source["timestamp_ms"],
                        "image_b64": "c3ludGhldGlj",
                    }
                )
                event = websocket.receive_json()
                while event["type"] == "voice_cue":
                    # voice_cue is additive and may interleave with measurements
                    event = websocket.receive_json()
                assert event["type"] == "measurement"
                time.sleep(0.02)
        completed = client.post(f"/api/v1/sessions/{session_id}/complete", headers=PATIENT, json={})
        assert completed.status_code == 200

        response = client.get(f"/api/v1/sessions/{session_id}/rep-events", headers=CLINICIAN)
        assert response.status_code == 200
        assert response.headers["cache-control"] == "no-store"
        body = response.json()
        assert body["session_id"] == session_id and body["session_status"] == "completed"
        assert body["simulated"] is True and body["persisted"] is False
        stored = client.app.state.repository.rep_events_for(session_id)  # type: ignore[attr-defined]
        assert [event["rep_index"] for event in body["rep_events"]] == list(range(1, 9))
        assert body["rep_events"] == [
            {
                "rep_index": row["rep_index"],
                "start_ms": row["start_ms"],
                "end_ms": row["end_ms"],
                "projected_angle_min_deg": row["min_angle_deg"],
                "projected_angle_max_deg": row["max_angle_deg"],
            }
            for row in stored
        ]
        assert all(event["end_ms"] > event["start_ms"] for event in body["rep_events"])

        record = client.get(f"/api/v1/sessions/{session_id}/review-record", headers=PATIENT)
        assert record.status_code == 200
        record_body = record.json()
        assert record_body["rep_count_stored"] == 8
        assert record_body["context"]["simulated"] is True
        session = client.get(f"/api/v1/sessions/{session_id}", headers=PATIENT).json()
        for row in record_body["measures"]:
            assert row["current"]["value"] == session["metrics"].get(row["key"])

        # The record and the summary report show the same values.
        summary = client.post(f"/api/v1/sessions/{session_id}/summary", headers=PATIENT, json={})
        observed = " ".join(summary.json()["observed_values"])
        displays = {row["key"]: row["current"]["display"] for row in record_body["measures"]}
        assert f"Repetitions counted: {displays['completed_reps']}." in observed
        assert f"Frames that passed quality checks: {displays['usable_frame_pct']}." in observed
        assert summary.json()["data_quality_note"].startswith(record_body["quality"]["notes"][0])


def test_routes_require_authentication_and_an_authorized_session() -> None:
    client, repository = _app()
    with client:
        protocol_id = _protocol(client)
        mine = _seed(
            repository, protocol_id, started_at="2026-11-20T10:00:00+00:00", metrics=METRICS
        )
        other_patient = _seed(
            repository,
            protocol_id,
            started_at="2026-11-20T10:00:00+00:00",
            metrics=METRICS,
            patient_id=str(uuid4()),
        )
        for path in ("rep-events", "review-record"):
            assert client.get(f"/api/v1/sessions/{mine}/{path}", headers=PATIENT).status_code == 200
            assert (
                client.get(f"/api/v1/sessions/{mine}/{path}", headers=CLINICIAN).status_code == 200
            )
            unauthenticated = client.get(f"/api/v1/sessions/{mine}/{path}")
            assert unauthenticated.status_code == 401
            bad_token = client.get(
                f"/api/v1/sessions/{mine}/{path}", headers={"Authorization": "Bearer nope"}
            )
            assert bad_token.status_code == 401
            for session_id in (str(uuid4()), other_patient):
                for headers in (PATIENT, CLINICIAN):
                    denied = client.get(f"/api/v1/sessions/{session_id}/{path}", headers=headers)
                    assert denied.status_code == 404
                    assert denied.json() == {"detail": "Session not found", "code": "NOT_FOUND"}
            markdown = client.get(
                f"/api/v1/sessions/{other_patient}/review-record?format=markdown", headers=PATIENT
            )
            assert markdown.status_code == 404


def test_review_record_requires_a_completed_session() -> None:
    client, repository = _app()
    with client:
        protocol_id = _protocol(client)
        for status in ("draft", "active", "paused", "aborted"):
            session_id = _seed(
                repository,
                protocol_id,
                started_at="2026-11-20T10:00:00+00:00",
                metrics=METRICS,
                status=status,
                # Even if rows existed, they are only read for completed sessions.
                rep_events=[{"rep_index": 1, "start_ms": 0, "end_ms": 900, "valid": True}],
            )
            response = client.get(f"/api/v1/sessions/{session_id}/review-record", headers=PATIENT)
            assert response.status_code == 409
            assert response.json()["code"] == "INVALID_STATE"
            markdown = client.get(
                f"/api/v1/sessions/{session_id}/review-record?format=markdown", headers=PATIENT
            )
            assert markdown.status_code == 409
            events = client.get(f"/api/v1/sessions/{session_id}/rep-events", headers=PATIENT)
            assert events.status_code == 200
            assert events.json()["rep_events"] == []
            assert events.json()["session_status"] == status


def test_record_without_previous_session_lists_current_stored_values_only() -> None:
    client, repository = _app()
    with client:
        protocol_id = _protocol(client)
        session_id = _seed(
            repository,
            protocol_id,
            started_at="2026-11-20T10:00:00+00:00",
            metrics=METRICS,
            rep_events=[
                {
                    "rep_index": 2,
                    "start_ms": 3000,
                    "end_ms": 5100,
                    "min_angle_deg": 71.24,
                    "max_angle_deg": 118.36,
                    "valid": True,
                },
                {
                    "rep_index": 1,
                    "start_ms": 400,
                    "end_ms": 2600,
                    "min_angle_deg": 72.0,
                    "max_angle_deg": 117.9,
                    "valid": True,
                },
                {
                    "rep_index": 3,
                    "start_ms": 5200,
                    "end_ms": 5300,
                    "min_angle_deg": 80.0,
                    "max_angle_deg": 90.0,
                    "valid": False,
                },
            ],
        )
        response = client.get(f"/api/v1/sessions/{session_id}/review-record", headers=CLINICIAN)
        assert response.status_code == 200
        body = response.json()
        assert body["schema_version"] == "rehabloop-review-record-1.0"
        assert body["previous"] is None
        assert body["context"] == {
            "session_id": session_id,
            "patient_id": DEV_PATIENT_ID,
            "protocol": {"id": protocol_id, "name": "Seated knee extension", "version": 1},
            "current_started_at": "2026-11-20T10:00:00+00:00",
            "current_ended_at": "2026-11-20T11:00:00+00:00",
            "persisted": False,
            "simulated": True,
            **{key: IDENTITY[key] for key in IDENTITY if key != "protocol_version"},
        }
        assert [row["key"] for row in body["measures"]] == [m.key for m in MEASURES]
        for row in body["measures"]:
            assert row["current"]["value"] == METRICS[row["key"]]
            assert row["previous"] is None
            assert row["unit"] and row["label"] and row["note"]
        displays = {row["key"]: row["current"]["display"] for row in body["measures"]}
        assert displays == {
            "completed_reps": "6 of 8 target",
            "target_reps": "8",
            "projected_knee_angle_min_deg": "71.2 degrees",
            "projected_knee_angle_max_deg": "118.4 degrees",
            "usable_frame_pct": "92.5%",
            "median_rep_duration_seconds": "2.4 seconds",
            "session_duration_seconds": "31 seconds",
        }
        # No computed difference, range or rate anywhere in the record.
        assert "projected_range_deg" not in {row["key"] for row in body["measures"]}
        assert body["quality"] == {
            "usable_frame_pct": 92.5,
            "notes": [
                "92.5% of sampled frames passed the landmark quality checks.",
                "The measurements assume a side-on camera view.",
                ANGLE_NOTE,
            ],
            "flags": ["CAMERA_SIDE_VIEW_ASSUMED"],
        }
        # Invalid stored rows are not counted repetitions.
        assert body["rep_count_stored"] == 2
        assert body["review_context"]["clinician_review_note"] == CLINICIAN_REVIEW_NOTE
        assert body["review_context"]["disclaimer"] == NON_CLINICAL_DISCLAIMER
        assert "full clinical context" in body["review_context"]["statement"]
        assert "only this video's values" in body["review_context"]["comparison_note"]

        events = client.get(f"/api/v1/sessions/{session_id}/rep-events", headers=PATIENT).json()
        assert events["rep_events"] == [
            {
                "rep_index": 1,
                "start_ms": 400,
                "end_ms": 2600,
                "projected_angle_min_deg": 72.0,
                "projected_angle_max_deg": 117.9,
            },
            {
                "rep_index": 2,
                "start_ms": 3000,
                "end_ms": 5100,
                "projected_angle_min_deg": 71.2,
                "projected_angle_max_deg": 118.4,
            },
        ]


def test_record_with_previous_session_uses_backend_selection_and_stored_values() -> None:
    client, repository = _app()
    with client:
        protocol_id = _protocol(client)
        previous_id = _seed(
            repository,
            protocol_id,
            started_at="2026-11-13T10:00:00+00:00",
            metrics=PREVIOUS_METRICS,
            flags=["CAMERA_SIDE_VIEW_ASSUMED", "TEMPORAL_GAP"],
        )
        # Not comparable: different measurement version, or later than current.
        _seed(
            repository,
            protocol_id,
            started_at="2026-11-18T10:00:00+00:00",
            metrics=METRICS,
            analytics_version="engine-2",
        )
        later_id = _seed(
            repository, protocol_id, started_at="2026-11-27T10:00:00+00:00", metrics=METRICS
        )
        current_id = _seed(
            repository, protocol_id, started_at="2026-11-20T10:00:00+00:00", metrics=METRICS
        )
        # A client cannot pick the comparison session.
        response = client.get(
            f"/api/v1/sessions/{current_id}/review-record?previous_session_id={later_id}",
            headers=PATIENT,
        )
        assert response.status_code == 200
        body = response.json()
        assert body["previous"] == {
            "session_id": previous_id,
            "started_at": "2026-11-13T10:00:00+00:00",
            "ended_at": "2026-11-13T11:00:00+00:00",
            "quality_flags": ["CAMERA_SIDE_VIEW_ASSUMED", "TEMPORAL_GAP"],
            "quality_notes": [
                "64% of sampled frames passed the landmark quality checks.",
                next(note for codes, note in FLAG_NOTES if "TEMPORAL_GAP" in codes),
                "The measurements assume a side-on camera view.",
                "No value was recorded for: Median time per repetition.",
                ANGLE_NOTE,
            ],
        }
        for row in body["measures"]:
            assert row["current"]["value"] == METRICS[row["key"]]
            assert row["previous"]["value"] == PREVIOUS_METRICS[row["key"]]
        previous = {row["key"]: row["previous"]["display"] for row in body["measures"]}
        assert previous["completed_reps"] == "3 of 8 target"
        assert previous["projected_knee_angle_max_deg"] == "111 degrees"
        assert previous["median_rep_duration_seconds"] == "not available"
        assert "recorded video-session comparison" in body["review_context"]["statement"]
        assert "latest earlier completed session" in body["review_context"]["comparison_note"]

        # The earliest session has nothing earlier to compare against.
        first = client.get(f"/api/v1/sessions/{previous_id}/review-record", headers=PATIENT)
        assert first.json()["previous"] is None


def test_markdown_record_is_a_printable_dated_table() -> None:
    client, repository = _app()
    with client:
        protocol_id = _protocol(client, name="Seated knee extension | left *side*")
        previous_id = _seed(
            repository,
            protocol_id,
            started_at="2026-11-13T10:00:00Z",
            metrics=PREVIOUS_METRICS,
        )
        current_id = _seed(
            repository,
            protocol_id,
            started_at="2026-11-20T23:30:00-02:00",
            metrics={**METRICS, "projected_knee_angle_min_deg": None},
            flags=["SIMULATED_INPUT", "LANDMARK_CONFIDENCE_LOW"],
        )
        response = client.get(
            f"/api/v1/sessions/{current_id}/review-record?format=markdown", headers=CLINICIAN
        )
        assert response.status_code == 200
        assert response.headers["content-type"].startswith("text/markdown")
        assert response.headers["cache-control"] == "no-store"
        text = response.text
        assert text.startswith("# RehabLoop session measurement record\n")
        # Dates are the UTC calendar date of each video's start time.
        assert (
            "| Measure | Current video (2026-11-21) | Previous video (2026-11-13) | Notes |" in text
        )
        assert "|---|---|---|---|" in text
        assert "| Repetitions counted | 6 of 8 target | 3 of 8 target |" in text
        assert (
            "| Lowest projected knee angle (estimate) | not available (no valid angle "
            "estimates) | 72.5 degrees |" in text
        )
        assert "| Frames that passed quality checks | 92.5% | 64% |" in text
        assert "| Median time per repetition | 2.4 seconds | not available |" in text
        assert f"- Session record ID: {current_id}" in text
        assert f"- Patient record ID: {DEV_PATIENT_ID}" in text
        assert f"(session record ID {previous_id})" in text
        # Clinician-entered text cannot break the Markdown layout.
        assert r"Seated knee extension \| left \*side\* (version 1)" in text
        assert "not saved (local in-memory session only)" in text
        assert "simulated (synthetic test input, not a live camera)" in text
        assert "This session was recorded from synthetic test input" in text
        assert "hip, knee or ankle could not be located reliably" in text
        assert "No value was recorded for: Lowest projected knee angle (estimate)." in text
        assert "## Review context" in text
        assert CLINICIAN_REVIEW_NOTE in text and NON_CLINICAL_DISCLAIMER in text
        # No display names: only the record IDs already in the JSON record.
        assert "Demo Patient" not in text and "Demo Clinician" not in text

        single = client.get(
            f"/api/v1/sessions/{previous_id}/review-record?format=markdown", headers=PATIENT
        ).text
        assert "| Previous video (none) |" in single
        assert "| Repetitions counted | 3 of 8 target | no comparable video |" in single
        assert "- Previous video: none (no comparable earlier session)" in single

        invalid = client.get(
            f"/api/v1/sessions/{current_id}/review-record?format=pdf", headers=PATIENT
        )
        assert invalid.status_code == 422


def test_generated_text_never_matches_the_safety_filter() -> None:
    """Every sentence the record can produce, across all flag notes, missing
    values and both statement variants, stays non-clinical."""
    client, repository = _app()
    every_flag = sorted({code for codes, _ in FLAG_NOTES for code in codes} | {"SOMETHING_NEW"})
    with client:
        protocol_id = _protocol(client)
        earlier = _seed(
            repository,
            protocol_id,
            started_at="2026-11-13T10:00:00+00:00",
            metrics={},
            flags=every_flag,
        )
        current = _seed(
            repository,
            protocol_id,
            started_at="2026-11-20T10:00:00+00:00",
            metrics=METRICS,
            flags=every_flag,
        )
        texts: list[str] = []
        for session_id in (earlier, current):
            url = f"/api/v1/sessions/{session_id}/review-record"
            body = client.get(url, headers=PATIENT).json()
            texts += _strings(body)
            texts.append(client.get(f"{url}?format=markdown", headers=PATIENT).text)
        assert any("Additional quality flags were recorded" in text for text in texts)
        assert any("was not recorded" in text for text in texts)
        _assert_non_clinical(*texts)


def test_unreadable_metrics_are_shown_as_not_available_rather_than_filled() -> None:
    client, repository = _app()
    with client:
        protocol_id = _protocol(client)
        session_id = _seed(
            repository,
            protocol_id,
            started_at="2026-11-20T10:00:00+00:00",
            metrics={"completed_reps": True, "usable_frame_pct": "92", "target_reps": 8},
            flags=["PROCESSING_STATE_LOST"],
        )
        body = client.get(f"/api/v1/sessions/{session_id}/review-record", headers=PATIENT).json()
        values = {row["key"]: row["current"] for row in body["measures"]}
        assert values["completed_reps"] == {"value": None, "display": "not available"}
        assert values["usable_frame_pct"] == {"value": None, "display": "not available"}
        assert values["target_reps"] == {"value": 8, "display": "8"}
        assert body["quality"]["usable_frame_pct"] is None
        assert ANGLE_NOTE not in body["quality"]["notes"]
        assert "server restart" in " ".join(body["quality"]["notes"])


def test_supabase_list_rep_events_reads_only_rep_columns_in_order() -> None:
    calls: list[httpx.Request] = []
    rows = [
        {
            "rep_index": 1,
            "start_ms": 0,
            "end_ms": 900,
            "min_angle_deg": 72.0,
            "max_angle_deg": 118.0,
            "valid": True,
        },
        {
            "rep_index": 2,
            "start_ms": 1200,
            "end_ms": 2100,
            "min_angle_deg": None,
            "max_angle_deg": None,
            "valid": True,
        },
    ]

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(request)
        assert request.method == "GET"
        assert request.url.path == "/rest/v1/rep_events"
        assert request.headers["apikey"] == "unit-test-key"
        return httpx.Response(200, json=rows if "s-1" in str(request.url) else [])

    settings = Settings(
        app_env="staging",
        auth_mode="supabase",
        supabase_url="https://supabase.test",
        supabase_service_role_key="unit-test-key",
        nvidia_api_key="",
        nvidia_model_id="",
    )
    repo = SupabaseRepository(settings, transport=httpx.MockTransport(handler))
    assert asyncio.run(repo.list_rep_events("s-1")) == rows
    assert asyncio.run(repo.list_rep_events("s-2")) == []
    assert dict(calls[0].url.params) == {
        "select": "rep_index,start_ms,end_ms,min_angle_deg,max_angle_deg,valid",
        "session_id": "eq.s-1",
        "order": "rep_index.asc",
    }
