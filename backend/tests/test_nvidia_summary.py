"""Session report: deterministic measurements plus a constrained, mocked AI overview."""

from __future__ import annotations

import asyncio
import json
from decimal import Decimal

import httpx
import pytest
from app.core.config import Settings
from app.services.nvidia_summary import (
    CLINICIAN_REVIEW_NOTE,
    DEFAULT_COMPARISON_OVERVIEW,
    DEFAULT_OVERVIEW,
    DISALLOWED_CLAIMS,
    NON_CLINICAL_DISCLAIMER,
    NUMBER_PATTERN,
    NUMBER_WORD_PATTERN,
    build_prompt,
    deterministic_summary,
    generate_summary,
    quality_note,
    report_headline,
    report_values,
    validate_overview,
)
from app.services.schemas_metrics import SessionMetrics
from scripts.nvidia_smoke_test import LiveSmokeFailure, select_summary_model

METRICS = SessionMetrics(
    completed_reps=7,
    target_reps=8,
    projected_knee_angle_min_deg=75.0,
    projected_knee_angle_max_deg=119.5,
    projected_range_deg=44.5,
    target_range_hit_count=8,
    usable_frame_pct=99.4,
    median_rep_duration_seconds=2.3,
    session_duration_seconds=24.8,
)
PREVIOUS_METRICS = SessionMetrics(
    completed_reps=9,
    target_reps=8,
    projected_knee_angle_min_deg=75.0,
    projected_knee_angle_max_deg=119.5,
    projected_range_deg=44.5,
    target_range_hit_count=9,
    usable_frame_pct=99.5,
    median_rep_duration_seconds=2.3,
    session_duration_seconds=29.8,
)
NO_FRAMES = SessionMetrics(
    completed_reps=0, target_reps=8, target_range_hit_count=0, usable_frame_pct=0.0
)
GOOD_OVERVIEW = (
    "RehabLoop counted completed repetitions against the protocol target and estimated "
    "the knee angle from a single camera view. Most of the recording passed the quality "
    "checks, and each value is listed next to the previous session."
)


def _settings() -> Settings:
    return Settings(
        nvidia_api_key="test-key",
        nvidia_model_id="test/instruct-model",
        nvidia_base_url="https://nvidia.test/v1",
    )


def _provider(content: object) -> httpx.Response:
    return httpx.Response(200, json={"choices": [{"message": {"content": json.dumps(content)}}]})


def _report_text(result: object) -> str:
    return " ".join(
        [
            result.headline,  # type: ignore[attr-defined]
            result.what_was_measured,  # type: ignore[attr-defined]
            *result.observed_values,  # type: ignore[attr-defined]
            result.data_quality_note,  # type: ignore[attr-defined]
        ]
    )


def test_live_model_selection_excludes_instruct_named_translation_models() -> None:
    catalog = ["nvidia/riva-translate-4b-instruct-v2", "nvidia/nemotron-3.5-bolt-e4b"]
    assert select_summary_model(catalog) == "nvidia/nemotron-3.5-bolt-e4b"
    with pytest.raises(LiveSmokeFailure, match="not_schema_approved"):
        select_summary_model(catalog, "nvidia/riva-translate-4b-instruct-v2")


def test_single_session_report_lines() -> None:
    assert report_headline(METRICS) == "7 of 8 target repetitions counted"
    assert report_values(METRICS) == [
        "Repetitions counted: 7 of 8 target.",
        "Projected knee-angle range: 75 to 119.5 degrees.",
        "Frames that passed quality checks: 99.4%.",
        "Median time per repetition: 2.3 seconds.",
        "Recording length: 24.8 seconds.",
    ]


