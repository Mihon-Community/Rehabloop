"""Shadow exercise-recognition classifier (Phase 2 of the ML programme).

Runs a RehabLoop-trained clip classifier *beside* the production path: it
observes the same raw MoveNet keypoints the landmark mappings consume,
accumulates a rolling window per requested exercise/side hint, and records
predictions that nothing user-visible reads. Its purpose is measurement —
live latency, prediction distribution, and (for the one mappable family)
agreement with the configured exercise — before any output may influence
the product.

Contract:
* Disabled unless ``EXERCISE_SHADOW_MODEL_PATH`` names a joblib bundle.
  The bundle is produced by ``ml/src/training/train_shadow_model.py`` and
  carries its own feature list; this module refuses bundles whose feature
  count disagrees with the port below (fail closed, log once).
* Observation never raises into ``/infer`` and never waits on the model: a
  due window is handed to a background worker (measured predict cost is
  ~236 ms median in-container, far above a frame budget), so the serving
  path only ever pays a deque append. A shadow failure degrades to a logged
  no-op. The deterministic landmark path is unaffected either way.
* Fixture mode: replayed frames carry named landmarks only, so the shadow
  feeds a partial keypoint array (missing joints at confidence 0). Those
  predictions measure plumbing and latency, not recognition, and are
  labelled ``simulated_input`` in every record.
* Predictions are dataset-taxonomy categories (MobiPhysio E01-E09). They
  describe which annotated movement category a window resembled; they are
  never surfaced to patients or clinicians by this service.

Feature parity: ``extract_clip_features`` is a faithful port of
``ml/src/training/features.py:clip_features`` (full set, bodycentric), kept
in lockstep by a golden-vector parity test in ``tests/test_exercise_shadow.py``.
"""

from __future__ import annotations

import logging
import queue
import threading
import time
from collections import deque
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import numpy as np

_logger = logging.getLogger(__name__)

# COCO-17 order as emitted by MoveNetRunner.infer (y, x, confidence per point
# before pixel conversion) and as stored in the ml training sequences.
KEYPOINT_NAMES: tuple[str, ...] = (
    "nose",
    "left_eye",
    "right_eye",
    "left_ear",
    "right_ear",
    "left_shoulder",
    "right_shoulder",
    "left_elbow",
    "right_elbow",
    "left_wrist",
    "right_wrist",
    "left_hip",
    "right_hip",
    "left_knee",
    "right_knee",
    "left_ankle",
    "right_ankle",
)
LEFT_SHOULDER, RIGHT_SHOULDER = 5, 6
LEFT_HIP, RIGHT_HIP = 11, 12
PRODUCTION_GATE = 0.6
WEIGHT_FLOOR = 1e-3
SCALE_FLOOR = 1e-2
_UPPER_LIMB = [7, 8, 9, 10]
_LOWER_LIMB = [13, 14, 15, 16]
_TRUNK = [5, 6, 11, 12]

# Rolling window: training clips were 39-320 sampled frames; live streams
# run at the 8 fps cap, so 48 frames covers ~6 s (several repetitions of the
# catalogue exercises). A prediction is emitted each time the window fills
# and then every STRIDE frames.
WINDOW_FRAMES = 48
STRIDE_FRAMES = 24
MAX_PREDICTIONS = 200


def _weighted_mean(values: np.ndarray, weights: np.ndarray) -> np.ndarray:
    total = np.maximum(weights.sum(axis=0), WEIGHT_FLOOR)
    return (values * weights).sum(axis=0) / total


def _weighted_std(values: np.ndarray, weights: np.ndarray, mean: np.ndarray) -> np.ndarray:
    total = np.maximum(weights.sum(axis=0), WEIGHT_FLOOR)
    variance = (weights * (values - mean) ** 2).sum(axis=0) / total
    return np.sqrt(np.maximum(variance, 0.0))


def _weighted_percentile_range(
    values: np.ndarray, weights: np.ndarray, low: float = 5.0, high: float = 95.0
) -> np.ndarray:
    out = np.empty(values.shape[1], dtype=np.float64)
    for column in range(values.shape[1]):
        column_weights = weights[:, column]
        keep = column_weights >= max(column_weights.mean(), WEIGHT_FLOOR)
        sample = values[keep, column] if keep.any() else values[:, column]
        out[column] = float(np.percentile(sample, high) - np.percentile(sample, low))
    return out


def _torso_scale(keypoints: np.ndarray) -> float:
    mid_shoulder = keypoints[:, [LEFT_SHOULDER, RIGHT_SHOULDER], :2].mean(axis=1)
    mid_hip = keypoints[:, [LEFT_HIP, RIGHT_HIP], :2].mean(axis=1)
    distances = np.linalg.norm(mid_shoulder - mid_hip, axis=1)
    return float(max(np.median(distances), SCALE_FLOOR))


