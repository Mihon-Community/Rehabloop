"""Catalog, direction-aware validation, and multi-exercise stream tests."""

from __future__ import annotations

import time
from typing import Any, Literal

import pytest
from app.core.auth import DEV_PATIENT_ID, SessionTokenStore
from app.core.config import Settings
from app.main import create_app
from app.schemas.stream import FrameEvent, VisionResponse
from app.services.exercise_catalog import require_exercise
from app.services.in_memory_repository import DEMO_CONSENT_ID, InMemoryRepository
from app.services.movement_engine import MovementEngine, ProjectedPoint, RepConfig
from app.services.session_service import SessionService
from app.services.supabase_repository import SupabaseRepository
from app.services.voice_guidance import cue_text
from fastapi.testclient import TestClient
from scripts.generate_synthetic_fixtures import generated_fixtures

PATIENT = {"Authorization": "Bearer demo-patient-token"}
CLINICIAN = {"Authorization": "Bearer demo-clinician-token"}
MUST_HAVE = (
    "knee_extension",
    "elbow_flexion",
    "shoulder_abduction",
    "shoulder_flexion",
)
CLOSING = {"elbow_flexion"}
SHOULDER = {"shoulder_abduction", "shoulder_flexion"}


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


def _parameters(exercise: str, side: str = "left") -> dict[str, object]:
    parameters: dict[str, object] = {
        "exercise_type": exercise,
        "side": side,
        "target_reps": 8,
    }
    if exercise in SHOULDER:
        parameters.update(
            rest_min_deg=0,
            rest_max_deg=25,
            target_min_deg=84,
            target_max_deg=108,
        )
    elif exercise in CLOSING:
        parameters.update(
            rest_min_deg=150,
            rest_max_deg=175,
            target_min_deg=95,
            target_max_deg=115,
        )
    else:
        parameters.update(
            rest_min_deg=70,
            rest_max_deg=80,
            target_min_deg=110,
            target_max_deg=125,
        )
    return parameters


def _client() -> TestClient:
    return TestClient(create_app(_settings(), repository=InMemoryRepository()))


def _client_with_vision(frames: list[dict], mapping: str) -> TestClient:
    vision = SyntheticVisionClient(frames, mapping)
    return TestClient(
        create_app(
            _settings(max_frame_rate=60),
            repository=InMemoryRepository(),
            vision_client=vision,
        )
    )


def _create_protocol(client: TestClient, exercise: str, side: str = "left") -> str:
    response = client.post(
        "/api/v1/protocols",
        headers=CLINICIAN,
        json={
            "patient_id": DEV_PATIENT_ID,
            "protocol_name": f"Synthetic {exercise}",
            "parameters": _parameters(exercise, side),
        },
    )
    assert response.status_code == 200, response.text
    return response.json()["id"]


def _create_and_start(client: TestClient, protocol_id: str) -> tuple[str, str]:
    session = client.post("/api/v1/sessions", headers=PATIENT, json={"protocol_id": protocol_id})
    assert session.status_code == 200
    session_id = session.json()["session_id"]
    started = client.post(
        f"/api/v1/sessions/{session_id}/start",
        headers=PATIENT,
        json={"consent_record_id": DEMO_CONSENT_ID, "camera_checks_passed": True},
    )
    assert started.status_code == 200
    return session_id, started.json()["stream_token"]


class SyntheticVisionClient:
    def __init__(self, frames: list[dict], mapping: str) -> None:
        self.frames = frames
        self.mapping = mapping
        self.calls = 0

    async def infer(
        self,
        frame: FrameEvent,
        exercise_type: str = "knee_extension",
        side: str = "left",
    ) -> VisionResponse:
        return await self.infer_exercise(frame, exercise_type, side)

    async def infer_exercise(
        self,
        frame: FrameEvent,
        exercise_type: str,
        side: str,
    ) -> VisionResponse:
        source = self.frames[self.calls]
        self.calls += 1
        return VisionResponse(
            frame_id=f"frame-{frame.sequence:06d}",
            timestamp_ms=frame.timestamp_ms,
            sequence=frame.sequence,
            model="fixture-simulated",
            mapping_version=self.mapping,
            landmarks=source["landmarks"],
            inference_ms=0.1,
            person_detected=source["person_count"] == 1,
            simulated=True,
            quality={"source": "labelled_synthetic_fixture"},
        )

    async def shadow_snapshot(self) -> dict[str, Any] | None:
        return None


