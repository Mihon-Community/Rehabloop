"""Fixture-backed end-to-end stream tests through real HTTP and WebSocket routes."""

from __future__ import annotations

import json
import time
from pathlib import Path
from typing import Any

from app.core.auth import DEV_PATIENT_ID
from app.core.config import Settings
from app.main import create_app
from app.schemas.stream import FrameEvent, VisionResponse
from app.services.in_memory_repository import DEMO_CONSENT_ID, InMemoryRepository
from fastapi.testclient import TestClient
from scripts.generate_synthetic_fixtures import generated_fixtures

PATIENT = {"Authorization": "Bearer demo-patient-token"}
PARAMETERS = {
    "rest_min_deg": 70,
    "rest_max_deg": 80,
    "target_min_deg": 110,
    "target_max_deg": 125,
    "target_reps": 8,
}
FIXTURE_ROOT = Path(__file__).resolve().parents[2] / "fixtures" / "synthetic_keypoint_sequences"


class SyntheticVisionClient:
    def __init__(self, frames: list[dict[str, Any]], model: str, mapping: str) -> None:
        self.frames = frames
        self.model = model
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
            model=self.model,
            mapping_version=self.mapping,
            landmarks=source["landmarks"],
            inference_ms=0.1,
            person_detected=source["person_count"] == 1,
            simulated=True,
            quality={"source": "labelled_synthetic_fixture"},
        )

    async def shadow_snapshot(self) -> dict[str, Any] | None:
        return None


def _make_client(vision: SyntheticVisionClient, *, max_frame_rate: int = 60) -> TestClient:
    settings = Settings(
        app_env="local",
        auth_mode="dev",
        vision_mode="fixture",
        max_frame_rate=max_frame_rate,
        supabase_url="",
        supabase_service_role_key="",
        nvidia_api_key="",
        nvidia_model_id="",
    )
    app = create_app(settings, repository=InMemoryRepository(), vision_client=vision)
    return TestClient(app)


def _load_clean_fixture(*, root: Path = FIXTURE_ROOT) -> dict[str, Any]:
    """Load clean_8_reps.json from disk, falling back to the deterministic
    generator when the repo-root fixtures/ directory isn't mounted (the
    backend container only bind-mounts backend/ itself; see
    docker-compose.yml and backend/scripts/generate_synthetic_fixtures.py,
    which is the actual source of truth the on-disk file is generated
    from)."""
    path = root / "clean_8_reps.json"
    if path.exists():
        return json.loads(path.read_text(encoding="utf-8"))
    return generated_fixtures()["clean_8_reps.json"]


def _fixture_frames() -> tuple[dict[str, Any], SyntheticVisionClient]:
    data = _load_clean_fixture()
    client = SyntheticVisionClient(data["frames"], data["model"], data["mapping_version"])
    return data, client


def test_load_clean_fixture_falls_back_to_generator_when_fixture_root_is_absent(
    tmp_path: Path,
) -> None:
    assert (
        _load_clean_fixture(root=tmp_path / "does-not-exist")
        == generated_fixtures()["clean_8_reps.json"]
    )


def _create_and_start(client: TestClient) -> tuple[str, str]:
    protocol = client.post(
        "/api/v1/protocols",
        headers={"Authorization": "Bearer demo-clinician-token"},
        json={
            "patient_id": DEV_PATIENT_ID,
            "protocol_name": "Synthetic fixture protocol",
            "parameters": PARAMETERS,
        },
    )
    assert protocol.status_code == 200
    session = client.post(
        "/api/v1/sessions", headers=PATIENT, json={"protocol_id": protocol.json()["id"]}
    )
    assert session.status_code == 200
    session_id = session.json()["session_id"]
    started = client.post(
        f"/api/v1/sessions/{session_id}/start",
        headers=PATIENT,
        json={"consent_record_id": DEMO_CONSENT_ID, "camera_checks_passed": True},
    )
    assert started.status_code == 200
    return session_id, started.json()["stream_token"]


def _next_event(websocket, expected: str) -> dict:
    """Return the next event of the expected type.

    ``voice_cue`` is an additive event that can arrive between stream events, so
    it is skipped rather than allowed to break a frame's 1:1 measurement.
    """
    while True:
        event = websocket.receive_json()
        if event["type"] == expected:
            return event


