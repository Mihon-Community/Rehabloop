from pydantic import BaseModel


class SessionMetrics(BaseModel):
    """Minimised, de-identified numeric input to the language layer."""

    completed_reps: int
    target_reps: int
    # Default None: the Supabase repository stores numeric metrics only, so a
    # session with no valid angle estimates is read back without these keys.
    projected_knee_angle_min_deg: float | None = None
    projected_knee_angle_max_deg: float | None = None
    # Generic measured-angle fields, present for every exercise.
    projected_angle_min_deg: float | None = None
    projected_angle_max_deg: float | None = None
    exercise_type: str | None = None
    measured_joint: str | None = None
    side: str | None = None
    camera_view: str | None = None
    target_range_hit_count: int
    usable_frame_pct: float
    projected_range_deg: float | None = None
    median_rep_duration_seconds: float | None = None
    session_duration_seconds: float = 0
