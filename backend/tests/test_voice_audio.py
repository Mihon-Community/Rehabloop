"""Voice cue audio route: authorization, whitelist and cached MP3 serving.

The route is additive and must stay safe: cue ids come off the wire, so they are
validated against the fixed whitelist and the file path is derived from a hash
of the fixed phrase, never from the request.
"""

from __future__ import annotations

from pathlib import Path
from typing import Any

from app.core.config import Settings
from app.main import create_app
from app.schemas.stream import FrameEvent, VisionResponse
from app.services.elevenlabs_tts import OUTPUT_FORMAT, cache_path, resolve_voice_ids
from app.services.in_memory_repository import DEMO_CONSENT_ID, InMemoryRepository
from app.services.voice_guidance import all_cue_ids, cue_text, is_valid_cue_id
from fastapi.testclient import TestClient
from scripts.generate_synthetic_fixtures import generated_fixtures

PATIENT = {"Authorization": "Bearer demo-patient-token"}
CLINICIAN = {"Authorization": "Bearer demo-clinician-token"}
BAD = {"Authorization": "Bearer not-a-real-token"}

PARAMETERS = {
    "rest_min_deg": 70,
    "rest_max_deg": 80,
    "target_min_deg": 110,
    "target_max_deg": 125,
    "target_reps": 8,
}


class SyntheticVisionClient:
    def __init__(self, frames: list[dict[str, Any]]) -> None:
        self.frames = frames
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
            mapping_version="rehabloop-knee-map-1.0",
            landmarks=source["landmarks"],
            inference_ms=0.1,
            person_detected=source["person_count"] == 1,
            simulated=True,
            quality={"source": "labelled_synthetic_fixture"},
        )

    async def shadow_snapshot(self) -> dict[str, Any] | None:
        return None


def _make_client(settings: Settings, frames: list[dict[str, Any]]) -> TestClient:
    return TestClient(
        create_app(
            settings,
            repository=InMemoryRepository(),
            vision_client=SyntheticVisionClient(frames),
        )
    )


def _settings(tmp_path: Path) -> Settings:
    return Settings(
        app_env="local",
        auth_mode="dev",
        vision_mode="fixture",
        supabase_url="",
        supabase_service_role_key="",
        nvidia_api_key="",
        nvidia_model_id="",
        voice_cache_dir=str(tmp_path / "cache"),
    )


def _frames() -> list[dict[str, Any]]:
    return generated_fixtures()["clean_8_reps.json"]["frames"]


def _start(client: TestClient) -> tuple[str, str]:
    protocol = client.post(
        "/api/v1/protocols",
        headers=CLINICIAN,
        json={
            "patient_id": "00000000-0000-0000-0000-000000000001",
            "protocol_name": "Voice audio route test",
            "parameters": PARAMETERS,
        },
    )
    assert protocol.status_code == 200
    session = client.post(
        "/api/v1/sessions", headers=PATIENT, json={"protocol_id": protocol.json()["id"]}
    )
    assert session.status_code == 200
    started = client.post(
        f"/api/v1/sessions/{session.json()['session_id']}/start",
        headers=PATIENT,
        json={"consent_record_id": DEMO_CONSENT_ID, "camera_checks_passed": True},
    )
    assert started.status_code == 200
    return session.json()["session_id"], started.json()["stream_token"]


def _phrase(cue_id: str) -> str:
    phrase = cue_text(cue_id)
    assert phrase is not None
    return phrase


def _put_cached_audio(settings: Settings, phrase: str) -> Path:
    voice_id, model_id = resolve_voice_ids(settings)
    path = cache_path(settings.voice_cache_dir, phrase, voice_id, model_id, OUTPUT_FORMAT)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(b"ID3" + b"\x00" * 2048)
    return path


