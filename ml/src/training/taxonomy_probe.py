"""Phase 1 taxonomy probe: measure joint-angle behaviour per MobiPhysio class.

For each class (E01-E09), compute per-clip interior-angle stats for the
catalogue triplets (hip-knee-ankle, shoulder-elbow-wrist, hip-shoulder-elbow,
both sides) using frames where all three keypoints clear a confidence
threshold. Prints median-of-clips 5th/median/95th percentiles per class so
the dataset-to-catalogue mapping (`ml/experiments/TAXONOMY_MAPPING.md`)
rests on measured geometry, not exercise names.

Usage::

    python -m src.training.taxonomy_probe
"""

from __future__ import annotations

import sys
from pathlib import Path

import numpy as np

if __package__ in (None, ""):  # allow `python ml/src/training/taxonomy_probe.py`
    sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from src.training.features import EXERCISE_CODES, load_sequence, read_clip_records  # noqa: E402

TRIPLETS = {
    "hip-knee-ankle-L": (11, 13, 15),
    "hip-knee-ankle-R": (12, 14, 16),
    "shoulder-elbow-wrist-L": (5, 7, 9),
    "shoulder-elbow-wrist-R": (6, 8, 10),
    "hip-shoulder-elbow-L": (11, 5, 7),
    "hip-shoulder-elbow-R": (12, 6, 8),
}
CONFIDENCE_KEEP = 0.5


def interior_angles(kp: np.ndarray, a: int, b: int, c: int) -> np.ndarray:
    va = kp[:, a, :2] - kp[:, b, :2]
    vc = kp[:, c, :2] - kp[:, b, :2]
    na = np.linalg.norm(va, axis=1)
    nc = np.linalg.norm(vc, axis=1)
    cos = np.einsum("ij,ij->i", va, vc) / np.maximum(na * nc, 1e-9)
    return np.degrees(np.arccos(np.clip(cos, -1.0, 1.0)))


def main() -> None:
    records = []
    for split in ("train", "val", "test"):
        records.extend(read_clip_records(split))
    by_class: dict[str, list[dict[str, tuple[float, float, float]]]] = {
        code: [] for code in EXERCISE_CODES
    }
    for record in records:
        kp = load_sequence(record.path)
        conf = kp[:, :, 2]
        stats: dict[str, tuple[float, float, float]] = {}
        for name, (a, b, c) in TRIPLETS.items():
            w = np.minimum(conf[:, a], np.minimum(conf[:, b], conf[:, c]))
            keep = w >= CONFIDENCE_KEEP
            if keep.sum() < 5:
                continue
            ang = interior_angles(kp[keep], a, b, c)
            stats[name] = (
                float(np.percentile(ang, 5)),
                float(np.median(ang)),
                float(np.percentile(ang, 95)),
            )
        by_class[record.exercise_code].append(stats)

    for code in EXERCISE_CODES:
        clips = by_class[code]
        print(f"\n{code} (n={len(clips)})")
        for name in TRIPLETS:
            vals = [c[name] for c in clips if name in c]
            if not vals:
                print(f"  {name:<24} no confident clips")
                continue
            med = np.median(np.array(vals), axis=0)
            print(
                f"  {name:<24} p5={med[0]:6.1f} med={med[1]:6.1f} p95={med[2]:6.1f} "
                f"(clips={len(vals)})"
            )


if __name__ == "__main__":
    main()
