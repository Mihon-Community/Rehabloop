"""Mocked HTTP checks for the constrained NVIDIA summary layer."""

from __future__ import annotations

import asyncio
import json

import httpx
import pytest
from app.core.config import Settings
from app.schemas.summary import SummaryContent, SummaryResult
from app.services.nvidia_summary import (
    CLINICIAN_REVIEW_NOTE,
    DISALLOWED_CLAIMS,
    METRIC_LABELS,
    NON_CLINICAL_DISCLAIMER,
    NUMBER_WORD_PATTERN,
    build_prompt,
    deterministic_summary,
    generate_summary,
    summary_response_format,
    validate_summary,
)
from app.services.schemas_metrics import SessionMetrics
from scripts.nvidia_smoke_test import LiveSmokeFailure, select_summary_model

METRICS = SessionMetrics(
    completed_reps=4,
    target_reps=8,
    projected_knee_angle_min_deg=70.0,
    projected_knee_angle_max_deg=120.5,
    target_range_hit_count=3,
    usable_frame_pct=87.5,
    session_duration_seconds=60.0,
)

VALID_CONTENT = {
    "headline": "Session measurements",
    "what_was_measured": "Projected knee movement and repetitions were measured.",
    "observed_values": ["4 of 8 configured repetitions were counted."],
    "data_quality_note": "87.5% of sampled frames met the configured checks.",
    "clinician_review_note": "The clinician can review these measurements.",
}

PREVIOUS_METRICS = SessionMetrics(
    completed_reps=2,
    target_reps=8,
    projected_knee_angle_min_deg=75.0,
    projected_knee_angle_max_deg=115.0,
    target_range_hit_count=1,
    usable_frame_pct=92.0,
    session_duration_seconds=55.0,
)


def _settings() -> Settings:
    return Settings(
        nvidia_api_key="test-key",
        nvidia_model_id="test/instruct-model",
        nvidia_base_url="https://nvidia.test/v1",
    )


def _provider_response(content: dict[str, object]) -> httpx.Response:
    return httpx.Response(
        200,
        json={
            "choices": [{"message": {"content": json.dumps(content)}}],
        },
    )


def test_live_model_selection_excludes_instruct_named_translation_models() -> None:
    catalog = [
        "nvidia/riva-translate-4b-instruct-v2",
        "nvidia/nemotron-3.5-bolt-e4b",
    ]
    assert select_summary_model(catalog) == "nvidia/nemotron-3.5-bolt-e4b"
    with pytest.raises(LiveSmokeFailure, match="not_schema_approved"):
        select_summary_model(catalog, "nvidia/riva-translate-4b-instruct-v2")


def test_validates_all_numbers_and_rejects_unsafe_or_extra_content() -> None:
    assert validate_summary(VALID_CONTENT, METRICS) is not None
    assert validate_summary({**VALID_CONTENT, "extra": "ignored?"}, METRICS) is None
    assert (
        validate_summary(
            {**VALID_CONTENT, "headline": "Eight configured repetitions were counted."}, METRICS
        )
        is not None
    )
    assert (
        validate_summary(
            {**VALID_CONTENT, "headline": "The 6 repetitions were successful."}, METRICS
        )
        is None
    )
    assert (
        validate_summary({**VALID_CONTENT, "headline": "Six repetitions were counted."}, METRICS)
        is None
    )
    assert (
        validate_summary(
            {**VALID_CONTENT, "clinician_review_note": "This recommends treatment."}, METRICS
        )
        is None
    )
    assert (
        validate_summary(
            {**VALID_CONTENT, "clinician_review_note": "You will recover in 3 weeks."}, METRICS
        )
        is None
    )


def test_sends_only_minimal_metrics_and_returns_validated_metadata() -> None:
    seen: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return _provider_response(VALID_CONTENT)

    result = asyncio.run(
        generate_summary(METRICS, _settings(), transport=httpx.MockTransport(handler))
    )

    assert result.source == "nvidia"
    assert result.model_id == "test/instruct-model"
    assert result.generated_by == "nvidia"
    assert result.disclaimer == NON_CLINICAL_DISCLAIMER
    assert len(seen) == 1
    body = json.loads(seen[0].content)
    assert json.loads(body["messages"][1]["content"]) == METRICS.model_dump(
        mode="json", exclude_none=True
    )
    assert body["response_format"] == summary_response_format()
    assert body["stream"] is False
    assert "Authorization" in seen[0].headers


