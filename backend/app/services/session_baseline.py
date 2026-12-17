"""Per-patient measurement baselines over comparable completed sessions.

Phase 4 of the ML programme. The summary already places each value next to
the single previous comparable session; this module adds the patient's own
earlier comparable sessions as a distribution (count, median, middle half)
so a reader can see where one session sits among that patient's recorded
measurements. It reports stored numbers only: no difference is ranked, no
direction is praised or questioned, and nothing here describes change over
time as recovery, progression or improvement. Comparability uses exactly
the identity the follow-up comparison already requires (same patient, same
protocol ID/version, same exercise and side, same model, keypoint-mapping
and analytics versions), so baseline sessions are interchangeable with the
previous-session comparison by construction.
"""

from __future__ import annotations

import statistics
from collections.abc import Iterable

from ..schemas.summary import MetricBaseline, SessionBaseline
from .schemas_metrics import SessionMetrics

# Metrics summarised against the patient's own earlier sessions. These are
# the keys the follow-up report already shows; the baseline adds their
# distribution across sessions rather than new measurements.
BASELINE_METRICS: tuple[str, ...] = (
    "completed_reps",
    "target_reps",
    "projected_angle_min_deg",
    "projected_angle_max_deg",
    "usable_frame_pct",
    "median_rep_duration_seconds",
)


def _finite_values(metrics_list: Iterable[SessionMetrics], key: str) -> list[float]:
    values: list[float] = []
    for metrics in metrics_list:
        value = getattr(metrics, key, None)
        if isinstance(value, (int, float)) and not isinstance(value, bool):
            values.append(float(value))
    return values


def summarise_metric(values: list[float]) -> MetricBaseline | None:
    """Median and middle half (quartiles) of stored values; None when empty."""
    if not values:
        return None
    ordered = sorted(values)
    if len(ordered) == 1:
        median = q1 = q3 = ordered[0]
    else:
        median = statistics.median(ordered)
        # statistics.quantiles with n=4 gives cut points at 25/50/75%.
        q1, _median_q, q3 = statistics.quantiles(ordered, n=4, method="inclusive")
    return MetricBaseline(
        n=len(ordered),
        median=round(float(median), 3),
        q1=round(float(q1), 3),
        q3=round(float(q3), 3),
        minimum=round(float(ordered[0]), 3),
        maximum=round(float(ordered[-1]), 3),
    )


def build_baseline(
    earlier: list[SessionMetrics],
    *,
    protocol_id: str,
    protocol_version: int,
    model_version: str,
    keypoint_mapping_version: str,
    analytics_version: str,
) -> SessionBaseline | None:
    """Summarise earlier comparable sessions, or None when there are none.

    A baseline needs at least two earlier sessions to describe a spread;
    with one, the previous-session comparison already carries that value.
    Sessions whose stored metrics fail validation are skipped by the caller.
    """
    if len(earlier) < 2:
        return None
    metrics: dict[str, MetricBaseline] = {}
    for key in BASELINE_METRICS:
        summary = summarise_metric(_finite_values(earlier, key))
        if summary is not None:
            metrics[key] = summary
    if not metrics:
        return None
    return SessionBaseline(
        session_count=len(earlier),
        protocol_id=protocol_id,
        protocol_version=protocol_version,
        model_version=model_version,
        keypoint_mapping_version=keypoint_mapping_version,
        analytics_version=analytics_version,
        metrics=metrics,
    )


def _value_text(value: float) -> str:
    return str(int(value)) if float(value).is_integer() else str(round(value, 1))


def baseline_lines(baseline: SessionBaseline, *, joint_label: str) -> list[str]:
    """Deterministic measurement lines for the follow-up report.

    Wording describes the recorded distribution only. It never states that
    a later session is better, worse, improved or recovered; the current
    session's own values are already listed by the report itself.
    """
    lines = [
        "Earlier comparable sessions recorded for this protocol "
        f"({baseline.session_count} sessions):"
    ]
    labels = {
        "completed_reps": "Repetitions counted",
        "target_reps": "Target repetitions",
        "projected_angle_min_deg": f"Lowest projected {joint_label} angle",
        "projected_angle_max_deg": f"Highest projected {joint_label} angle",
        "usable_frame_pct": "Frames that passed quality checks",
        "median_rep_duration_seconds": "Median time per repetition",
    }
    units = {
        "projected_angle_min_deg": " degrees",
        "projected_angle_max_deg": " degrees",
        "usable_frame_pct": "%",
        "median_rep_duration_seconds": " seconds",
    }
    for key, label in labels.items():
        summary = baseline.metrics.get(key)
        if summary is None:
            continue
        unit = units.get(key, "")
        lines.append(
            f"{label}: median {_value_text(summary.median)}{unit} "
            f"(middle half {_value_text(summary.q1)}{unit} to {_value_text(summary.q3)}{unit}, "
            f"recorded range {_value_text(summary.minimum)}{unit} to "
            f"{_value_text(summary.maximum)}{unit}, n={summary.n})."
        )
    return lines