def _next_measurement(websocket) -> dict:
    while True:
        event = websocket.receive_json()
        if event["type"] == "measurement":
            return event


def test_catalog_has_four_enabled_exercises_and_excludes_stretches() -> None:
    from app.api.v1.router import router

    paths = {route.path for route in router.routes}
    assert "/api/v1/exercises" in paths
    with _client() as client:
        response = client.get("/api/v1/exercises", headers=CLINICIAN)
        assert response.status_code == 200
        items = {item["id"]: item for item in response.json()}
        assert set(items) == set(MUST_HAVE)
        assert items["elbow_flexion"]["measured_joint"] == "elbow"
        assert items["elbow_flexion"]["landmarks"]["left"] == [
            "left_shoulder",
            "left_elbow",
            "left_wrist",
        ]
        assert items["shoulder_abduction"]["camera_view"] == "front"
        assert items["shoulder_flexion"]["camera_view"] == "side"
        assert items["elbow_flexion"]["direction"] == "closes"
        assert items["knee_extension"]["direction"] == "opens"
        assert items["shoulder_abduction"]["direction"] == "opens"
        assert items["shoulder_flexion"]["direction"] == "opens"
        assert all(item["enabled"] is True for item in items.values())
        assert "mini_squat" not in items
        assert "seated_hip_flexion" not in items


def test_protocol_validation_defaults_missing_exercise_to_knee() -> None:
    with _client() as client:
        knee_parameters = {
            "rest_min_deg": 70,
            "rest_max_deg": 80,
            "target_min_deg": 110,
            "target_max_deg": 125,
            "target_reps": 8,
        }
        response = client.post(
            "/api/v1/protocols",
            headers=CLINICIAN,
            json={
                "patient_id": DEV_PATIENT_ID,
                "protocol_name": "Legacy knee",
                "parameters": knee_parameters,
            },
        )
        assert response.status_code == 200
        session = client.post(
            "/api/v1/sessions",
            headers=PATIENT,
            json={"protocol_id": response.json()["id"]},
        )
        assert session.status_code == 200
        assert session.json()["exercise_type"] == "knee_extension"


def test_unknown_exercise_type_is_422() -> None:
    with _client() as client:
        parameters = _parameters("not_an_exercise")
        response = client.post(
            "/api/v1/protocols",
            headers=CLINICIAN,
            json={
                "patient_id": DEV_PATIENT_ID,
                "protocol_name": "Unknown",
                "parameters": parameters,
            },
        )
        assert response.status_code == 422


def test_missing_bands_still_422() -> None:
    with _client() as client:
        parameters = _parameters("elbow_flexion")
        parameters.pop("target_min_deg")
        response = client.post(
            "/api/v1/protocols",
            headers=CLINICIAN,
            json={
                "patient_id": DEV_PATIENT_ID,
                "protocol_name": "Missing band",
                "parameters": parameters,
            },
        )
        assert response.status_code == 422


def test_direction_aware_band_validation() -> None:
    with _client() as client:
        # Closing exercise with target above rest is invalid.
        bad = _parameters("elbow_flexion")
        bad.update(target_min_deg=180, target_max_deg=190)
        response = client.post(
            "/api/v1/protocols",
            headers=CLINICIAN,
            json={
                "patient_id": DEV_PATIENT_ID,
                "protocol_name": "Bad closing",
                "parameters": bad,
            },
        )
        assert response.status_code == 422

        # Opening exercise with target below rest is invalid.
        bad_open = _parameters("knee_extension")
        bad_open.update(target_min_deg=10, target_max_deg=20)
        response = client.post(
            "/api/v1/protocols",
            headers=CLINICIAN,
            json={
                "patient_id": DEV_PATIENT_ID,
                "protocol_name": "Bad opening",
                "parameters": bad_open,
            },
        )
        assert response.status_code == 422

        # Shoulder (opens) with target below rest is invalid.
        bad_shoulder = _parameters("shoulder_abduction")
        bad_shoulder.update(target_min_deg=0, target_max_deg=10)
        response = client.post(
            "/api/v1/protocols",
            headers=CLINICIAN,
            json={
                "patient_id": DEV_PATIENT_ID,
                "protocol_name": "Bad shoulder opening",
                "parameters": bad_shoulder,
            },
        )
        assert response.status_code == 422


