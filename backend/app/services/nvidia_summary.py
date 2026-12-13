"""Session report: deterministic measurements plus a constrained AI overview.

Every number in the report (headline, measurement lines, data-quality note)
is generated here from the canonical stored metrics, so each value is exactly
what the session recorded and the layout is the same for every session.
Quality flags are explained in plain words here too; they are never sent to
the provider.

The language model contributes one thing: a short plain-language overview
(``what_was_measured``) explaining what was measured and how to read the
values. It must contain no numbers at all, so it cannot invent or misstate a
figure, and it must pass the safety and readability checks below. Otherwise a
fixed overview is used and the report is marked ``deterministic_fallback``.
Only validated numeric metrics are sent to the provider: never frames,
keypoints, flags or identifiers.
"""

from __future__ import annotations

import json
import logging
import re
from collections.abc import Iterable
from typing import Any

import httpx
from pydantic import BaseModel, ConfigDict

from ..core.config import Settings
from ..schemas.summary import SummaryResult
from .exercise_catalog import Exercise, require_exercise
from .schemas_metrics import SessionMetrics

_logger = logging.getLogger(__name__)

NON_CLINICAL_DISCLAIMER = (
    "RehabLoop provides non-clinical measurements; "
    "a qualified clinician interprets this information."
)
# Fixed, never model-generated: a provider could phrase this field as
# dismissing clinician review without tripping DISALLOWED_CLAIMS.
CLINICIAN_REVIEW_NOTE = (
    "The assigned physiotherapist can review this session alongside the care plan."
)

# Concepts the report must never express, including common inflections, while
# allowing ordinary phrases such as "a clinician can review this session".
# better/worse/improv*/declin*/regress* cover the words a model reaches for when
# two sessions are side by side; AGENTS.md requires values to be reported as
# values, never as whether the patient got better or worse.
DISALLOWED_CLAIMS = re.compile(
    r"\b(?:diagnos\w*|treat\w*|prescri\w*|medicat\w*|prognos\w*|recover\w*|"
    r"adv(?:ice|is\w*)|suggest\w*|recommend\w*|should|must|ought|try|"
    r"progress(?:ion|ive|ed)?\s+(?:the\s+)?exercise|new\s+exercise|"
    r"increase\s+(?:the\s+)?(?:reps|load|range)|decrease\s+(?:the\s+)?(?:reps|load|range)|"
    r"medically\s+safe|safe|unsafe|danger\w*|injur\w*|treatment\s+effectiveness|"
    r"better|worse|worsen\w*|improv\w*|declin\w*|regress\w*)\b",
    re.IGNORECASE,
)
NUMBER_PATTERN = re.compile(r"(?<![\w.])-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?(?![\w.])")
_ANY_DIGIT = re.compile(r"\d")
NUMBER_WORDS = (
    "zero one two three four five six seven eight nine ten eleven twelve thirteen "
    "fourteen fifteen sixteen seventeen eighteen nineteen twenty thirty forty fifty "
    "sixty seventy eighty ninety hundred thousand"
).split()
NUMBER_WORD_PATTERN = re.compile(r"\b(?:" + "|".join(NUMBER_WORDS) + r")\b", re.IGNORECASE)
_SNAKE_CASE = re.compile(r"\b[a-z]+_[a-z_]+\b")
_WORD = re.compile(r"[A-Za-z][A-Za-z'-]*")