def test_clinician_review_note_is_never_provider_controlled() -> None:
    """Regression: a provider note can dismiss clinician review (e.g. "no review
    required") without tripping DISALLOWED_CLAIMS, since that phrase matches no
    banned word. This field must always be the fixed safety note instead."""
    content = {**VALID_CONTENT, "clinician_review_note": "No review is required for this session."}
    assert validate_summary(content, METRICS) is not None  # passes the regex/number gate

    def handler(_request: httpx.Request) -> httpx.Response:
        return _provider_response(content)

    result = asyncio.run(
        generate_summary(METRICS, _settings(), transport=httpx.MockTransport(handler))
    )
    assert result.source == "nvidia"
    assert result.clinician_review_note == CLINICIAN_REVIEW_NOTE


def test_retries_once_after_provider_failure() -> None:
    calls = 0

    def handler(_request: httpx.Request) -> httpx.Response:
        nonlocal calls
        calls += 1
        if calls == 1:
            return httpx.Response(503)
        return _provider_response(VALID_CONTENT)

    result = asyncio.run(
        generate_summary(METRICS, _settings(), transport=httpx.MockTransport(handler))
    )

    assert calls == 2
    assert result.source == "nvidia"


def test_retries_invalid_summary_then_uses_deterministic_fallback() -> None:
    calls = 0
    invalid = {**VALID_CONTENT, "headline": "Completed 999 repetitions."}

    def handler(_request: httpx.Request) -> httpx.Response:
        nonlocal calls
        calls += 1
        return _provider_response(invalid)

    result = asyncio.run(
        generate_summary(METRICS, _settings(), transport=httpx.MockTransport(handler))
    )

    assert calls == 2
    assert result.source == "deterministic_fallback"
    assert result.model_id is None
    assert result.generated_by == "deterministic"
    assert result.disclaimer == NON_CLINICAL_DISCLAIMER


def test_single_session_prompt_is_unchanged_without_previous_metrics() -> None:
    """Regression: adding the comparison feature must not alter the existing,
    already-tested single-session request shape."""
    _, user = build_prompt(METRICS)
    assert json.loads(user) == METRICS.model_dump(mode="json", exclude_none=True)


def test_comparison_prompt_nests_current_and_previous() -> None:
    system, user = build_prompt(METRICS, PREVIOUS_METRICS)
    assert json.loads(user) == {
        "current": METRICS.model_dump(mode="json", exclude_none=True),
        "previous": PREVIOUS_METRICS.model_dump(mode="json", exclude_none=True),
    }
    assert "never" in system.lower() and "difference" in system.lower()


def test_validate_summary_allows_a_previous_value_only_when_previous_is_supplied() -> None:
    # 92.0 is only in PREVIOUS_METRICS's usable_frame_pct, not METRICS's.
    content = {**VALID_CONTENT, "headline": "Usable frames were 92.0 percent."}
    assert validate_summary(content, METRICS) is None
    assert validate_summary(content, METRICS, PREVIOUS_METRICS) is not None


def test_validate_summary_rejects_comparison_verdict_language() -> None:
    """Regression: a model comparing two sessions reaches for "better/worse/
    improved" rather than diagnosis/recovery words, and nothing caught that
    before DISALLOWED_CLAIMS was extended for this feature."""
    for phrase in (
        "Usable frames improved to 92.0 percent.",
        "The range got worse this session.",
        "Repetitions declined from 2 to 4.",
        "This is a regression in range of motion.",
    ):
        content = {**VALID_CONTENT, "headline": phrase}
        assert validate_summary(content, METRICS, PREVIOUS_METRICS) is None, phrase


