from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field


class SummaryRequest(BaseModel):
    regenerate: bool = False


class SummaryContent(BaseModel):
    """Strict provider-generated prose, without provider metadata."""

    model_config = ConfigDict(extra="forbid", strict=True)

    headline: str
    what_was_measured: str
    observed_values: list[str]
    data_quality_note: str
    clinician_review_note: str


class SummaryComparison(BaseModel):
    """PROPOSED (needs Steve's review): the earlier session a summary compared against.

    Selected by the backend only: same patient, completed, started before the
    current session, same protocol ID/version and same model, keypoint-mapping
    and analytics versions. ``metrics`` and ``quality_flags`` are that session's
    canonical stored values, identical to ``GET /api/v1/sessions/{id}``. No
    difference, rate or interpretation is computed.
    """

    model_config = ConfigDict(extra="forbid")

    previous_session_id: str
    previous_started_at: str
    protocol_id: str
    protocol_version: int
    model_version: str
    keypoint_mapping_version: str
    analytics_version: str
    metrics: dict[str, Any]
    quality_flags: list[str] = Field(default_factory=list)


class SummaryResult(SummaryContent):
    """Validated summary plus source and fixed non-clinical context."""

    source: Literal["nvidia", "deterministic_fallback"]
    model_id: str | None
    disclaimer: str
    persisted: bool = False
    schema_version: str = Field(default="rehabloop-summary-1.0")
    # Retained as a backward-compatible alias for existing clients.
    generated_by: Literal["nvidia", "deterministic"]
    # None when no comparable earlier session exists, and for older cached
    # summaries generated before comparison metadata was recorded.
    comparison: SummaryComparison | None = None


class SummaryResponse(SummaryResult):
    """HTTP response model kept separate for future API versioning."""
