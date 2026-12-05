"""Largest-Triangle-Three-Buckets (LTTB) downsampling for TESS light curves."""

from __future__ import annotations

import numpy as np


def lttb_downsample(x: np.ndarray, y: np.ndarray, threshold: int = 600) -> tuple[np.ndarray, np.ndarray]:
    """Downsample 1D curve (x, y) to <= threshold points preserving transit dips and peaks."""
    n = len(x)
    if n <= threshold or threshold < 3:
        return x, y

    sampled_x = np.empty(threshold, dtype=float)
    sampled_y = np.empty(threshold, dtype=float)
    sampled_x[0], sampled_y[0] = x[0], y[0]
    sampled_x[-1], sampled_y[-1] = x[-1], y[-1]

    bucket_size = (n - 2) / (threshold - 2)
    a = 0
    for i in range(threshold - 2):
        avg_start = int(np.floor((i + 1) * bucket_size)) + 1
        avg_end = int(np.floor((i + 2) * bucket_size)) + 1
        avg_end = min(avg_end, n)
        avg_x = float(np.mean(x[avg_start:avg_end])) if avg_end > avg_start else float(x[-1])
        avg_y = float(np.mean(y[avg_start:avg_end])) if avg_end > avg_start else float(y[-1])

        range_start = int(np.floor(i * bucket_size)) + 1
        range_end = int(np.floor((i + 1) * bucket_size)) + 1
        range_end = min(range_end, n - 1)
        if range_end <= range_start:
            range_end = range_start + 1

        ax, ay = float(x[a]), float(y[a])
        rx = x[range_start:range_end]
        ry = y[range_start:range_end]
        areas = np.abs((ax - avg_x) * (ry - ay) - (ax - rx) * (avg_y - ay)) * 0.5
        best_rel = int(np.argmax(areas))
        a = range_start + best_rel
        sampled_x[i + 1] = x[a]
        sampled_y[i + 1] = y[a]

    return sampled_x, sampled_y
