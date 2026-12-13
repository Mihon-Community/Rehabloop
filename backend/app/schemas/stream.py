from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field


class FrameEvent(BaseModel):
    model_config = ConfigDict(extra="forbid")

    type: Literal["frame"] = "frame"
    session_id: str
    sequence: int = Field(ge=0)
    timestamp_ms: int = Field(ge=0)
    image_b64: str = Field(min_length=1, max_length=2_000_000)


class VisionLandmark(BaseModel):
    x: float
    y: float
    confidence: float
    valid: bool


class StreamLandmark(BaseModel):
    """A named 2D landmark in frame coordinates, normalised to 0-1."""

    x: float
    y: float
    confidence: float
    valid: bool


class VisionResponse(BaseModel):
    frame_id: str
    timestamp_ms: int
    sequence: int
    model: str
    mapping_version: str
    landmarks: dict[str, VisionLandmark]
    inference_ms: float
    person_detected: bool
    simulated: bool
    quality: dict[str, Any] = Field(default_factory=dict)


class MeasurementQuality(BaseModel):
    usable: bool
    reason: str | None
    confidence: float | None


class MeasurementEvent(BaseModel):
    type: Literal["measurement"] = "measurement"
    sequence: int
    timestamp_ms: int
    projected_knee_angle_deg: float | None = None
    # PROPOSED (needs Steve's review): generic measured angle and exercise
    # provenance. Knee frames keep both the legacy knee key and these fields.
    projected_angle_deg: float | None = None
    exercise_type: str = "knee_extension"
    measured_joint: str = "knee"
    side: str = "left"
    rep_count: int
    state: str
    quality: MeasurementQuality
    model_version: str
    simulated: bool
    landmarks: dict[str, StreamLandmark] = Field(default_factory=dict)


class QualityWarningEvent(BaseModel):
    type: Literal["quality_warning"] = "quality_warning"
    sequence: int
    timestamp_ms: int
    reason: str
    message: str
    rep_count: int
    model_version: str
    simulated: bool
    landmarks: dict[str, StreamLandmark] = Field(default_factory=dict)
    # PROPOSED (needs Steve's review): provenance for warnings on non-knee
    # sessions. Legacy warnings keep the knee/left defaults.
    projected_angle_deg: float | None = None
    exercise_type: str = "knee_extension"
    measured_joint: str = "knee"
    side: str = "left"


class StreamErrorEvent(BaseModel):
    type: Literal["error"] = "error"
    code: str
    message: str


class VoiceCueEvent(BaseModel):
    """A spoken (or captioned) guidance cue.

    Additive: existing clients ignore the new event type. ``audio_url`` is null
    when synthesis is unavailable, disabled, capped off, or the phrase has not
    been cached yet - the cue text is still authoritative and must be shown.
    """

    type: Literal["voice_cue"] = "voice_cue"
    cue_id: str
    text: str
    audio_url: str | None
    sequence: int = Field(ge=0)
    timestamp_ms: int = Field(ge=0)
    simulated: bool