def _engine_for(exercise: str, side: Literal["left", "right"] = "left") -> MovementEngine:
    data = require_exercise(exercise)
    if exercise in SHOULDER:
        config = RepConfig(
            rest_min_deg=0,
            rest_max_deg=25,
            target_min_deg=84,
            target_max_deg=108,
            dwell_ms=200,
            hold_ms=400,
            min_rep_duration_ms=250,
        )
    elif exercise in CLOSING:
        config = RepConfig(
            rest_min_deg=180 - 175,
            rest_max_deg=180 - 150,
            target_min_deg=180 - 115,
            target_max_deg=180 - 95,
            dwell_ms=200,
            hold_ms=400,
            min_rep_duration_ms=250,
        )
    else:
        config = RepConfig(
            rest_min_deg=70,
            rest_max_deg=80,
            target_min_deg=110,
            target_max_deg=125,
            dwell_ms=200,
            hold_ms=400,
            min_rep_duration_ms=250,
        )
    return MovementEngine(
        rep_config=config,
        target_reps=8,
        min_confidence=0.6,
        smoothing_alpha=0.4,
        model_version="fixture-simulated",
        mapping_version=data.mapping_version,
        exercise_type=exercise,
        measured_joint=data.measured_joint,
        side=side,
        landmark_names=data.triplet(side),
        angle_direction=data.direction,
        mirror_angles=exercise in CLOSING,
        camera_view=data.camera_view,
    )


@pytest.mark.parametrize(
    ("exercise", "suffix", "expected"),
    [
        ("elbow_flexion", "clean", 8),
        ("elbow_flexion", "dropout", 1),
        ("elbow_flexion", "low_confidence", 0),
        ("elbow_flexion", "partial_reps", 0),
        ("shoulder_abduction", "clean", 8),
        ("shoulder_abduction", "dropout", 1),
        ("shoulder_abduction", "low_confidence", 0),
        ("shoulder_abduction", "partial_reps", 0),
        ("shoulder_flexion", "clean", 8),
        ("shoulder_flexion", "dropout", 1),
        ("shoulder_flexion", "low_confidence", 0),
        ("shoulder_flexion", "partial_reps", 0),
    ],
)
def test_new_exercise_fixtures_count_reps(exercise: str, suffix: str, expected: int) -> None:
    data = generated_fixtures()[f"{exercise}_{suffix}.json"]
    engine = _engine_for(exercise)
    for frame in data["frames"]:
        points = {
            name: ProjectedPoint(point["x"], point["y"], point["confidence"], point["valid"])
            for name, point in frame["landmarks"].items()
        }
        engine.process(points, frame["timestamp_ms"], simulated=True)
    assert engine.metrics()["completed_reps"] == expected


@pytest.mark.parametrize("exercise", ["elbow_flexion", "shoulder_abduction", "shoulder_flexion"])
def test_new_exercise_stream_reports_generic_angle_and_provenance(
    exercise: str,
) -> None:
    data = generated_fixtures()[f"{exercise}_clean.json"]
    with _client_with_vision(data["frames"], data["mapping_version"]) as client:
        protocol_id = _create_protocol(client, exercise, "left")
        session_id, token = _create_and_start(client, protocol_id)
        with client.websocket_connect(
            f"/api/v1/sessions/{session_id}/stream?token={token}"
        ) as websocket:
            last: dict = {}
            for source in data["frames"]:
                websocket.send_json(
                    {
                        "type": "frame",
                        "session_id": session_id,
                        "sequence": source["sequence"],
                        "timestamp_ms": source["timestamp_ms"],
                        "image_b64": "c3ludGljZXI",
                    }
                )
                time.sleep(0.02)
                last = _next_measurement(websocket)
        assert last["rep_count"] == 8
        assert last["exercise_type"] == exercise
        assert last["measured_joint"] == require_exercise(exercise).measured_joint
        assert last["side"] == "left"
        assert last["projected_angle_deg"] is not None
        assert last["projected_knee_angle_deg"] is None
        assert {"left_shoulder", "left_elbow", "left_wrist"} <= last["landmarks"].keys()