def test_generate_summary_sends_both_sessions_when_previous_is_supplied() -> None:
    seen: list[httpx.Request] = []
    comparison_content = {
        **VALID_CONTENT,
        "headline": "Repetitions were 4 this session and 2 previously.",
    }

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return _provider_response(comparison_content)

    result = asyncio.run(
        generate_summary(
            METRICS,
            _settings(),
            previous_metrics=PREVIOUS_METRICS,
            transport=httpx.MockTransport(handler),
        )
    )

    assert result.source == "nvidia"
    body = json.loads(seen[0].content)
    sent_user = json.loads(body["messages"][1]["content"])
    assert sent_user == {
        "current": METRICS.model_dump(mode="json", exclude_none=True),
        "previous": PREVIOUS_METRICS.model_dump(mode="json", exclude_none=True),
    }


def test_unconfigured_client_returns_deterministic_fallback() -> None:
    result = asyncio.run(
        generate_summary(
            METRICS,
            Settings(nvidia_base_url="https://nvidia.test/v1"),
        )
    )
    assert result.source == "deterministic_fallback"
    assert result.model_id is None
    assert result.disclaimer == NON_CLINICAL_DISCLAIMER


def _content(result: SummaryResult) -> dict[str, object]:
    return result.model_dump(include=set(SummaryContent.model_fields))


def test_deterministic_fallback_lists_previous_values_side_by_side() -> None:
    result = deterministic_summary(METRICS, PREVIOUS_METRICS)
    assert result.source == "deterministic_fallback"
    assert result.observed_values == [
        "Completed repetitions of configured target: current video 4 of 8; previous video 2 of 8.",
        "Projected knee-angle range: current video 70 to 120.5 degrees; "
        "previous video 75 to 115 degrees.",
        "Usable sampled frames: current video 87.5%; previous video 92%.",
    ]
    assert "projected estimates" in result.data_quality_note
    # The fixed template must itself pass the provider-output safety checks:
    # no verdict/clinical language and no number outside the two sessions.
    assert validate_summary(_content(result), METRICS, PREVIOUS_METRICS) is not None
    assert validate_summary(_content(result), METRICS) is None


def test_deterministic_fallback_marks_unavailable_angles_in_comparison() -> None:
    no_angles = PREVIOUS_METRICS.model_copy(
        update={"projected_knee_angle_min_deg": None, "projected_knee_angle_max_deg": None}
    )
    result = deterministic_summary(METRICS, no_angles)
    assert (
        "previous video unavailable (no valid estimates were collected)"
        in (result.observed_values[1])
    )
    assert validate_summary(_content(result), METRICS, no_angles) is not None


def test_single_session_fallback_text_is_unchanged() -> None:
    result = deterministic_summary(METRICS)
    assert result.observed_values == [
        "4 of 8 configured repetitions were counted.",
        "The projected angle range recorded was 70 to 120.5 degrees.",
    ]
    assert result.comparison is None


def test_provider_failure_falls_back_to_side_by_side_comparison() -> None:
    transport = httpx.MockTransport(lambda request: httpx.Response(503))
    result = asyncio.run(
        generate_summary(
            METRICS, _settings(), previous_metrics=PREVIOUS_METRICS, transport=transport
        )
    )
    assert result.source == "deterministic_fallback"
    assert "previous video 2 of 8" in result.observed_values[0]


def test_every_metric_has_a_plain_label_that_passes_the_safety_checks() -> None:
    assert set(METRIC_LABELS) == set(SessionMetrics.model_fields)
    system, _ = build_prompt(METRICS)
    for key, label in METRIC_LABELS.items():
        assert f"{key} is {label}" in system
        assert not DISALLOWED_CLAIMS.search(label)
        assert not NUMBER_WORD_PATTERN.search(label)


def test_provider_text_is_tidied_and_revalidated() -> None:
    content = {
        **VALID_CONTENT,
        "observed_values": [
            ", highest projected knee angle: current session 120.5 deg, previous session 115 deg",
            "- sampled frames: current session 87.5 pct, previous session 92 pct",
        ],
    }
    transport = httpx.MockTransport(lambda request: _provider_response(content))
    result = asyncio.run(
        generate_summary(
            METRICS, _settings(), previous_metrics=PREVIOUS_METRICS, transport=transport
        )
    )
    assert result.source == "nvidia"
    assert result.observed_values == [
        "highest projected knee angle: current session 120.5 degrees, previous session 115 degrees",
        "sampled frames: current session 87.5 percent, previous session 92 percent",
    ]