def test_session_runs_through_real_routes_and_fixture_stream() -> None:
    data, vision = _fixture_frames()
    with _make_client(vision) as client:
        session_id, token = _create_and_start(client)
        event = {}
        with client.websocket_connect(
            f"/api/v1/sessions/{session_id}/stream?token={token}"
        ) as websocket:
            for source in data["frames"]:
                frame = {
                    "type": "frame",
                    "session_id": session_id,
                    "sequence": source["sequence"],
                    "timestamp_ms": source["timestamp_ms"],
                    "image_b64": "c3ludGhldGlj",
                }
                websocket.send_json(frame)
                event = _next_event(websocket, "measurement")
                assert event["type"] == "measurement"
                assert event["simulated"] is True
                assert event["model_version"].startswith("fixture-")
                time.sleep(0.02)

        assert event["rep_count"] == 8
        assert vision.calls == len(data["frames"])
        paused = client.get(f"/api/v1/sessions/{session_id}", headers=PATIENT).json()
        assert paused["status"] == "paused"
        assert paused["persisted"] is False
        # Closing the stream checkpoints aggregates, so a restart now would
        # not lose the counted repetitions.
        assert paused["metrics"]["completed_reps"] == 8

        completed = client.post(f"/api/v1/sessions/{session_id}/complete", headers=PATIENT, json={})
        assert completed.status_code == 200
        assert completed.json()["status"] == "completed"
        assert completed.json()["metrics"]["completed_reps"] == 8
        assert completed.json()["raw_video_stored"] is False
        assert "PROCESSING_STATE_LOST" not in completed.json()["quality_flags"]
        rep_events = client.app.state.repository.rep_events_for(session_id)
        assert [event["rep_index"] for event in rep_events] == list(range(1, 9))
        assert all(
            set(event)
            == {"rep_index", "start_ms", "end_ms", "min_angle_deg", "max_angle_deg", "valid"}
            for event in rep_events
        )
        assert all(event["end_ms"] > event["start_ms"] for event in rep_events)

        summary = client.post(f"/api/v1/sessions/{session_id}/summary", headers=PATIENT, json={})
        assert summary.status_code == 200
        assert summary.json()["source"] == "deterministic_fallback"
        assert summary.json()["persisted"] is False


def test_stream_includes_pose_landmarks_in_measurement_events() -> None:
    data, vision = _fixture_frames()
    with _make_client(vision) as client:
        session_id, token = _create_and_start(client)
        with client.websocket_connect(
            f"/api/v1/sessions/{session_id}/stream?token={token}"
        ) as websocket:
            source = data["frames"][0]
            websocket.send_json(
                {
                    "type": "frame",
                    "session_id": session_id,
                    "sequence": source["sequence"],
                    "timestamp_ms": source["timestamp_ms"],
                    "image_b64": "c3ludGhldGlj",
                }
            )
            event = _next_event(websocket, "measurement")
            landmarks = event["landmarks"]
            assert {"selected_hip", "selected_knee", "selected_ankle"} <= landmarks.keys()
            for point in landmarks.values():
                assert set(point) == {"x", "y", "confidence", "valid"}
                assert 0.0 <= point["x"] <= 1.0
                assert 0.0 <= point["y"] <= 1.0
            assert event["landmarks"]["selected_hip"]["valid"] is True


def test_stream_requires_valid_session_bound_token() -> None:
    _data, vision = _fixture_frames()
    with _make_client(vision) as client:
        session_id, _token = _create_and_start(client)
        with client.websocket_connect(
            f"/api/v1/sessions/{session_id}/stream?token=invalid"
        ) as websocket:
            event = _next_event(websocket, "error")
            assert event["type"] == "error"
            assert event["code"] == "UNAUTHENTICATED"


def test_server_drops_frames_that_exceed_configured_rate() -> None:
    data, vision = _fixture_frames()
    with _make_client(vision, max_frame_rate=1) as client:
        session_id, token = _create_and_start(client)
        with client.websocket_connect(
            f"/api/v1/sessions/{session_id}/stream?token={token}"
        ) as websocket:
            first = True
            for source in data["frames"][:2]:
                websocket.send_json(
                    {
                        "type": "frame",
                        "session_id": session_id,
                        "sequence": source["sequence"],
                        "timestamp_ms": source["timestamp_ms"],
                        "image_b64": "c3ludGhldGlj",
                    }
                )
                if first:
                    # The first frame is accepted; only the second is rate-limited.
                    _next_event(websocket, "measurement")
                    first = False
                else:
                    event = _next_event(websocket, "error")
            assert event["type"] == "error"
            assert event["code"] == "RATE_LIMITED"
        assert vision.calls == 1


def test_streaming_does_not_reread_storage_per_frame_and_stops_after_abort() -> None:
    """Regression: re-reading the session from Supabase on every frame made live
    streams fall behind the engine's gap limit, so nothing was counted."""
    data, vision = _fixture_frames()
    with _make_client(vision) as client:
        session_id, token = _create_and_start(client)
        repository = client.app.state.repository
        reads = 0
        original = repository.get_session

        async def counting_get_session(sid: str) -> dict[str, Any] | None:
            nonlocal reads
            reads += 1
            return await original(sid)

        repository.get_session = counting_get_session
        with client.websocket_connect(
            f"/api/v1/sessions/{session_id}/stream?token={token}"
        ) as websocket:
            for source in data["frames"][:20]:
                websocket.send_json(
                    {
                        "type": "frame",
                        "session_id": session_id,
                        "sequence": source["sequence"],
                        "timestamp_ms": source["timestamp_ms"],
                        "image_b64": "c3ludGhldGlj",
                    }
                )
                event = _next_event(websocket, "measurement")
                assert event["type"] == "measurement"
                time.sleep(0.02)
            assert reads == 1  # the connect-time check only

            # Ending the session elsewhere stops the open stream's frames.
            assert (
                client.post(f"/api/v1/sessions/{session_id}/abort", headers=PATIENT).status_code
                == 200
            )
            time.sleep(0.02)
            source = data["frames"][20]
            websocket.send_json(
                {
                    "type": "frame",
                    "session_id": session_id,
                    "sequence": source["sequence"],
                    "timestamp_ms": source["timestamp_ms"],
                    "image_b64": "c3ludGhldGlj",
                }
            )
            rejected = _next_event(websocket, "error")
            assert rejected["type"] == "error" and rejected["code"] == "INVALID_STATE"
