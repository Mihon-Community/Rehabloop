"""Phase 3c shadow pattern in summaries: filtering, wiring, and wording.

All values are synthetic. The pattern verdict counts the vision service's
shadow-classifier windows recorded during a session; these tests pin that
simulated-input windows, other exercises' windows and out-of-session
windows never count, and that the wording describes measured counts only.
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import Any

from app.main import create_app
from app.services.in_memory_repository import DEMO_CONSENT_ID, InMemoryRepository
from app.services.nvidia_summary import DISALLOWED_CLAIMS
from app.services.session_service import _pattern_line, _summarise_pattern
from fastapi.testclient import TestClient

from tests.test_multi_exercise_stream import PATIENT, _create_protocol, _settings

_START = datetime(2026, 12, 17, 10, 0, 0, tzinfo=UTC)
_END = _START + timedelta(minutes=5)


def _window(
    *,
    predicted_class: str = "shoulder_abduction_family",
    confidence: float = 0.8,
    hint_exercise: str = "shoulder_abduction",
    simulated_input: bool = False,
    when: datetime | None = None,
) -> dict[str, Any]:
    return {
        "predicted_class": predicted_class,
        "confidence": confidence,
        "hint_exercise": hint_exercise,
        "hint_side": "left",
        "n_frames": 48,
        "latency_ms": 120.0,
        "simulated_input": simulated_input,
        "recorded_at": (when or (_START + timedelta(minutes=1))).isoformat(),
    }


def _snapshot(predictions: list[Any], **overrides: Any) -> dict[str, Any]:
    snapshot: dict[str, Any] = {
        "enabled": True,
        "model_path": "/shadow-models/shoulder_family_v1.joblib",
        "load_error": None,
        "predictions": predictions,
    }
    snapshot.update(overrides)
    return snapshot


def test_summarise_pattern_counts_family_windows_and_median_confidence() -> None:
    snapshot = _snapshot(
        [
            _window(confidence=0.7),
            _window(confidence=0.9),
            _window(confidence=0.8),
            _window(predicted_class="other", confidence=0.6),
        ]
    )
    pattern = _summarise_pattern(snapshot, "shoulder_abduction", _START, _END)
    assert pattern is not None
    assert pattern.pattern_class == "shoulder_abduction_family"
    assert pattern.n_windows == 4
    assert pattern.family_windows == 3
    assert pattern.median_confidence == 0.8


def test_summarise_pattern_excludes_simulated_other_hint_and_out_of_window() -> None:
    snapshot = _snapshot(
        [
            _window(),
            _window(simulated_input=True),
            _window(hint_exercise="shoulder_flexion"),
            _window(when=_START - timedelta(seconds=1)),
            _window(when=_END + timedelta(seconds=1)),
            _window(when=_START),  # inclusive bounds count
            _window(when=_END),
        ]
    )
    pattern = _summarise_pattern(snapshot, "shoulder_abduction", _START, _END)
    assert pattern is not None
    assert pattern.n_windows == 3
    assert pattern.family_windows == 3


def test_summarise_pattern_requires_three_windows() -> None:
    snapshot = _snapshot([_window(), _window()])
    assert _summarise_pattern(snapshot, "shoulder_abduction", _START, _END) is None


def test_summarise_pattern_reports_zero_family_windows_without_confidence() -> None:
    snapshot = _snapshot(
        [
            _window(predicted_class="other"),
            _window(predicted_class="other"),
            _window(predicted_class="other"),
        ]
    )
    pattern = _summarise_pattern(snapshot, "shoulder_abduction", _START, _END)
    assert pattern is not None
    assert pattern.n_windows == 3
    assert pattern.family_windows == 0
    assert pattern.median_confidence is None


def test_summarise_pattern_fails_closed_on_unusable_inputs() -> None:
    good = [_window(), _window(), _window()]
    assert _summarise_pattern(_snapshot(good), "knee_extension", _START, _END) is None
    assert (
        _summarise_pattern(_snapshot(good, enabled=False), "shoulder_abduction", _START, _END)
        is None
    )
    assert (
        _summarise_pattern(
            _snapshot(good, model_path="/shadow-models/exercise_recognition_v1.joblib"),
            "shoulder_abduction",
            _START,
            _END,
        )
        is None
    )
    assert _summarise_pattern(_snapshot(good), "shoulder_abduction", None, _END) is None
    assert _summarise_pattern(_snapshot(good), "shoulder_abduction", _START, None) is None
    assert _summarise_pattern({"enabled": True}, "shoulder_abduction", _START, _END) is None
    broken = _snapshot([_window(), _window(), {**_window(), "recorded_at": "not-a-time"}])
    assert _summarise_pattern(broken, "shoulder_abduction", _START, _END) is None


def test_pattern_line_describes_counts_only() -> None:
    pattern = _summarise_pattern(
        _snapshot(
            [_window(confidence=0.7), _window(confidence=0.9), _window(predicted_class="other")]
        ),
        "shoulder_abduction",
        _START,
        _END,
    )
    assert pattern is not None
    line = _pattern_line(pattern)
    assert line.startswith("Shadow pattern check: 2 of 3 movement windows")
    assert "0.80" in line
    assert not DISALLOWED_CLAIMS.search(line)


class _StubVisionClient:
    """Minimal VisionInferenceClient: only the shadow snapshot is exercised."""

    def __init__(self, snapshot: dict[str, Any] | None) -> None:
        self.snapshot = snapshot

    async def infer(self, *args: Any, **kwargs: Any) -> Any:
        raise AssertionError("infer must not be called by this test")

    async def infer_exercise(self, *args: Any, **kwargs: Any) -> Any:
        raise AssertionError("infer_exercise must not be called by this test")

    async def shadow_snapshot(self) -> dict[str, Any] | None:
        return self.snapshot


def _complete_shoulder_session(client: TestClient) -> tuple[str, str]:
    protocol_id = _create_protocol(client, "shoulder_abduction", "left")
    session_id = client.post(
        "/api/v1/sessions", headers=PATIENT, json={"protocol_id": protocol_id}
    ).json()["session_id"]
    started = client.post(
        f"/api/v1/sessions/{session_id}/start",
        headers=PATIENT,
        json={"consent_record_id": DEMO_CONSENT_ID, "camera_checks_passed": True},
    )
    assert started.status_code == 200, started.text
    completed = client.post(f"/api/v1/sessions/{session_id}/complete", headers=PATIENT, json={})
    assert completed.status_code == 200, completed.text
    return session_id, started.json()["started_at"]


def test_summary_carries_pattern_for_shoulder_session() -> None:
    vision = _StubVisionClient(None)
    repository = InMemoryRepository()
    app = create_app(_settings(), repository=repository, vision_client=vision)
    with TestClient(app) as client:
        session_id, started_at = _complete_shoulder_session(client)
        when = datetime.fromisoformat(started_at)
        vision.snapshot = _snapshot(
            [
                _window(confidence=0.7, when=when),
                _window(confidence=0.9, when=when),
                _window(confidence=0.8, when=when),
                _window(predicted_class="other", confidence=0.6, when=when),
                _window(confidence=0.99, simulated_input=True, when=when),
            ]
        )
        response = client.post(f"/api/v1/sessions/{session_id}/summary", headers=PATIENT, json={})
        assert response.status_code == 200, response.text
        body = response.json()
        assert body["exercise_pattern"] == {
            "pattern_class": "shoulder_abduction_family",
            "n_windows": 4,
            "family_windows": 3,
            "median_confidence": 0.8,
        }
        assert any(
            line.startswith("Shadow pattern check: 3 of 4") for line in body["observed_values"]
        )

        # Older cached summaries without the field read back as None.
        repository._summaries[session_id].pop("exercise_pattern")
        cached = client.post(f"/api/v1/sessions/{session_id}/summary", headers=PATIENT, json={})
        assert cached.status_code == 200
        assert cached.json()["exercise_pattern"] is None


def test_summary_pattern_is_null_when_only_simulated_windows_exist() -> None:
    vision = _StubVisionClient(None)
    repository = InMemoryRepository()
    app = create_app(_settings(), repository=repository, vision_client=vision)
    with TestClient(app) as client:
        session_id, started_at = _complete_shoulder_session(client)
        when = datetime.fromisoformat(started_at)
        vision.snapshot = _snapshot([_window(simulated_input=True, when=when) for _ in range(5)])
        response = client.post(f"/api/v1/sessions/{session_id}/summary", headers=PATIENT, json={})
        assert response.status_code == 200, response.text
        body = response.json()
        assert body["exercise_pattern"] is None
        assert not any(line.startswith("Shadow pattern check:") for line in body["observed_values"])