# Plain-language explanations of quality flags, most important first. Flags
# never reach the provider; unknown flags get a generic sentence rather than
# being hidden or shown as raw codes.
FLAG_NOTES: tuple[tuple[frozenset[str], str], ...] = (
    (
        frozenset({"SIMULATED_INPUT"}),
        "This session was recorded from synthetic test input, not a live camera.",
    ),
    (
        frozenset({"PROCESSING_STATE_LOST"}),
        "Processing was interrupted by a server restart, so these values cover only part "
        "of the session.",
    ),
    (
        frozenset({"NO_VALID_FRAMES"}),
        "No sampled frame passed the quality checks, so no movement could be measured.",
    ),
    (
        frozenset({"TEMPORAL_GAP"}),
        "Frames stopped arriving for a moment, so tracking paused and resumed at the next "
        "rest position.",
    ),
    (
        frozenset({"LANDMARK_CONFIDENCE_LOW", "LANDMARKS_MISSING", "REQUIRED_LANDMARK_MISSING"}),
        "Some frames were left out because the {joints} could not be located reliably.",
    ),
    (
        frozenset({"LANDMARK_DISCONTINUITY"}),
        "Some frames were left out because the detected joints jumped between frames.",
    ),
    (
        frozenset({"PERSON_COUNT_NOT_ONE"}),
        "Some frames were left out because no person, or more than a single person, was detected.",
    ),
    (
        frozenset({"MODEL_VERSION_MISMATCH", "MAPPING_VERSION_MISMATCH"}),
        "Some frames were left out because they came from a different pose-model version.",
    ),
    (
        frozenset({"NON_MONOTONIC_TIMESTAMP"}),
        "Some frames arrived out of order and were left out.",
    ),
    (
        frozenset({"PROJECTED_ANGLE_UNAVAILABLE", "MEASUREMENT_UNAVAILABLE"}),
        "Some frames did not yield a knee-angle estimate.",
    ),
    (
        frozenset({"REP_EVENTS_NOT_STORED"}),
        "Timings for individual repetitions were not saved for this session.",
    ),
    (
        frozenset({"CAMERA_SIDE_VIEW_ASSUMED"}),
        "The measurements assume a side-on camera view.",
    ),
    (
        frozenset({"CAMERA_VIEW_ASSUMED"}),
        "The measurements assume the camera view recorded in the protocol.",
    ),
)
_KNOWN_FLAGS = frozenset().union(*(codes for codes, _ in FLAG_NOTES))


# Kept as a module constant for existing importers/tests: the knee-specific
# wording. Reports for other exercises use _angle_note instead.
ANGLE_NOTE = (
    "Knee angles are rounded 2D estimates projected from a single camera view, not "
    "clinical measurements."
)


def _exercise(metrics: SessionMetrics) -> Exercise:
    try:
        return require_exercise(metrics.exercise_type or "knee_extension")
    except KeyError:
        return require_exercise("knee_extension")


def _joint_label(metrics: SessionMetrics) -> str:
    return _exercise(metrics).measured_joint or "knee"


def _joint_title(metrics: SessionMetrics) -> str:
    return _joint_label(metrics).capitalize()


def _angle_note(metrics: SessionMetrics) -> str:
    return (
        f"{_joint_title(metrics)} angles are rounded 2D estimates projected from a "
        "single camera view, not clinical measurements."
    )


def _default_overview(metrics: SessionMetrics, comparing: bool) -> str:
    exercise_id = metrics.exercise_type or "knee_extension"
    if exercise_id == "knee_extension":
        base = DEFAULT_OVERVIEW
    else:
        exercise = _exercise(metrics)
        name = exercise.name.lower()
        joint = _joint_label(metrics).lower()
        base = (
            f"RehabLoop counted completed {name} repetitions against the target set in "
            f"the protocol and estimated the {joint} angle in each usable video frame. "
            "Only frames that passed the landmark quality checks were used."
        )
    if comparing:
        return base + (
            " Each value is listed next to the same measure from the previous session "
            "on the same protocol, exactly as recorded; no difference has been calculated."
        )
    return base


DEFAULT_OVERVIEW = (
    "RehabLoop counted completed knee-extension repetitions against the target set in "
    "the protocol and estimated the knee angle in each usable video frame. Only frames "
    "that passed the landmark quality checks were used."
)
DEFAULT_COMPARISON_OVERVIEW = (
    DEFAULT_OVERVIEW + " Each value is listed next to the same measure from the previous "
    "session on the same protocol, exactly as recorded; no difference has been calculated."
)


class ProviderOverview(BaseModel):
    """The only content the provider is asked to produce."""

    model_config = ConfigDict(extra="forbid", strict=True)

    overview: str


def _value(number: float | int) -> str:
    return f"{number:g}"


