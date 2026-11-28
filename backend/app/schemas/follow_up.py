"""PROPOSED (needs Steve's review): clinician follow-up overview responses.

The overview reports when each assigned patient last completed a recorded
session, relative to an optional clinician-set interval. It describes session
activity only; it carries no measurement interpretation.
"""

from typing import Literal

from pydantic import BaseModel, Field

FollowUpStatus = Literal["no_sessions_recorded", "no_interval_set", "within_interval", "overdue"]


class FollowUpLastSession(BaseModel):
    """The patient's most recently started completed session, on any protocol."""

    session_id: str
    started_at: str
    protocol_id: str
    protocol_version: int
    quality_flags: list[str] = Field(default_factory=list)


class FollowUpProtocol(BaseModel):
    """The active protocol the follow-up status is measured against."""

    protocol_id: str
    protocol_name: str = ""
    version: int
    approved_at: str | None = None
    follow_up_interval_days: int | None = Field(
        default=None,
        description=(
            "Clinician-set interval in whole days between recorded sessions; "
            "null when the clinician has not set one."
        ),
    )


class FollowUpPatient(BaseModel):
    patient_id: str
    display_name: str | None = None
    completed_session_count: int = Field(
        description="Completed sessions with a recorded start time, on any protocol."
    )
    last_completed_session: FollowUpLastSession | None = None
    days_since_last_session: int | None = Field(
        default=None,
        description=(
            "Whole UTC days from the last completed session's start time to generated_at."
        ),
    )
    active_protocol: FollowUpProtocol | None = None
    follow_up_status: FollowUpStatus


class FollowUpOverviewResponse(BaseModel):
    """The caller's active patient assignments, overdue first."""

    clinician_id: str
    generated_at: str = Field(description="UTC time the overview was computed against.")
    patients: list[FollowUpPatient] = Field(default_factory=list)
    persisted: bool = False