def test_comparison_report_lists_previous_values_without_a_difference() -> None:
    assert report_headline(METRICS, PREVIOUS_METRICS) == (
        "7 of 8 target repetitions counted, compared with 9 in the previous session"
    )
    assert report_values(METRICS, PREVIOUS_METRICS) == [
        "Repetitions counted: 7 of 8 target (previous session: 9).",
        "Projected knee-angle range: 75 to 119.5 degrees (previous session: 75 to 119.5 degrees).",
        "Frames that passed quality checks: 99.4% (previous session: 99.5%).",
        "Median time per repetition: 2.3 seconds (previous session: 2.3 seconds).",
        "Recording length: 24.8 seconds (previous session: 29.8 seconds).",
    ]


def test_missing_measurements_are_explicit_not_filled() -> None:
    assert report_headline(NO_FRAMES) == "No measurable movement was recorded in this session"
    assert report_values(NO_FRAMES, METRICS) == [
        "Repetitions counted: 0 of 8 target (previous session: 7).",
        "Projected knee-angle range: not available (no valid angle estimates) "
        "(previous session: 75 to 119.5 degrees).",
        "Frames that passed quality checks: 0% (previous session: 99.4%).",
        "Median time per repetition: not available (previous session: 2.3 seconds).",
    ]


def test_quality_note_explains_flags_in_plain_words() -> None:
    note = quality_note(METRICS, ["SIMULATED_INPUT", "TEMPORAL_GAP", "CAMERA_SIDE_VIEW_ASSUMED"])
    assert note.startswith("99.4% of sampled frames passed the landmark quality checks.")
    assert "synthetic test input" in note
    assert "tracking paused" in note
    assert "side-on camera view" in note
    assert "2D estimates" in note
    assert "_" not in note  # never a raw flag code
    assert "Additional quality flags" in quality_note(METRICS, ["SOME_NEW_FLAG"])
    # No angles were estimated, so no angle caveat; the missing data is stated.
    empty = quality_note(NO_FRAMES, ["NO_VALID_FRAMES"])
    assert "no movement could be measured" in empty and "2D estimates" not in empty


@pytest.mark.parametrize("previous", [None, PREVIOUS_METRICS, NO_FRAMES])
@pytest.mark.parametrize("current", [METRICS, NO_FRAMES])
def test_report_text_is_safe_and_every_number_is_a_stored_value(
    current: SessionMetrics, previous: SessionMetrics | None
) -> None:
    flags = ["SIMULATED_INPUT", "TEMPORAL_GAP", "PROCESSING_STATE_LOST", "NO_VALID_FRAMES"]
    text = _report_text(deterministic_summary(current, previous, flags))
    assert not DISALLOWED_CLAIMS.search(text)
    assert not NUMBER_WORD_PATTERN.search(text)
    stored = {
        Decimal(str(value))
        for metrics in (current, previous)
        if metrics is not None
        for value in metrics.model_dump().values()
        if isinstance(value, (int, float)) and not isinstance(value, bool)
    }
    assert {Decimal(token) for token in NUMBER_PATTERN.findall(text)} <= stored


def test_prompt_sends_only_numeric_metrics_and_bans_numbers_in_output() -> None:
    system, user = build_prompt(METRICS)
    assert json.loads(user) == {"current": METRICS.model_dump(mode="json", exclude_none=True)}
    assert "Do not write any numbers" in system
    _, both = build_prompt(NO_FRAMES, PREVIOUS_METRICS)
    payload = json.loads(both)
    assert payload["previous"] == PREVIOUS_METRICS.model_dump(mode="json", exclude_none=True)
    assert "projected_knee_angle_min_deg" not in payload["current"]  # None is omitted


@pytest.mark.parametrize(
    "text",
    [
        "completed repetitions, median repetition duration, highest projected knee angle, "
        "lowest projected knee angle, projected knee-angle range, session duration, times "
        "the configured target angle range was reached.",
        GOOD_OVERVIEW.replace("Most of", "About 99 percent of"),
        GOOD_OVERVIEW.replace("Most of", "Nine tenths of"),
        GOOD_OVERVIEW + " The movement looks better than last time.",
        GOOD_OVERVIEW + " This suggests the knee is recovering.",
        GOOD_OVERVIEW + " The exercise is safe to continue.",
        GOOD_OVERVIEW.replace("repetitions", "completed_reps"),
        "Completed repetitions of seven.",
        GOOD_OVERVIEW.rstrip("."),
        "word " * 75 + "end.",
    ],
)
def test_overview_validation_rejects_unreadable_or_unsafe_text(text: str) -> None:
    assert validate_overview(text) is None