def extract_clip_features(keypoints: np.ndarray) -> np.ndarray:
    """147-feature bodycentric summary of one ``[T, 17, 3]`` sequence.

    Port of ``ml/src/training/features.py:clip_features`` with
    ``feature_set="full"`` and ``space="bodycentric"`` (the trained shadow
    bundle's configuration). Any change here must be mirrored there and
    re-validated by the parity test.
    """
    if keypoints.ndim != 3 or keypoints.shape[1:] != (17, 3):
        raise ValueError(f"expected [T, 17, 3] keypoints, got {keypoints.shape}")
    if keypoints.shape[0] < 2:
        raise ValueError("need at least 2 frames to compute motion features")

    confidence = keypoints[:, :, 2]
    scale = _torso_scale(keypoints)
    mid_hip = keypoints[:, [LEFT_HIP, RIGHT_HIP], :2].mean(axis=1, keepdims=True)
    coords = (keypoints[:, :, :2] - mid_hip) / scale
    x_values, y_values = coords[:, :, 0], coords[:, :, 1]

    mean_x = _weighted_mean(x_values, confidence)
    mean_y = _weighted_mean(y_values, confidence)
    std_x = _weighted_std(x_values, confidence, mean_x)
    std_y = _weighted_std(y_values, confidence, mean_y)

    steps = np.linalg.norm(np.diff(coords, axis=0), axis=2)
    step_weights = np.minimum(confidence[:-1], confidence[1:])
    motion_mean = _weighted_mean(steps, step_weights)
    motion_std = _weighted_std(steps, step_weights, motion_mean)

    parts: list[np.ndarray] = []
    interleaved = np.empty(len(KEYPOINT_NAMES) * 3, dtype=np.float64)
    interleaved[0::3] = std_x
    interleaved[1::3] = std_y
    interleaved[2::3] = motion_mean
    parts.append(interleaved)

    range_x = _weighted_percentile_range(x_values, confidence)
    range_y = _weighted_percentile_range(y_values, confidence)
    wide = np.empty(len(KEYPOINT_NAMES) * 5, dtype=np.float64)
    wide[0::5] = mean_x
    wide[1::5] = mean_y
    wide[2::5] = range_x
    wide[3::5] = range_y
    wide[4::5] = motion_std
    parts.append(wide)
    total_motion = max(float(motion_mean.sum()), WEIGHT_FLOOR)
    parts.append(
        np.array(
            [
                float(motion_mean[_UPPER_LIMB].sum()) / total_motion,
                float(motion_mean[_LOWER_LIMB].sum()) / total_motion,
                float(motion_mean[_TRUNK].sum()) / total_motion,
            ]
        )
    )

    energy = (steps * step_weights).sum(axis=1) / np.maximum(step_weights.sum(axis=1), WEIGHT_FLOOR)
    parts.append(
        np.array(
            [
                float(confidence.mean()),
                float(confidence.mean(axis=0).min()),
                float((confidence >= PRODUCTION_GATE).mean()),
                scale,
                float(energy.mean()),
                float(energy.std()),
                float(np.percentile(x_values, 95) - np.percentile(x_values, 5)),
                float(np.percentile(y_values, 95) - np.percentile(y_values, 5)),
            ]
        )
    )

    vector = np.concatenate(parts)
    return np.nan_to_num(vector, nan=0.0, posinf=0.0, neginf=0.0).astype(np.float32)


@dataclass(frozen=True)
class ShadowPrediction:
    predicted_class: str
    confidence: float
    hint_exercise: str
    hint_side: str
    n_frames: int
    latency_ms: float
    simulated_input: bool
    recorded_at: str

    def as_dict(self) -> dict[str, Any]:
        return {
            "predicted_class": self.predicted_class,
            "confidence": round(self.confidence, 4),
            "hint_exercise": self.hint_exercise,
            "hint_side": self.hint_side,
            "n_frames": self.n_frames,
            "latency_ms": round(self.latency_ms, 3),
            "simulated_input": self.simulated_input,
            "recorded_at": self.recorded_at,
        }


