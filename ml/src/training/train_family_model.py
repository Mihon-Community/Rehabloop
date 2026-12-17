"""Shoulder-abduction-family classifier: LOPO evaluation + shadow bundle v2.

Phase 3's trainable scope. The Phase 1 taxonomy probe mapped exactly one
product family onto MobiPhysio labels: E01 Abduction + E02 Adduction form
the frontal-plane shoulder raise/lower family that RehabLoop's
``shoulder_abduction`` protocol performs (measured right hip-shoulder-elbow
sweep 17°→147°). This script:

1. Evaluates a binary family-vs-rest classifier under
   leave-one-participant-out CV (same protocol as Phase 0), reporting
   out-of-fold precision/recall/F1 for the family class and ROC AUC.
2. Refits on all 674 clips and writes the shadow bundle the vision service
   can serve in place of the 9-class v1 bundle.

Labels are exercise-identity only. The dataset's execution labels (EAAQ)
were not (and are not) used. CPU only; training takes seconds.

Usage::

    python -m src.training.train_family_model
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
from sklearn.metrics import precision_recall_fscore_support, roc_auc_score
from sklearn.model_selection import LeaveOneGroupOut

if __package__ in (None, ""):  # allow `python ml/src/training/train_family_model.py`
    sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from src.training.features import build_split_matrix, feature_names, read_clip_records  # noqa: E402
from src.training.train_classifier import build_model  # noqa: E402

REPO_ROOT = Path(__file__).resolve().parents[3]
SHADOW_DIR = REPO_ROOT / "ml" / "models" / "shadow"
BUNDLE_PATH = SHADOW_DIR / "shoulder_family_v1.joblib"
RESULTS_PATH = REPO_ROOT / "ml" / "experiments" / "family_model.json"
CONFIG = "hist_gradient_boosting"
FEATURE_SET = "full"
SPACE = "bodycentric"

FAMILY_CODES = ("E01", "E02")
FAMILY_LABEL = "shoulder_abduction_family"
OTHER_LABEL = "other"


def _binary_labels(codes: list[str]) -> np.ndarray:
    return np.array(
        [FAMILY_LABEL if code in FAMILY_CODES else OTHER_LABEL for code in codes], dtype=object
    )


def main() -> int:
    records = []
    for split in ("train", "val", "test"):
        records.extend(read_clip_records(split))
    x, y_codes = build_split_matrix(records, FEATURE_SET, SPACE)
    y = _binary_labels(y_codes.tolist())
    groups = np.array([r.participant_id for r in records])
    assert len(feature_names(FEATURE_SET)) == x.shape[1]
    print(
        f"family clips={int((y == FAMILY_LABEL).sum())} other={int((y == OTHER_LABEL).sum())} "
        f"features={x.shape[1]}",
        flush=True,
    )

    # --- leave-one-participant-out evaluation (out-of-fold, pooled) ---
    logo = LeaveOneGroupOut()
    oof_pred = np.empty(len(y), dtype=object)
    oof_proba = np.zeros(len(y), dtype=float)
    folds = []
    for train_idx, test_idx in logo.split(x, y, groups):
        held_out = str(groups[test_idx][0])
        model = build_model(CONFIG)
        model.fit(x[train_idx], y[train_idx])
        oof_pred[test_idx] = model.predict(x[test_idx])
        fam_col = list(model.classes_).index(FAMILY_LABEL)
        oof_proba[test_idx] = model.predict_proba(x[test_idx])[:, fam_col]
        acc = float((oof_pred[test_idx] == y[test_idx]).mean())
        folds.append({"participant": held_out, "n_test": int(len(test_idx)), "accuracy": acc})
        print(f"  [{held_out}] n={len(test_idx):>3} acc={acc:.3f}", flush=True)

    precision, recall, f1, _support = precision_recall_fscore_support(
        y,
        oof_pred,
        labels=[FAMILY_LABEL],
        average="binary",
        pos_label=FAMILY_LABEL,
        zero_division=0,
    )
    pooled_acc = float((oof_pred == y).mean())
    auc = float(roc_auc_score((y == FAMILY_LABEL).astype(int), oof_proba))
    print(
        f"pooled acc={pooled_acc:.3f} family P={precision:.3f} R={recall:.3f} "
        f"F1={f1:.3f} AUC={auc:.3f}",
        flush=True,
    )

    # --- refit on all clips and save the shadow bundle ---
    model = build_model(CONFIG)
    model.fit(x, y)
    SHADOW_DIR.mkdir(parents=True, exist_ok=True)
    bundle = {
        "model": model,
        "config": CONFIG,
        "feature_set": FEATURE_SET,
        "coordinate_space": SPACE,
        "feature_names": feature_names(FEATURE_SET),
        "n_features": int(x.shape[1]),
        "classes": [OTHER_LABEL, FAMILY_LABEL],
        "family_codes": list(FAMILY_CODES),
        "dataset": "MobiPhysio v1.1 (doi:10.7910/DVN/XSI0QN, CC0 1.0)",
        "license_class": "commercial_ok",
        "n_clips": int(x.shape[0]),
        "participants": sorted({r.participant_id for r in records}),
        "trained_utc": datetime.now(UTC).isoformat(timespec="seconds"),
        "sklearn_version": sklearn.__version__,
        "numpy_version": np.__version__,
        "python_version": platform.python_version(),
        "intended_use": (
            "shadow/pattern model for the shoulder-abduction family "
            "(MobiPhysio E01+E02 frontal-plane raise/lower). Expected "
            "generalisation is the leave-one-participant-out estimate in "
            "ml/experiments/family_model.json, not any in-sample figure."
        ),
    }
    joblib.dump(bundle, BUNDLE_PATH)
    results = {
        "stage": "family_model",
        "generated_utc": bundle["trained_utc"],
        "protocol": (
            "leave-one-participant-out over 674 clips / 9 participants " "(binary family vs rest)"
        ),
        "pooled": {
            "accuracy": pooled_acc,
            "family_precision": float(precision),
            "family_recall": float(recall),
            "family_f1": float(f1),
            "roc_auc": auc,
            "family_clips": int((y == FAMILY_LABEL).sum()),
            "other_clips": int((y == OTHER_LABEL).sum()),
        },
        "folds": folds,
        "bundle": str(BUNDLE_PATH.relative_to(REPO_ROOT)).replace("\\", "/"),
        "bundle_bytes": BUNDLE_PATH.stat().st_size,
        "model_sha1": joblib.hash(model, hash_name="sha1"),
    }
    RESULTS_PATH.write_text(json.dumps(results, indent=2), encoding="utf-8")
    print(json.dumps(results, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
