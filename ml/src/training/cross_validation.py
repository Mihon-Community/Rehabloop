"""Leave-one-participant-out evaluation for Phase 0 evaluation integrity.

Phase 2 reported one val participant (P21) and one test participant (P22);
neither figure estimates generalisation to unseen people. This script pools
all 674 extracted clips (9 participants) and evaluates with
leave-one-participant-out cross-validation: every clip is predicted by a
model that never saw its participant, so the pooled out-of-fold metrics are
the honest "unseen person" estimate available from the current sample.

It also re-tests the clip-duration shortcut properly: the Phase 2 diagnostic
hinted ``clip_frames`` was worth ~6 val points, but that observation was
never evaluated under a design where the result could change a decision.
Here both variants (with and without the duration feature) are scored under
the same CV folds, out-of-fold, with no split selection involved.

What this predicts remains exactly Phase 2's target: which of MobiPhysio's
nine annotated exercise categories (E01-E09) a clip belongs to. Nothing else.

Usage::

    python -m src.training.cross_validation [--config hist_gradient_boosting] \
        [--feature-set full] [--space bodycentric]

Writes ``ml/experiments/cross_validation.json`` and prints per-fold and
pooled metrics. CPU only; no test-split selection concerns apply because
every participant serves as a held-out fold exactly once.
"""

from __future__ import annotations

import argparse
import json
import sys
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import numpy as np
from sklearn.model_selection import LeaveOneGroupOut

if __package__ in (None, ""):  # allow `python ml/src/training/cross_validation.py`
    sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from src.evaluation.metrics import score_split  # noqa: E402
from src.training.features import (  # noqa: E402
    EXERCISE_CODES,
    ClipRecord,
    CoordSpace,
    FeatureSet,
    build_split_matrix,
    class_distribution,
    feature_names,
    read_clip_records,
)
from src.training.train_classifier import (  # noqa: E402
    DURATION_PROXY_FEATURES,
    build_model,
)

REPO_ROOT = Path(__file__).resolve().parents[3]
EXPERIMENTS_DIR = REPO_ROOT / "ml" / "experiments"

ALL_SPLITS: tuple[str, ...] = ("train", "val", "test")


def load_all_records() -> list[ClipRecord]:
    """Every extracted clip, regardless of its original Phase 1/2 split."""
    records: list[ClipRecord] = []
    for split in ALL_SPLITS:
        records.extend(read_clip_records(split))
    return records


def run_cv(
    config: str, feature_set: FeatureSet, space: CoordSpace, *, drop_duration: bool
) -> dict[str, Any]:
    """One LOPO-CV pass for one configuration and duration-feature setting."""
    records = load_all_records()
    x, y = build_split_matrix(records, feature_set, space)
    names = feature_names(feature_set)
    groups = np.array([r.participant_id for r in records])

    if drop_duration:
        drop = [names.index(name) for name in DURATION_PROXY_FEATURES if name in names]
        keep = [i for i in range(x.shape[1]) if i not in drop]
        x = x[:, keep]
        kept_names = [names[i] for i in keep]
    else:
        kept_names = names

    logo = LeaveOneGroupOut()
    out_of_fold = np.empty(len(y), dtype=object)
    folds: list[dict[str, Any]] = []
    for train_idx, test_idx in logo.split(x, y, groups):
        held_out = str(groups[test_idx][0])
        model = build_model(config)
        model.fit(x[train_idx], y[train_idx])
        predictions = model.predict(x[test_idx])
        out_of_fold[test_idx] = predictions
        report = score_split(
            name=config,
            split=f"held-out-{held_out}",
            y_true=y[test_idx],
            y_pred=predictions,
            labels=EXERCISE_CODES,
        )
        folds.append(
            {
                "participant": held_out,
                "n_test": int(len(test_idx)),
                "accuracy": report.accuracy,
                "balanced_accuracy": report.balanced_accuracy,
                "macro_f1": report.macro_f1,
            }
        )
        print(
            f"  [{held_out}] n={len(test_idx):>3} acc={report.accuracy:.3f} "
            f"bal={report.balanced_accuracy:.3f} macroF1={report.macro_f1:.3f}",
            flush=True,
        )

    pooled = score_split(
        name=config,
        split="pooled-out-of-fold",
        y_true=y,
        y_pred=out_of_fold,
        labels=EXERCISE_CODES,
    )
    fold_acc = np.array([f["accuracy"] for f in folds], dtype=float)
    return {
        "config": config,
        "feature_set": feature_set,
        "space": space,
        "drop_duration_features": drop_duration,
        "dropped_features": [n for n in names if n not in kept_names],
        "n_features": int(x.shape[1]),
        "n_clips": int(len(y)),
        "participants": sorted({str(g) for g in groups}),
        "class_distribution": class_distribution(y.tolist()),
        "folds": folds,
        "fold_accuracy_mean": float(fold_acc.mean()),
        "fold_accuracy_std": float(fold_acc.std(ddof=1)) if len(fold_acc) > 1 else 0.0,
        "pooled": pooled.as_dict(),
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--config", default="hist_gradient_boosting")
    parser.add_argument("--feature-set", default="full", choices=("compact", "full"))
    parser.add_argument("--space", default="bodycentric", choices=("raw", "bodycentric"))
    args = parser.parse_args(argv)
    feature_set: FeatureSet = args.feature_set
    space: CoordSpace = args.space

    variants: list[dict[str, Any]] = []
    for drop_duration in (False, True):
        label = "without clip_frames" if drop_duration else "with clip_frames"
        print(f"[{args.config}|{feature_set}|{space}] {label}", flush=True)
        result = run_cv(args.config, feature_set, space, drop_duration=drop_duration)
        pooled = result["pooled"]
        print(
            f"  pooled acc={pooled['accuracy']:.3f} bal={pooled['balanced_accuracy']:.3f} "
            f"macroF1={pooled['macro_f1']:.3f} | fold acc mean="
            f"{result['fold_accuracy_mean']:.3f} std={result['fold_accuracy_std']:.3f}\n",
            flush=True,
        )
        variants.append(result)

    payload = {
        "stage": "cross_validation",
        "generated_utc": datetime.now(UTC).isoformat(timespec="seconds"),
        "protocol": (
            "leave-one-participant-out over all 674 clips / 9 participants; "
            "pooled metrics computed on out-of-fold predictions"
        ),
        "variants": variants,
    }
    EXPERIMENTS_DIR.mkdir(parents=True, exist_ok=True)
    (EXPERIMENTS_DIR / "cross_validation.json").write_text(
        json.dumps(payload, indent=2), encoding="utf-8"
    )
    print(f"wrote {EXPERIMENTS_DIR / 'cross_validation.json'}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
