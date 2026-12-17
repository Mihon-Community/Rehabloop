"""Train the Phase 2 shadow exercise-recognition bundle.

Fits the chosen Phase 2 configuration (HistGradientBoosting, full features,
bodycentric coordinates; 147 features after the Phase 0 duration-feature
removal) on *all* 674 extracted clips and writes a joblib bundle for the
vision service's shadow classifier
(``vision_service/app/exercise_shadow.py``).

This artifact carries no holdout estimate of its own: honest performance
figures live in `ml/experiments/CROSS_VALIDATION.md` (leave-one-participant-
out pooled accuracy 0.844). Training on every participant is deliberate for
a shadow deployment — the point is measuring live behaviour, and the LOPO
numbers are the generalisation claim.

The bundle is written under ``ml/models/shadow/`` (gitignored, like
``ml/models/trained/``): model artifacts stay out of Git and are mounted
into the vision container at deploy time. Nothing here integrates the model
into any user-visible path.

Usage::

    python -m src.training.train_shadow_model
"""

from __future__ import annotations

import json
import platform
import sys
from datetime import UTC, datetime
from pathlib import Path

import joblib
import numpy as np
import sklearn

if __package__ in (None, ""):  # allow `python ml/src/training/train_shadow_model.py`
    sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from src.training.features import (  # noqa: E402
    EXERCISE_CODES,
    build_split_matrix,
    feature_names,
    read_clip_records,
)
from src.training.train_classifier import EXERCISE_NAMES, build_model  # noqa: E402

REPO_ROOT = Path(__file__).resolve().parents[3]
SHADOW_DIR = REPO_ROOT / "ml" / "models" / "shadow"
BUNDLE_PATH = SHADOW_DIR / "exercise_recognition_v1.joblib"
CONFIG = "hist_gradient_boosting"
FEATURE_SET = "full"
SPACE = "bodycentric"


def main() -> int:
    records = []
    for split in ("train", "val", "test"):
        records.extend(read_clip_records(split))
    x, y = build_split_matrix(records, FEATURE_SET, SPACE)
    names = feature_names(FEATURE_SET)
    assert len(names) == x.shape[1], (len(names), x.shape[1])
    participants = sorted({r.participant_id for r in records})
    print(f"training {CONFIG} on {x.shape[0]} clips x {x.shape[1]} features", flush=True)

    model = build_model(CONFIG)
    model.fit(x, y)

    # Pipeline smoke check only (shapes/probabilities sane). Accuracy on
    # training data is not reported as performance anywhere.
    probe = model.predict_proba(x[:5])
    assert probe.shape == (5, len(EXERCISE_CODES))
    assert np.allclose(probe.sum(axis=1), 1.0)

    SHADOW_DIR.mkdir(parents=True, exist_ok=True)
    bundle = {
        "model": model,
        "config": CONFIG,
        "feature_set": FEATURE_SET,
        "coordinate_space": SPACE,
        "feature_names": names,
        "n_features": int(x.shape[1]),
        "classes": list(EXERCISE_CODES),
        "exercise_names": EXERCISE_NAMES,
        "dataset": "MobiPhysio v1.1 (doi:10.7910/DVN/XSI0QN, CC0 1.0)",
        "license_class": "commercial_ok",
        "n_clips": int(x.shape[0]),
        "participants": participants,
        "trained_utc": datetime.now(UTC).isoformat(timespec="seconds"),
        "sklearn_version": sklearn.__version__,
        "numpy_version": np.__version__,
        "python_version": platform.python_version(),
        "intended_use": (
            "shadow-mode exercise-category classifier for the vision service; "
            "predictions are measured live and consumed by nothing. Expected "
            "generalisation is the Phase 0 leave-one-participant-out estimate "
            "(pooled accuracy 0.844), not any in-sample figure."
        ),
    }
    joblib.dump(bundle, BUNDLE_PATH)
    model_sha = joblib.hash(model, hash_name="sha1")
    meta = {
        "bundle": str(BUNDLE_PATH.relative_to(REPO_ROOT)).replace("\\", "/"),
        "bytes": BUNDLE_PATH.stat().st_size,
        "model_sha1": model_sha,
        "n_features": int(x.shape[1]),
        "participants": participants,
    }
    print(json.dumps(meta, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
