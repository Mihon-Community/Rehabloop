from typing import Any, Literal
from uuid import UUID

from pydantic import BaseModel, Field

SessionStatus = Literal[
    "draft", "ready", "active", "paused", "completed", "aborted", "review_required"
]


class CreateSessionRequest(BaseModel):
    protocol_id: UUID = Field(description="UUID of the clinician-approved protocol")


class StartSessionRequest(BaseModel):
    consent_record_id: str = Field(description="Proof of camera-processing consent")
    camera_checks_passed: bool = False


class CompleteSessionRequest(BaseModel):
    reason: str | None = None


class SessionSummaryResponse(BaseModel):
    session_id: str
    protocol_id: str
    protocol_version: int
    model_version: str
    keypoint_mapping_version: str
    analytics_version: str
    status: SessionStatus
    metrics: dict[str, Any]
    quality_flags: list[str]
    raw_video_stored: bool = False
    persisted: bool = False
    stream_token: str | None = None
    # PROPOSED (needs Steve's review): exercise/joint/side provenance. New
    # sessions carry it; legacy sessions default to knee/unknown and the
    # backend derives it from the protocol parameters where available.
    exercise_type: str = "knee_extension"
    measured_joint: str = "knee"
    side: str = "unknown"
    camera_view: str | None = None
    # PROPOSED (needs Steve's review): the session's existing start time, so the
    # UI can date current/previous values without parsing summary prose. None
    # until the session has been started.
    started_at: str | None = None


class ProgressResponse(BaseModel):
    patient_id: str
    sessions: list[SessionSummaryResponse] = Field(default_factory=list)
    persisted: bool = False


class AssignedPatient(BaseModel):
    patient_id: str
    display_name: str | None = None


class AssignedPatientsResponse(BaseModel):
    """PROPOSED (needs Steve's review): the caller's active patient assignments."""

    clinician_id: str
    patients: list[AssignedPatient] = Field(default_factory=list)
    persisted: bool = False
