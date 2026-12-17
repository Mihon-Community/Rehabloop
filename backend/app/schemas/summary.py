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


class MetricBaseline(BaseModel):
    """PROPOSED (needs Steve's review): one metric across earlier sessions.

    Distribution of a single stored metric over the patient's earlier
    comparable completed sessions: count, median, middle half (quartiles)
    and recorded range. Descriptive statistics only; no change, rate or
    interpretation is computed from them.
    """

    model_config = ConfigDict(extra="forbid")

    n: int
    median: float
    q1: float
    q3: float
    minimum: float
    maximum: float


class SessionBaseline(BaseModel):
    """PROPOSED (needs Steve's review): the patient's earlier-session baseline.

    Built by the backend from the same comparability identity as
    ``SummaryComparison`` (same patient/protocol/version/exercise/side and
    measurement versions), over every readable earlier completed session
    rather than only the latest. Present only with at least two earlier
    sessions; a single earlier session is already carried by ``comparison``.
    """

    model_config = ConfigDict(extra="forbid")

    session_count: int
    protocol_id: str
    protocol_version: int
    model_version: str
    keypoint_mapping_version: str
    analytics_version: str
    metrics: dict[str, MetricBaseline] = Field(default_factory=dict)


class ExercisePatternSummary(BaseModel):
    """PROPOSED (needs Steve's review): shadow movement-pattern verdict.

    Counts over the vision service's shadow-classifier windows recorded
    during this session: how many windows were analysed, how many matched
    the pattern family, and the median confidence of the matching windows.
    Pattern description only — no clinical meaning is attached.
    """

    model_config = ConfigDict(extra="forbid")

    pattern_class: str
    n_windows: int
    family_windows: int
    median_confidence: float | None = None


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
    # PROPOSED (needs Steve's review): distribution over all earlier
    # comparable sessions. None with fewer than two, and for older cached
    # summaries generated before baseline metadata was recorded.
    baseline: SessionBaseline | None = None
    # PROPOSED (needs Steve's review): shadow movement-pattern verdict for
    # this session. Only the shoulder-abduction family bundle exists, so
    # this is None for other exercises, for simulated-input sessions, when
    # fewer than three matching windows were recorded, and for older cached
    # summaries generated before pattern metadata was recorded.
    exercise_pattern: ExercisePatternSummary | None = None


class SummaryResponse(SummaryResult):
    """HTTP response model kept separate for future API versioning."""