def test_overview_validation_accepts_a_plain_explanation() -> None:
    assert validate_overview("  " + GOOD_OVERVIEW.replace(" ", "  ") + "\n") == GOOD_OVERVIEW


def test_provider_writes_only_the_overview() -> None:
    requests: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        requests.append(request)
        return _provider({"overview": GOOD_OVERVIEW})

    result = asyncio.run(
        generate_summary(
            METRICS,
            _settings(),
            previous_metrics=PREVIOUS_METRICS,
            quality_flags=["SIMULATED_INPUT"],
            transport=httpx.MockTransport(handler),
        )
    )
    assert result.source == "nvidia" and result.generated_by == "nvidia"
    assert result.model_id == "test/instruct-model"
    assert result.what_was_measured == GOOD_OVERVIEW
    # Everything else is the deterministic report, identical to the fallback.
    fallback = deterministic_summary(METRICS, PREVIOUS_METRICS, ["SIMULATED_INPUT"])
    assert result.headline == fallback.headline
    assert result.observed_values == fallback.observed_values
    assert result.data_quality_note == fallback.data_quality_note
    assert result.clinician_review_note == CLINICIAN_REVIEW_NOTE
    assert result.disclaimer == NON_CLINICAL_DISCLAIMER

    body = json.loads(requests[0].content)
    assert body["response_format"]["json_schema"]["name"] == "rehabloop_overview"
    sent = body["messages"][1]["content"]
    assert "SIMULATED_INPUT" not in sent  # flags never reach the provider
    assert json.loads(sent)["current"] == METRICS.model_dump(mode="json", exclude_none=True)


@pytest.mark.parametrize(
    "content",
    [
        {"overview": "Completed repetitions current session 7 previous session 9."},
        {"overview": GOOD_OVERVIEW, "observed_values": ["Repetitions: 100."]},
        {"headline": "Great session"},
    ],
)
def test_invalid_provider_output_retries_once_then_falls_back(content: object) -> None:
    calls = 0

    def handler(request: httpx.Request) -> httpx.Response:
        nonlocal calls
        calls += 1
        return _provider(content)

    result = asyncio.run(
        generate_summary(
            METRICS,
            _settings(),
            previous_metrics=PREVIOUS_METRICS,
            transport=httpx.MockTransport(handler),
        )
    )
    assert calls == 2
    assert result.source == "deterministic_fallback" and result.model_id is None
    assert result.what_was_measured == DEFAULT_COMPARISON_OVERVIEW
    assert "Repetitions: 100." not in result.observed_values


def test_provider_failure_retries_then_succeeds() -> None:
    responses = iter([httpx.Response(503), _provider({"overview": GOOD_OVERVIEW})])
    result = asyncio.run(
        generate_summary(
            METRICS,
            _settings(),
            transport=httpx.MockTransport(lambda request: next(responses)),
        )
    )
    assert result.source == "nvidia"


def test_unconfigured_provider_uses_the_fixed_overview_without_a_request() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        raise AssertionError("no provider request expected")

    result = asyncio.run(
        generate_summary(
            METRICS,
            Settings(nvidia_base_url="https://nvidia.test/v1"),
            transport=httpx.MockTransport(handler),
        )
    )
    assert result.source == "deterministic_fallback"
    assert result.what_was_measured == DEFAULT_OVERVIEW
    assert result.comparison is None
    assert validate_overview(DEFAULT_OVERVIEW) == DEFAULT_OVERVIEW
    assert validate_overview(DEFAULT_COMPARISON_OVERVIEW) == DEFAULT_COMPARISON_OVERVIEW
