"""Read-only, structured session records for physiotherapist review.

Assembled entirely from stored session data with the same deterministic
helpers as the summary report (``nvidia_summary``), so the two never disagree.
No language model is involved. Every value is the canonical stored metric;
nothing is derived from the difference between sessions, and every sentence
here is fixed text that must never match ``DISALLOWED_CLAIMS``.

Authorization and previous-session selection are delegated to
``SessionService`` so they cannot drift from ``GET /sessions/{id}`` and the
summary: the client never chooses the comparison session.
"""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, datetime
from math import isfinite
from typing import Any

from fastapi import HTTPException

from ..core.auth import AuthUser
from ..schemas.review_record import (
    MeasureRow,
    MeasureValue,
    PreviousSessionRef,
    ProtocolRef,
    RepEventItem,
    RepEventsResponse,
    ReviewContext,
    ReviewContextNote,
    ReviewQuality,
    ReviewRecordResponse,
)
from .exercise_catalog import require_exercise
from .nvidia_summary import (
    ANGLE_UNAVAILABLE,
    CLINICIAN_REVIEW_NOTE,
    NON_CLINICAL_DISCLAIMER,
    display_number,
    flag_notes,
    usable_frames_note,
)
from .session_service import SessionService

SIMULATED_MODEL_VERSION = "fixture-simulated"
SIMULATED_FLAG = "SIMULATED_INPUT"
NOT_AVAILABLE = "not available"

REVIEW_STATEMENT_COMPARISON = (
    "This is a recorded video-session comparison for the physiotherapist to interpret "
    "alongside the patient's full clinical context. Values are listed exactly as recorded, "
    "and no difference between the sessions has been calculated. Clinical assessment and "
    "care-plan decisions remain with the physiotherapist."
)
REVIEW_STATEMENT_SINGLE = (
    "This is a record of one recorded video session for the physiotherapist to interpret "
    "alongside the patient's full clinical context. Values are listed exactly as recorded. "
    "Clinical assessment and care-plan decisions remain with the physiotherapist."
)
COMPARISON_NOTE = (
    "Previous values come from the same patient's latest earlier completed session on the "
    "same protocol version, measured with the same pose model, keypoint mapping and "
    "analytics versions."
)
NO_COMPARISON_NOTE = (
    "No earlier completed session on the same protocol version and measurement versions "
    "was found, so only this video's values are shown."
)
USABLE_FRAMES_MISSING_NOTE = (
    "The share of sampled frames that passed the landmark quality checks was not recorded."
)


@dataclass(frozen=True)
class _Measure:
    key: str
    label: str
    unit: str
    note: str
    display: Callable[[float | int, dict[str, Any]], str]
    missing: str = NOT_AVAILABLE


def _reps_display(value: float | int, metrics: dict[str, Any]) -> str:
    target = _stored_number(metrics, "target_reps")
    if target is None:
        return f"{display_number(value)} counted (target not recorded)"
    return f"{display_number(value)} of {display_number(target)} target"


def _with_unit(unit: str) -> Callable[[float | int, dict[str, Any]], str]:
    return lambda value, _metrics: f"{display_number(value)}{unit}"