def display_number(number: float | int) -> str:
    """A stored value formatted exactly as the report shows it.

    Public so other deterministic records (the review record) format values
    identically to the summary report.
    """
    return _value(number)


# Shown in place of an angle when the session produced no valid estimate.
ANGLE_UNAVAILABLE = "not available (no valid angle estimates)"
UNKNOWN_FLAGS_NOTE = "Additional quality flags were recorded for this session."


def _angle_range(metrics: SessionMetrics) -> str | None:
    low = (
        metrics.projected_angle_min_deg
        if metrics.projected_angle_min_deg is not None
        else metrics.projected_knee_angle_min_deg
    )
    high = (
        metrics.projected_angle_max_deg
        if metrics.projected_angle_max_deg is not None
        else metrics.projected_knee_angle_max_deg
    )
    if low is None or high is None:
        return None
    return f"{_value(low)} to {_value(high)} degrees"


def _row(label: str, current: str, previous: str | None, comparing: bool) -> str:
    if not comparing:
        return f"{label}: {current}."
    return f"{label}: {current} (previous session: {previous or 'not recorded'})."


def report_values(metrics: SessionMetrics, previous: SessionMetrics | None = None) -> list[str]:
    """Measurement lines in the follow-up layout, current value first.

    Values are the stored numbers, unrounded beyond storage; nothing is
    derived from the difference between sessions.
    """
    comparing = previous is not None
    unavailable = ANGLE_UNAVAILABLE
    rows = [
        _row(
            "Repetitions counted",
            f"{metrics.completed_reps} of {metrics.target_reps} target",
            f"{previous.completed_reps}" if previous else None,
            comparing,
        ),
        _row(
            f"Projected {_joint_label(metrics).lower()}-angle range",
            _angle_range(metrics) or unavailable,
            (_angle_range(previous) or "not available") if previous else None,
            comparing,
        ),
        _row(
            "Frames that passed quality checks",
            f"{_value(metrics.usable_frame_pct)}%",
            f"{_value(previous.usable_frame_pct)}%" if previous else None,
            comparing,
        ),
    ]
    previous_median = previous.median_rep_duration_seconds if previous else None
    if metrics.median_rep_duration_seconds is not None or previous_median is not None:
        rows.append(
            _row(
                "Median time per repetition",
                f"{_value(metrics.median_rep_duration_seconds)} seconds"
                if metrics.median_rep_duration_seconds is not None
                else "not available",
                f"{_value(previous_median)} seconds" if previous_median is not None else None,
                comparing,
            )
        )
    if metrics.session_duration_seconds:
        previous_duration = previous.session_duration_seconds if previous else None
        rows.append(
            _row(
                "Recording length",
                f"{_value(metrics.session_duration_seconds)} seconds",
                f"{_value(previous_duration)} seconds" if previous_duration else None,
                comparing,
            )
        )
    return rows


def report_headline(metrics: SessionMetrics, previous: SessionMetrics | None = None) -> str:
    if not metrics.usable_frame_pct:
        return "No measurable movement was recorded in this session"
    headline = f"{metrics.completed_reps} of {metrics.target_reps} target repetitions counted"
    if previous is not None:
        headline += f", compared with {previous.completed_reps} in the previous session"
    return headline


def usable_frames_note(usable_frame_pct: float) -> str:
    return f"{_value(usable_frame_pct)}% of sampled frames passed the landmark quality checks."


def flag_notes(quality_flags: Iterable[str], exercise_type: str = "knee_extension") -> list[str]:
    """Plain-English sentences for quality flags, in FLAG_NOTES order; unknown
    flags get one generic sentence rather than being hidden or shown raw."""
    flags = set(quality_flags)
    joints = "hip, knee or ankle" if exercise_type == "knee_extension" else "the required joints"
    notes = [note.format(joints=joints) for codes, note in FLAG_NOTES if flags & codes]
    if flags - _KNOWN_FLAGS:
        notes.append(UNKNOWN_FLAGS_NOTE)
    return notes