def test_right_side_uses_the_right_triplet() -> None:
    from scripts.generate_synthetic_fixtures import build_exercise_frames

    data = generated_fixtures()["elbow_flexion_clean.json"]
    angles = [frame["expected_projected_angle_deg"] for frame in data["frames"]]
    frames = build_exercise_frames("elbow_flexion", angles, side="right")
    engine = _engine_for("elbow_flexion", "right")
    for frame in frames:
        points = {
            name: ProjectedPoint(point["x"], point["y"], point["confidence"], point["valid"])
            for name, point in frame["landmarks"].items()
        }
        engine.process(points, frame["timestamp_ms"], simulated=True)
    assert engine.metrics()["completed_reps"] == 8


def test_new_exercise_voice_cues_use_arm_phrases() -> None:
    from app.services.voice_guidance import (
        VoiceGuidanceSelector,
        cue_text,
        guidance_frame_from_result,
    )

    selector = VoiceGuidanceSelector(
        min_gap_ms=0,
        cooldown_ms=0,
        form_cues={
            "EXTENDING": "bend_arm",
            "TARGET_HOLD": "hold",
            "RETURNING": "return_arm",
        },
        visibility_cue_id="visibility_camera_arm",
    )
    frames = [
        (0, 0, "EXTENDING"),
        (1, 1, "TARGET_HOLD"),
        (2, 2, "RETURNING"),
    ]
    cues = [
        selector._advice_cue(
            guidance_frame_from_result(timestamp_ms=t, rep_count=r, state=s, usable=True)
        )
        for t, r, s in frames
    ]
    assert [cue.cue_id for cue in cues if cue is not None] == [
        "bend_arm",
        "hold",
        "return_arm",
    ]
    visibility = selector._advice_cue(
        guidance_frame_from_result(timestamp_ms=3, rep_count=0, state="REST", usable=False)
    )
    assert visibility is not None and visibility.cue_id == "visibility_camera_arm"
    assert cue_text("bend_arm") == "Slowly bend your elbow."
    assert cue_text("raise_arm") == "Slowly raise your arm."
    assert cue_text("return_arm") == "Slowly lower your arm."
    assert cue_text("visibility_camera_arm") == (
        "I can't see your arm clearly, please adjust the camera."
    )


def _next_non_cue(websocket, cues: list[dict]) -> dict:
    while True:
        event = websocket.receive_json()
        if event["type"] == "voice_cue":
            cues.append(event)
        else:
            return event


def test_new_exercise_stream_emits_arm_voice_cues(tmp_path) -> None:
    data = generated_fixtures()["elbow_flexion_clean.json"]
    settings = _settings(max_frame_rate=60, voice_cache_dir=str(tmp_path / "cache"))
    client = TestClient(
        create_app(
            settings,
            repository=InMemoryRepository(),
            vision_client=SyntheticVisionClient(data["frames"], data["mapping_version"]),
        )
    )
    protocol_id = _create_protocol(client, "elbow_flexion", "left")
    session_id, token = _create_and_start(client, protocol_id)
    cues: list[dict] = []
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
                    "image_b64": "c3ludGljZXI",
                }
            )
            time.sleep(0.02)
            _next_non_cue(websocket, cues)
    assert cues, "expected at least one voice cue for an arm session"
    assert any(cue["cue_id"] == "bend_arm" for cue in cues)
    assert any(cue["cue_id"] == "hold" for cue in cues)
    assert any(cue["cue_id"] == "return_arm" for cue in cues)
    assert all(cue["simulated"] is True for cue in cues)
    assert all(cue["audio_url"] is None for cue in cues)
    assert all(cue["text"] == cue_text(cue["cue_id"]) for cue in cues)