# Fixed order and wording. Labels and units match the summary report.
MEASURES: tuple[_Measure, ...] = (
    _Measure(
        "completed_reps",
        "Repetitions counted",
        "repetitions",
        "Counted by the session movement logic against the configured target.",
        _reps_display,
    ),
    _Measure(
        "target_reps",
        "Configured target repetitions",
        "repetitions",
        "Set in the clinician-approved protocol.",
        _with_unit(""),
    ),
    _Measure(
        "projected_knee_angle_min_deg",
        "Lowest projected knee angle (estimate)",
        "degrees",
        "Rounded 2D estimate from one camera view.",
        _with_unit(" degrees"),
        ANGLE_UNAVAILABLE,
    ),
    _Measure(
        "projected_knee_angle_max_deg",
        "Highest projected knee angle (estimate)",
        "degrees",
        "Rounded 2D estimate from one camera view.",
        _with_unit(" degrees"),
        ANGLE_UNAVAILABLE,
    ),
    _Measure(
        "usable_frame_pct",
        "Frames that passed quality checks",
        "percent",
        "Share of sampled frames that passed the configured landmark quality checks.",
        _with_unit("%"),
    ),
    _Measure(
        "median_rep_duration_seconds",
        "Median time per repetition",
        "seconds",
        "Median duration of the counted repetitions.",
        _with_unit(" seconds"),
    ),
    _Measure(
        "session_duration_seconds",
        "Recording length",
        "seconds",
        "Time between the first and last processed frames.",
        _with_unit(" seconds"),
    ),
)
_ANGLE_KEYS = ("projected_knee_angle_min_deg", "projected_knee_angle_max_deg")


def _active_measures(metrics: dict[str, Any]) -> tuple[_Measure, ...]:
    """The measure definitions for a session's exercise.

    Knee sessions keep the exact historical keys and labels. Other exercises
    use the generic projected-angle keys and name their measured joint.
    """
    exercise_type = metrics.get("exercise_type") or "knee_extension"
    if exercise_type == "knee_extension":
        return MEASURES
    exercise = require_exercise(exercise_type)
    joint = exercise.measured_joint
    angle = (
        _Measure(
            "projected_angle_min_deg",
            f"Lowest projected {joint} angle (estimate)",
            "degrees",
            "Rounded 2D estimate from one camera view.",
            _with_unit(" degrees"),
            ANGLE_UNAVAILABLE,
        ),
        _Measure(
            "projected_angle_max_deg",
            f"Highest projected {joint} angle (estimate)",
            "degrees",
            "Rounded 2D estimate from one camera view.",
            _with_unit(" degrees"),
            ANGLE_UNAVAILABLE,
        ),
    )
    return (MEASURES[0], MEASURES[1], *angle, *MEASURES[4:])


def _angle_note(metrics: dict[str, Any]) -> str:
    exercise_type = metrics.get("exercise_type") or "knee_extension"
    joint = require_exercise(exercise_type).measured_joint
    return (
        f"{joint.capitalize()} angles are rounded 2D estimates projected from a "
        "single camera view, not clinical measurements."
    )


def _stored_number(metrics: dict[str, Any], key: str) -> float | int | None:
    """The stored value as-is if it is a finite number, else None (never coerced)."""
    value = metrics.get(key)
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    return value if isfinite(value) else None


def _measure_value(measure: _Measure, metrics: dict[str, Any]) -> MeasureValue:
    value = _stored_number(metrics, measure.key)
    if value is None:
        return MeasureValue(value=None, display=measure.missing)
    return MeasureValue(value=value, display=measure.display(value, metrics))


def _quality_notes(metrics: dict[str, Any], flags: list[str]) -> list[str]:
    """The summary's quality sentences, plus which measures were not recorded."""
    usable = _stored_number(metrics, "usable_frame_pct")
    notes = [
        usable_frames_note(usable) if usable is not None else USABLE_FRAMES_MISSING_NOTE,
        *flag_notes(flags, metrics.get("exercise_type") or "knee_extension"),
    ]
    measures = _active_measures(metrics)
    missing = [m.label for m in measures if _stored_number(metrics, m.key) is None]
    if missing:
        notes.append("No value was recorded for: " + ", ".join(missing) + ".")
    angle_keys = (
        _ANGLE_KEYS
        if metrics.get("exercise_type") in (None, "knee_extension")
        else ("projected_angle_min_deg", "projected_angle_max_deg")
    )
    if any(_stored_number(metrics, key) is not None for key in angle_keys):
        notes.append(_angle_note(metrics))
    return notes


def _is_simulated(session: dict[str, Any]) -> bool:
    return session.get("model_version") == SIMULATED_MODEL_VERSION or SIMULATED_FLAG in (
        session.get("quality_flags") or []
    )