def quality_note(metrics: SessionMetrics, quality_flags: Iterable[str] = ()) -> str:
    sentences = [
        usable_frames_note(metrics.usable_frame_pct),
        *flag_notes(quality_flags, metrics.exercise_type or "knee_extension"),
    ]
    if (
        metrics.projected_angle_min_deg is not None
        or metrics.projected_knee_angle_min_deg is not None
    ):
        sentences.append(_angle_note(metrics))
    return " ".join(sentences)


def build_report(
    metrics: SessionMetrics,
    previous_metrics: SessionMetrics | None,
    quality_flags: Iterable[str],
    *,
    overview: str | None,
    model_id: str | None,
) -> SummaryResult:
    from_model = overview is not None
    fallback = _default_overview(metrics, comparing=previous_metrics is not None)
    return SummaryResult(
        headline=report_headline(metrics, previous_metrics),
        what_was_measured=overview if overview is not None else fallback,
        observed_values=report_values(metrics, previous_metrics),
        data_quality_note=quality_note(metrics, quality_flags),
        clinician_review_note=CLINICIAN_REVIEW_NOTE,
        source="nvidia" if from_model else "deterministic_fallback",
        model_id=model_id if from_model else None,
        disclaimer=NON_CLINICAL_DISCLAIMER,
        generated_by="nvidia" if from_model else "deterministic",
    )


def deterministic_summary(
    metrics: SessionMetrics,
    previous_metrics: SessionMetrics | None = None,
    quality_flags: Iterable[str] = (),
) -> SummaryResult:
    """The full report without the provider; never claims persistence."""
    return build_report(metrics, previous_metrics, quality_flags, overview=None, model_id=None)


def build_prompt(
    metrics: SessionMetrics, previous_metrics: SessionMetrics | None = None
) -> tuple[str, str]:
    """Prompt for the overview only. The user message holds numeric metrics only."""
    if metrics.exercise_type == "knee_extension":
        system = (
            "You write the overview paragraph of a movement-measurement report from a home "
            "knee-extension exercise app. The report already lists every measured value, so "
            "do not repeat them. In two or three short, plain-English sentences (60 words at "
            "most), explain "
            "what was measured and how to read the values: completed repetitions are counted "
            "against the target set in the exercise protocol, the knee angle is a projected "
            "estimate from a single camera view rather than a clinical measurement, and only "
            "video frames that passed quality checks are used. You may say in words how much of "
            "the recording was usable, for example most of it or about half of it. "
            "Do not write any numbers, digits or number words. Do not judge or rank the "
            "values, and do not describe them as good, bad, normal or abnormal. Do not "
            "diagnose, give advice, or mention treatment, medication, recovery, safety or "
            "injury. Write in a neutral third person for a patient and their physiotherapist, "
            "and describe the report as a record of measurements, not as a performance. "
            "Never use the snake_case field names. Return a JSON object with a single key, "
            "overview, whose value is the paragraph."
        )
    else:
        exercise = _exercise(metrics)
        joint = _joint_label(metrics)
        system = (
            "You write the overview paragraph of a movement-measurement report from a home "
            f"{exercise.name.lower()} exercise app. The report already lists every measured "
            "value, so do not repeat them. In two or three short, plain-English sentences "
            "(60 words at most), explain what was measured and how to read the values: "
            "completed repetitions are counted against the target set in the exercise "
            f"protocol, the {joint.lower()} angle is a projected estimate from a single "
            "camera view rather than a clinical measurement, and only video frames that "
            "passed quality checks are used. You may say in words how much of the recording "
            "was usable, for example most of it or about half of it. Do not write any "
            "numbers, digits or number words. Do not judge or rank the values, and do not "
            "describe them as good, bad, normal or abnormal. Do not diagnose, give advice, "
            "or mention treatment, medication, recovery, safety or injury. Write in a "
            "neutral third person for a patient and their physiotherapist, and describe the "
            "report as a record of measurements, not as a performance. Never use the "
            "snake_case field names. Return a JSON object with a single key, overview, "
            "whose value is the paragraph."
        )
    payload: dict[str, Any] = {"current": metrics.model_dump(mode="json", exclude_none=True)}
    if previous_metrics is not None:
        system += (
            " The report lists each value next to the previous session on the same protocol; "
            "you may say that, but do not compare the values or say which is higher or lower."
        )
        payload["previous"] = previous_metrics.model_dump(mode="json", exclude_none=True)
    return system, json.dumps(payload, sort_keys=True, separators=(",", ":"))