def test_whitelisted_cue_ids_resolve_to_hash_paths_inside_the_cache(tmp_path: Path) -> None:
    settings = _settings(tmp_path)
    cache_dir = Path(settings.voice_cache_dir).resolve()
    for cue_id in all_cue_ids():
        assert is_valid_cue_id(cue_id)
        phrase = cue_text(cue_id)
        assert phrase
        voice_id, model_id = resolve_voice_ids(settings)
        path = Path(cache_path(cache_dir, phrase, voice_id, model_id, OUTPUT_FORMAT))
        assert path.parent == cache_dir
        assert path.stem and len(path.stem) == 64
        assert path.suffix == ".mp3"


def test_audio_route_serves_cached_cue_audio(tmp_path: Path) -> None:
    settings = _settings(tmp_path)
    frames = _frames()
    with _make_client(settings, frames) as client:
        session_id, _ = _start(client)
        phrase = cue_text("start_position")
        audio = _put_cached_audio(settings, phrase)
        response = client.get(
            f"/api/v1/sessions/{session_id}/voice/start_position", headers=PATIENT
        )
        assert response.status_code == 200
        assert response.headers["content-type"] == "audio/mpeg"
        assert response.content == audio.read_bytes()
        assert len(response.content) > 1024


def test_audio_route_rejects_unknown_cue_ids_and_path_traversal(tmp_path: Path) -> None:
    settings = _settings(tmp_path)
    with _make_client(settings, _frames()) as client:
        session_id, _ = _start(client)
        for bad in [
            "not-a-cue",
            "../../etc/passwd",
            "voice_cue/../../etc/passwd",
            "../elevenlabs_tts",
            "rep_99",
            "",
        ]:
            response = client.get(f"/api/v1/sessions/{session_id}/voice/{bad}", headers=PATIENT)
            assert response.status_code == 404, bad


def test_audio_route_requires_a_session_bound_user(tmp_path: Path) -> None:
    settings = _settings(tmp_path)
    _put_cached_audio(settings, _phrase("start_position"))
    with _make_client(settings, _frames()) as client:
        session_id, _ = _start(client)
        assert client.get(f"/api/v1/sessions/{session_id}/voice/start_position").status_code == 401
        assert (
            client.get(
                f"/api/v1/sessions/{session_id}/voice/start_position", headers=BAD
            ).status_code
            == 401
        )


def test_audio_route_returns_404_when_the_cue_was_never_synthesized(tmp_path: Path) -> None:
    settings = _settings(tmp_path)
    with _make_client(settings, _frames()) as client:
        session_id, _ = _start(client)
        response = client.get(f"/api/v1/sessions/{session_id}/voice/hold", headers=PATIENT)
        assert response.status_code == 404


def test_stream_voice_cue_event_shape_and_simulated_flag(tmp_path: Path) -> None:
    """A cue travels as a voice_cue event; without a key or cache it is text only."""
    settings = _settings(tmp_path)
    frames = _frames()
    with _make_client(settings, frames) as client:
        session_id, token = _start(client)
        with client.websocket_connect(
            f"/api/v1/sessions/{session_id}/stream?token={token}"
        ) as websocket:
            seen: list[dict[str, Any]] = []
            for source in frames[:20]:
                websocket.send_json(
                    {
                        "type": "frame",
                        "session_id": session_id,
                        "sequence": source["sequence"],
                        "timestamp_ms": source["timestamp_ms"],
                        "image_b64": "c3ludGhldGlj",
                    }
                )
                for _ in range(50):
                    event = websocket.receive_json()
                    if event["type"] != "voice_cue":
                        break
                    seen.append(event)
                else:
                    raise AssertionError("stream stalled without a non-cue event")
            assert all(event["simulated"] is True for event in seen)
            for event in seen:
                assert set(event) == {
                    "type",
                    "cue_id",
                    "text",
                    "audio_url",
                    "sequence",
                    "timestamp_ms",
                    "simulated",
                }
                assert event["audio_url"] is None
                assert is_valid_cue_id(event["cue_id"])
                assert event["text"] == cue_text(event["cue_id"])
                assert event["sequence"] >= 0
                assert event["timestamp_ms"] >= 0