def _metrics(session: dict[str, Any]) -> dict[str, Any]:
    metrics = session.get("metrics")
    return metrics if isinstance(metrics, dict) else {}


def _flags(session: dict[str, Any]) -> list[str]:
    return sorted({str(flag) for flag in session.get("quality_flags") or []})


def _counted_events(rows: list[dict[str, Any]]) -> list[RepEventItem]:
    """Valid stored repetitions in rep_index order; angles re-rounded to 0.1
    degree so they are never shown at more precision than an estimate."""
    events = []
    for row in sorted(rows, key=lambda item: item["rep_index"]):
        if row.get("valid") is False:
            continue
        low, high = row.get("min_angle_deg"), row.get("max_angle_deg")
        events.append(
            RepEventItem(
                rep_index=int(row["rep_index"]),
                start_ms=row.get("start_ms"),
                end_ms=row.get("end_ms"),
                projected_angle_min_deg=round(float(low), 1) if low is not None else None,
                projected_angle_max_deg=round(float(high), 1) if high is not None else None,
            )
        )
    return events


def video_date(started_at: str | None) -> str:
    """YYYY-MM-DD (UTC) of a stored start time, or a plain placeholder."""
    if not started_at:
        return "date not recorded"
    try:
        parsed = datetime.fromisoformat(started_at.replace("Z", "+00:00"))
    except ValueError:
        return "date not recorded"
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=UTC)
    return parsed.astimezone(UTC).date().isoformat()


class ReviewRecordService:
    def __init__(self, sessions: SessionService) -> None:
        self.sessions = sessions
        self.repository = sessions.repository

    def _persisted(self, session: dict[str, Any]) -> bool:
        return bool(session.get("persisted", self.repository.storage_mode == "supabase"))

    async def rep_events(self, user: AuthUser, session_id: str) -> RepEventsResponse:
        session = await self.sessions._get_authorized_session(user, session_id)
        # Events are written only at completion; never read them earlier.
        rows = (
            await self.repository.list_rep_events(session_id)
            if session["status"] == "completed"
            else []
        )
        return RepEventsResponse(
            session_id=session["session_id"],
            session_status=session["status"],
            rep_events=_counted_events(rows),
            simulated=_is_simulated(session),
            persisted=self._persisted(session),
        )

    async def review_record(self, user: AuthUser, session_id: str) -> ReviewRecordResponse:
        session = await self.sessions._get_authorized_session(user, session_id)
        if session["status"] != "completed":
            raise HTTPException(
                status_code=409, detail="Complete the session before requesting its review record"
            )
        protocol = await self.repository.get_protocol(session["protocol_id"])
        previous = await self.sessions._previous_comparable_session(session)
        previous_record = previous[0] if previous is not None else None
        rep_rows = await self.repository.list_rep_events(session_id)

        current_metrics = _metrics(session)
        previous_metrics = _metrics(previous_record) if previous_record is not None else None
        current_flags = _flags(session)
        measures = [
            MeasureRow(
                key=measure.key,
                label=measure.label,
                unit=measure.unit,
                note=measure.note,
                current=_measure_value(measure, current_metrics),
                previous=_measure_value(measure, previous_metrics)
                if previous_metrics is not None
                else None,
            )
            for measure in _active_measures(current_metrics)
        ]
        previous_ref = None
        if previous_record is not None:
            previous_flags = _flags(previous_record)
            previous_ref = PreviousSessionRef(
                session_id=previous_record["session_id"],
                started_at=previous_record["started_at"],
                ended_at=previous_record.get("ended_at"),
                quality_flags=previous_flags,
                quality_notes=_quality_notes(previous_metrics or {}, previous_flags),
            )
        return ReviewRecordResponse(
            context=ReviewContext(
                session_id=session["session_id"],
                patient_id=session["patient_id"],
                protocol=ProtocolRef(
                    id=session["protocol_id"],
                    name=(protocol.get("protocol_name") or None) if protocol else None,
                    version=session["protocol_version"],
                ),
                current_started_at=session.get("started_at"),
                current_ended_at=session.get("ended_at"),
                persisted=self._persisted(session),
                simulated=_is_simulated(session),
                model_version=session["model_version"],
                keypoint_mapping_version=session["keypoint_mapping_version"],
                analytics_version=session["analytics_version"],
            ),
            previous=previous_ref,
            measures=measures,
            quality=ReviewQuality(
                usable_frame_pct=_stored_number(current_metrics, "usable_frame_pct"),
                notes=_quality_notes(current_metrics, current_flags),
                flags=current_flags,
            ),
            rep_count_stored=len(_counted_events(rep_rows)),
            review_context=ReviewContextNote(
                statement=REVIEW_STATEMENT_COMPARISON
                if previous_ref is not None
                else REVIEW_STATEMENT_SINGLE,
                comparison_note=COMPARISON_NOTE if previous_ref is not None else NO_COMPARISON_NOTE,
                clinician_review_note=CLINICIAN_REVIEW_NOTE,
                disclaimer=NON_CLINICAL_DISCLAIMER,
            ),
        )