class ShadowClassifier:
    """Rolling-window shadow predictions over raw COCO-17 keypoints."""

    def __init__(self, model_path: str = "") -> None:
        self._model: Any = None
        self._model_path = model_path
        self._load_error: str | None = None
        self._buffers: dict[tuple[str, str], deque[np.ndarray]] = {}
        self._since_predict: dict[tuple[str, str], int] = {}
        self._predictions: deque[ShadowPrediction] = deque(maxlen=MAX_PREDICTIONS)
        self._warned = False
        self._queue: queue.Queue[tuple[np.ndarray, str, str, bool]] = queue.Queue(maxsize=4)
        self._dropped_windows = 0
        self._worker: threading.Thread | None = None
        if model_path:
            self._load()

    @property
    def enabled(self) -> bool:
        return self._model is not None

    @property
    def load_error(self) -> str | None:
        return self._load_error

    def _load(self) -> None:
        try:
            import joblib

            bundle = joblib.load(Path(self._model_path))
            model = bundle["model"]
            expected = int(bundle.get("n_features", 147))
            probe = extract_clip_features(np.zeros((2, 17, 3), dtype=np.float64))
            if len(probe) != expected:
                raise ValueError(
                    f"shadow bundle expects {expected} features, port produces {len(probe)}"
                )
            self._model = model
        except Exception as exc:  # noqa: BLE001 - shadow must never block serving
            self._load_error = f"{type(exc).__name__}: {exc}"
            _logger.warning("exercise shadow classifier disabled: %s", self._load_error)

    def observe(
        self,
        keypoints_norm: np.ndarray,
        *,
        hint_exercise: str,
        hint_side: str,
        simulated_input: bool,
    ) -> None:
        """Buffer one frame; predict when the rolling window is due."""
        if self._model is None:
            return
        try:
            self._observe(keypoints_norm, hint_exercise, hint_side, simulated_input)
        except Exception as exc:  # noqa: BLE001 - shadow isolation is the contract
            if not self._warned:
                self._warned = True
                _logger.warning("exercise shadow observation failed (suppressed): %s", exc)

    def _observe(
        self,
        keypoints_norm: np.ndarray,
        hint_exercise: str,
        hint_side: str,
        simulated_input: bool,
    ) -> None:
        key = (hint_exercise, hint_side)
        buffer = self._buffers.setdefault(key, deque(maxlen=WINDOW_FRAMES))
        buffer.append(np.asarray(keypoints_norm, dtype=np.float64))
        self._since_predict[key] = self._since_predict.get(key, 0) + 1
        if len(buffer) < WINDOW_FRAMES:
            return
        if self._since_predict[key] < STRIDE_FRAMES:
            return
        self._since_predict[key] = 0
        self._ensure_worker()
        window = np.stack(list(buffer))
        try:
            self._queue.put_nowait((window, hint_exercise, hint_side, simulated_input))
        except queue.Full:
            # Worker is behind; shadow may skip windows rather than delay
            # serving. Counted so the skip rate stays visible in snapshots.
            self._dropped_windows += 1

    def _ensure_worker(self) -> None:
        if self._worker is None and self._model is not None:
            self._worker = threading.Thread(
                target=self._worker_loop, name="exercise-shadow", daemon=True
            )
            self._worker.start()

    def _worker_loop(self) -> None:
        while True:
            window, hint_exercise, hint_side, simulated_input = self._queue.get()
            try:
                self._run_prediction(window, hint_exercise, hint_side, simulated_input)
            except Exception as exc:  # noqa: BLE001 - worker must survive bad windows
                if not self._warned:
                    self._warned = True
                    _logger.warning("exercise shadow prediction failed (suppressed): %s", exc)
            finally:
                self._queue.task_done()

    def _run_prediction(
        self,
        window: np.ndarray,
        hint_exercise: str,
        hint_side: str,
        simulated_input: bool,
    ) -> None:
        started = time.perf_counter()
        features = extract_clip_features(window)
        probabilities = self._model.predict_proba(features.reshape(1, -1))[0]
        best = int(np.argmax(probabilities))
        classes = list(self._model.classes_)
        self._predictions.append(
            ShadowPrediction(
                predicted_class=str(classes[best]),
                confidence=float(probabilities[best]),
                hint_exercise=hint_exercise,
                hint_side=hint_side,
                n_frames=int(window.shape[0]),
                latency_ms=(time.perf_counter() - started) * 1000.0,
                simulated_input=simulated_input,
                recorded_at=datetime.now(UTC).isoformat(timespec="seconds"),
            )
        )

    def snapshot(self) -> dict[str, Any]:
        """Read-only view for the shadow status endpoint."""
        return {
            "enabled": self.enabled,
            "model_path": self._model_path or None,
            "load_error": self._load_error,
            "window_frames": WINDOW_FRAMES,
            "stride_frames": STRIDE_FRAMES,
            "dropped_windows": self._dropped_windows,
            "predictions": [p.as_dict() for p in self._predictions],
        }
