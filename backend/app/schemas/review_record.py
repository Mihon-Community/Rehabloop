"""PROPOSED (needs Steve's review): read-only session records for clinician review.

Both responses are assembled by the backend from stored session data only.
Values are the canonical stored measurements, never a computed difference,
rate or interpretation. Projected knee angles are rounded 2D estimates from a
single camera view, not clinical measurements.
"""

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field


class RepEventItem(BaseModel):
    """One counted repetition, as stored when the session was completed."""

    model_config = ConfigDict(extra="forbid")

    rep_index: int = Field(description="1-based order of the counted repetition.")
    start_ms: int | None = Field(
        description="Repetition start: the stream frame clock (frame timestamp_ms), in ms."
    )
    end_ms: int | None = Field(
        description="Repetition end: the stream frame clock (frame timestamp_ms), in ms."
    )
    projected_angle_min_deg: float | None = Field(
        description=(
            "Lowest projected knee angle during the repetition, in degrees: a rounded 2D "
            "estimate from a single camera view, not a clinical measurement."
        )
    )
    projected_angle_max_deg: float | None = Field(
        description=(
            "Highest projected knee angle during the repetition, in degrees: a rounded 2D "
            "estimate from a single camera view, not a clinical measurement."
        )
    )


class RepEventsResponse(BaseModel):
    """Stored per-repetition events for one session, ordered by ``rep_index``.

    Events are stored only when a session is completed, so the list is empty
    for any other status, and for completed sessions whose events could not be
    stored (quality flag ``REP_EVENTS_NOT_STORED``).
    """

    model_config = ConfigDict(extra="forbid")

    session_id: str
    session_status: str
    rep_events: list[RepEventItem] = Field(default_factory=list)
    simulated: bool = Field(description="True when the session used synthetic fixture input.")
    persisted: bool


class ProtocolRef(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str
    name: str | None = Field(
        description="Clinician-entered protocol name; null if the protocol could not be read."
    )
    version: int


class ReviewContext(BaseModel):
    """Which recording this record describes and how it was measured."""

    model_config = ConfigDict(extra="forbid")

    session_id: str
    patient_id: str = Field(description="Patient record identifier; no display name.")
    protocol: ProtocolRef
    current_started_at: str | None
    current_ended_at: str | None
    persisted: bool
    simulated: bool
    model_version: str
    keypoint_mapping_version: str
    analytics_version: str


class PreviousSessionRef(BaseModel):
    """The earlier session the backend selected for side-by-side values.

    Same patient, completed, started before the current session, same
    protocol ID and version, same model, keypoint-mapping and analytics
    versions. Clients cannot choose it.
    """

    model_config = ConfigDict(extra="forbid")

    session_id: str
    started_at: str
    ended_at: str | None = None
    quality_flags: list[str] = Field(default_factory=list)
    quality_notes: list[str] = Field(default_factory=list)


class MeasureValue(BaseModel):
    model_config = ConfigDict(extra="forbid")

    value: float | int | None = Field(
        description="The stored canonical value, or null when none was recorded."
    )
    display: str = Field(description="The value with its unit, or 'not available'.")


class MeasureRow(BaseModel):
    model_config = ConfigDict(extra="forbid")

    key: str = Field(description="Stored metric key.")
    label: str
    unit: str
    note: str = Field(description="Fixed explanation of how the measure is obtained.")
    current: MeasureValue
    previous: MeasureValue | None = Field(
        description="The same measure from the previous session; null when there is none."
    )


class ReviewQuality(BaseModel):
    model_config = ConfigDict(extra="forbid")

    usable_frame_pct: float | None
    notes: list[str] = Field(
        description="Plain-English sentences about the recording's measurement limits."
    )
    flags: list[str] = Field(description="Raw stored quality flag codes.")


class ReviewContextNote(BaseModel):
    model_config = ConfigDict(extra="forbid")

    statement: str
    comparison_note: str = Field(
        description="How the previous session was selected, or that there was none."
    )
    clinician_review_note: str
    disclaimer: str


class ReviewRecordResponse(BaseModel):
    """A dated, structured measurement record of one completed video session,
    for the assigned physiotherapist to review. Not a complete physiotherapy record."""

    model_config = ConfigDict(extra="forbid")

    schema_version: Literal["rehabloop-review-record-1.0"] = "rehabloop-review-record-1.0"
    context: ReviewContext
    previous: PreviousSessionRef | None
    measures: list[MeasureRow]
    quality: ReviewQuality
    rep_count_stored: int = Field(
        description="Number of counted repetitions with stored per-repetition events."
    )
    review_context: ReviewContextNote