def overview_response_format() -> dict[str, Any]:
    return {
        "type": "json_schema",
        "json_schema": {
            "name": "rehabloop_overview",
            "strict": True,
            "schema": ProviderOverview.model_json_schema(),
        },
    }


def validate_overview(text: str) -> str | None:
    """Accept only a short, readable, number-free, non-clinical paragraph."""
    overview = " ".join(text.split())
    words = _WORD.findall(overview)
    sentences = [part for part in re.split(r"(?<=[.!?])\s+", overview) if part]
    if not 15 <= len(words) <= 70 or not 1 <= len(sentences) <= 4:
        return None
    if not overview[0].isupper() or overview[-1] != ".":
        return None
    if (
        _ANY_DIGIT.search(overview)
        or NUMBER_WORD_PATTERN.search(overview)
        or DISALLOWED_CLAIMS.search(overview)
        or _SNAKE_CASE.search(overview)
    ):
        return None
    # A comma-separated label dump ("completed repetitions, median repetition
    # duration, highest projected knee angle, ...") is not an explanation.
    if overview.count(",") > max(3, len(words) // 8):
        return None
    return overview


async def generate_summary(
    metrics: SessionMetrics,
    settings: Settings,
    *,
    previous_metrics: SessionMetrics | None = None,
    quality_flags: Iterable[str] = (),
    transport: httpx.AsyncBaseTransport | None = None,
) -> SummaryResult:
    """Ask the provider for the overview (one retry), else use the fixed overview.

    The measurements, headline and quality note are identical either way.
    """
    flags = list(quality_flags)
    if not settings.nvidia_api_key.get_secret_value() or not settings.nvidia_model_id:
        return deterministic_summary(metrics, previous_metrics, flags)

    system, user = build_prompt(metrics, previous_metrics)
    timeout = httpx.Timeout(connect=5.0, read=15.0, write=5.0, pool=5.0)
    for attempt in range(2):
        try:
            async with httpx.AsyncClient(timeout=timeout, transport=transport) as client:
                response = await client.post(
                    f"{settings.nvidia_base_url.rstrip('/')}/chat/completions",
                    headers={
                        "Authorization": f"Bearer {settings.nvidia_api_key.get_secret_value()}"
                    },
                    json={
                        "model": settings.nvidia_model_id,
                        "messages": [
                            {"role": "system", "content": system},
                            {"role": "user", "content": user},
                        ],
                        "response_format": overview_response_format(),
                        "stream": False,
                        "temperature": 0.2,
                        "max_tokens": 300,
                    },
                )
                response.raise_for_status()
                raw_content = response.json()["choices"][0]["message"]["content"]
            parsed = ProviderOverview.model_validate(json.loads(raw_content))
            overview = validate_overview(parsed.overview)
            if overview is None:
                # Never log the text itself; it is unvalidated provider output.
                _logger.warning(
                    "NVIDIA overview rejected by validation (model=%s, attempt=%d)",
                    settings.nvidia_model_id,
                    attempt + 1,
                )
                continue
            return build_report(
                metrics,
                previous_metrics,
                flags,
                overview=overview,
                model_id=settings.nvidia_model_id,
            )
        except Exception as exc:  # noqa: BLE001 - any provider/parsing failure retries once
            status = exc.response.status_code if isinstance(exc, httpx.HTTPStatusError) else None
            _logger.warning(
                "NVIDIA overview attempt %d/2 failed (model=%s, error=%s, status=%s)",
                attempt + 1,
                settings.nvidia_model_id,
                type(exc).__name__,
                status,
            )
    _logger.warning(
        "NVIDIA overview unavailable after 2 attempts (model=%s); using fixed overview",
        settings.nvidia_model_id,
    )
    return deterministic_summary(metrics, previous_metrics, flags)
