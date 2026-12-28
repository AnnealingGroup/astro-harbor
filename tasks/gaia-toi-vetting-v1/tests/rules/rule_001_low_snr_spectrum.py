"""Rule 001 (Promoted from L3): Flag submissions claiming high LAMOST confidence when spectra SNR < 8.0."""

from __future__ import annotations

from pathlib import Path
from typing import Any

import pandas as pd


def check_low_snr_spectrum_flag(verdict_data: dict[str, Any], dataset_dir: Path) -> list[str]:
    lam_path = dataset_dir / "public" / "lamost_dr11_epochs.parquet"
    if not lam_path.exists():
        return []
    lam_df = pd.read_parquet(lam_path)
    flags: list[str] = []
    for item in verdict_data.get("items", []):
        tid = str(item.get("target_id", ""))
        m = item.get("measurements", {})
        if m.get("lamost_n_nights", 0) > 0 and item.get("verdict") == "PC_PRIORITY":
            sub = lam_df[lam_df["toi_id"].astype(str) == tid]
            if not sub.empty and (sub["snr"] >= 8.0).sum() == 0:
                flags.append(f"RULE_001_ONLY_LOW_SNR_LAMOST:{tid}")
    return flags