def test_completed_session_stores_angle_trace_for_replay() -> None:
    data = generated_fixtures()["elbow_flexion_clean.json"]
    settings = _settings(max_frame_rate=60)
    client = TestClient(
        create_app(
            settings,
            repository=InMemoryRepository(),
            vision_client=SyntheticVisionClient(data["frames"], data["mapping_version"]),
        )
    )
    protocol_id = _create_protocol(client, "elbow_flexion", "left")
    session_id, token = _create_and_start(client, protocol_id)
    sent = data["frames"][:40]
    with client.websocket_connect(
        f"/api/v1/sessions/{session_id}/stream?token={token}"
    ) as websocket:
        for source in sent:
            websocket.send_json(
                {
                    "type": "frame",
                    "session_id": session_id,
                    "sequence": source["sequence"],
                    "timestamp_ms": source["timestamp_ms"],
                    "image_b64": "c3ludGljZXI",
                }
            )
            time.sleep(0.02)
            _next_non_cue(websocket, [])
    completed = client.post(f"/api/v1/sessions/{session_id}/complete", headers=PATIENT, json={})
    assert completed.status_code == 200, completed.text
    detail = client.get(f"/api/v1/sessions/{session_id}", headers=PATIENT)
    assert detail.status_code == 200
    trace = detail.json()["metrics"]["angle_trace"]
    assert len(trace) == len(sent)
    assert [sample["timestamp_ms"] for sample in trace] == [f["timestamp_ms"] for f in sent]
    assert all(
        set(sample) == {"timestamp_ms", "angle_deg", "rep_count", "state", "usable"}
        for sample in trace
    )
    assert all(
        sample["angle_deg"] is None or isinstance(sample["angle_deg"], float) for sample in trace
    )
    assert any(sample["usable"] and sample["angle_deg"] is not None for sample in trace)


def test_arm_summary_names_the_measured_joint() -> None:
    from app.services.nvidia_summary import deterministic_summary
    from app.services.schemas_metrics import SessionMetrics

    metrics = SessionMetrics(
        completed_reps=6,
        target_reps=8,
        projected_angle_min_deg=95.0,
        projected_angle_max_deg=115.0,
        exercise_type="elbow_flexion",
        measured_joint="elbow",
        side="left",
        target_range_hit_count=8,
        usable_frame_pct=95.0,
    )
    result = deterministic_summary(metrics)
    text = " ".join(
        [result.what_was_measured, *result.observed_values, result.data_quality_note]
    ).lower()
    assert "elbow" in text
    assert "knee" not in text


def test_session_record_restores_provenance_from_protocol_parameters():
    """A rehydrated session must not fall back to knee/unknown for arm work."""
    protocol = {
        "id": "00000000-0000-0000-0000-000000000102",
        "version": 1,
        "clinician_id": "00000000-0000-0000-0000-000000000002",
        "parameters": {
            "exercise_type": "elbow_flexion",
            "side": "left",
        },
    }
    row = {
        "id": "11111111-1111-4111-8111-111111111111",
        "protocol_id": protocol["id"],
        "patient_id": "00000000-0000-0000-0000-000000000001",
        "status": "draft",
        "model_version": "fixture-simulated",
        "mapping_version": "rehabloop-multi-map-1.0",
        "analytics_version": "elbow-flexion-engine-0.1.0",
        "started_at": None,
        "ended_at": None,
    }
    record = SupabaseRepository._session_record(row, protocol, {}, [])
    assert record["exercise_type"] == "elbow_flexion"
    assert record["measured_joint"] == "elbow"
    assert record["side"] == "left"
    assert record["camera_view"] == "side"


def test_session_record_legacy_session_defaults_to_knee_unknown():
    protocol = {
        "id": "00000000-0000-0000-0000-000000000101",
        "version": 1,
        "clinician_id": "00000000-0000-0000-0000-000000000002",
        "parameters": {"side": "right"},
    }
    row = {
        "id": "22222222-2222-4222-8222-222222222222",
        "protocol_id": protocol["id"],
        "patient_id": "00000000-0000-0000-0000-000000000001",
        "status": "completed",
        "model_version": "fixture-simulated",
        "mapping_version": "rehabloop-knee-map-1.0",
        "analytics_version": "knee-extension-engine-0.1.0",
        "started_at": None,
        "ended_at": None,
    }
    record = SupabaseRepository._session_record(row, protocol, {}, [])
    assert record["exercise_type"] == "knee_extension"
    assert record["measured_joint"] == "knee"
    # Legacy rows predate side provenance and must not guess one.
    assert record["side"] == "unknown"
    assert record["camera_view"] == "side"