def _md(text: object) -> str:
    """Stored text as one inert Markdown line: collapse whitespace, escape markup."""
    escaped = " ".join(str(text).split())
    for char in "\\`*_[]<>|#":
        escaped = escaped.replace(char, "\\" + char)
    return escaped


def render_markdown(record: ReviewRecordResponse) -> str:
    """A printable record. Only identifiers already in the JSON record appear."""
    context = record.context
    previous = record.previous
    current_date = video_date(context.current_started_at)
    previous_date = video_date(previous.started_at) if previous is not None else "none"
    protocol_name = _md(context.protocol.name) if context.protocol.name else "name not recorded"
    lines = [
        "# RehabLoop session measurement record",
        "",
        "Non-clinical video-session measurements for physiotherapist review. "
        "This is not a complete physiotherapy record.",
        "",
        f"- Session record ID: {_md(context.session_id)}",
        f"- Patient record ID: {_md(context.patient_id)}",
        f"- Exercise protocol: {protocol_name} (version {context.protocol.version})",
        f"- Current video: {current_date}",
        "- Previous video: "
        + (
            f"{previous_date} (session record ID {_md(previous.session_id)})"
            if previous is not None
            else "none (no comparable earlier session)"
        ),
        "- Storage: "
        + (
            "saved to the RehabLoop database"
            if context.persisted
            else "not saved (local in-memory session only)"
        ),
        "- Input: "
        + (
            "simulated (synthetic test input, not a live camera)"
            if context.simulated
            else "camera video"
        ),
        f"- Measurement versions: pose model {_md(context.model_version)}, keypoint mapping "
        f"{_md(context.keypoint_mapping_version)}, analytics {_md(context.analytics_version)}",
        f"- Repetitions with stored timing: {record.rep_count_stored}",
        "",
        "## Measurements",
        "",
        f"| Measure | Current video ({current_date}) | Previous video ({previous_date}) | Notes |",
        "|---|---|---|---|",
    ]
    for row in record.measures:
        previous_cell = row.previous.display if row.previous is not None else "no comparable video"
        lines.append(
            f"| {_md(row.label)} | {_md(row.current.display)} | {_md(previous_cell)} "
            f"| {_md(row.note)} |"
        )
    lines += ["", "## Measurement quality", "", f"Current video ({current_date}):", ""]
    lines += [f"- {_md(note)}" for note in record.quality.notes]
    if previous is not None:
        lines += ["", f"Previous video ({previous_date}):", ""]
        lines += [f"- {_md(note)}" for note in previous.quality_notes]
    review = record.review_context
    lines += [
        "",
        "## Review context",
        "",
        _md(review.statement),
        "",
        _md(review.comparison_note),
        "",
        _md(review.clinician_review_note),
        "",
        _md(review.disclaimer),
        "",
    ]
    return "\n".join(lines)