def test_arm_review_record_uses_generic_angle_keys_and_joint_label() -> None:
    from app.services.review_record import _active_measures, _quality_notes

    metrics = {
        "exercise_type": "elbow_flexion",
        "measured_joint": "elbow",
        "projected_angle_min_deg": 95.0,
        "projected_angle_max_deg": 115.0,
        "usable_frame_pct": 95.0,
    }
    measures = _active_measures(metrics)
    assert [m.key for m in measures] == [
        "completed_reps",
        "target_reps",
        "projected_angle_min_deg",
        "projected_angle_max_deg",
        "usable_frame_pct",
        "median_rep_duration_seconds",
        "session_duration_seconds",
    ]
    assert "elbow" in measures[2].label.lower()
    notes = " ".join(_quality_notes(metrics, [])).lower()
    assert "elbow" in notes
    assert "knee" not in notes


def test_follow_up_refuses_different_side() -> None:
    service = SessionService(_settings(), InMemoryRepository(), SessionTokenStore())
    current = {
        "session_id": "current",
        "patient_id": "patient",
        "protocol_id": "protocol",
        "protocol_version": 1,
        "model_version": "fixture-simulated",
        "keypoint_mapping_version": "rehabloop-multi-map-1.0",
        "analytics_version": "elbow-flexion-engine-0.1.0",
        "exercise_type": "elbow_flexion",
        "side": "left",
        "started_at": "2026-02-01T00:00:00+00:00",
        "status": "completed",
        "metrics": {
            "completed_reps": 3,
            "target_reps": 8,
            "target_range_hit_count": 0,
            "usable_frame_pct": 100.0,
            "session_duration_seconds": 1.0,
        },
    }
    other_side = {
        **current,
        "session_id": "other",
        "side": "right",
        "started_at": "2026-01-01T00:00:00+00:00",
    }

    class Repository(InMemoryRepository):
        async def list_sessions(self, patient_id: str):
            return [other_side]

    import asyncio

    service.repository = Repository()
    result = asyncio.run(service._previous_comparable_session(current))
    assert result is None


def test_legacy_session_side_is_derived_from_protocol() -> None:
    import asyncio

    from app.services.session_service import SessionService

    service = SessionService(_settings(), InMemoryRepository(), SessionTokenStore())
    current = {
        "session_id": "current",
        "patient_id": "patient",
        "protocol_id": "protocol",
        "protocol_version": 1,
        "model_version": "fixture-simulated",
        "keypoint_mapping_version": "rehabloop-knee-map-1.0",
        "analytics_version": "knee-extension-engine-0.1.0",
        "exercise_type": "knee_extension",
        "side": "left",
        "started_at": "2026-02-01T00:00:00+00:00",
        "status": "completed",
        "metrics": {
            "completed_reps": 3,
            "target_reps": 8,
            "target_range_hit_count": 0,
            "usable_frame_pct": 100.0,
            "session_duration_seconds": 1.0,
        },
    }
    legacy = {
        **current,
        "session_id": "legacy",
        "started_at": "2026-01-01T00:00:00+00:00",
    }
    legacy.pop("exercise_type")
    legacy.pop("side")

    class Repository(InMemoryRepository):
        async def list_sessions(self, patient_id: str):
            return [legacy]

        async def get_protocol(self, protocol_id: str):
            return {
                "id": protocol_id,
                "version": 1,
                "parameters": {
                    "exercise_type": "knee_extension",
                    "side": "left",
                    "rest_min_deg": 70,
                    "rest_max_deg": 80,
                    "target_min_deg": 110,
                    "target_max_deg": 125,
                    "target_reps": 8,
                },
            }

    service.repository = Repository()
    result = asyncio.run(service._previous_comparable_session({**current, "status": "completed"}))
    assert result is not None
    assert result[0]["session_id"] == "legacy"
