"""Pluggable anti-cheat & scientific quality rules promoted from L3 Peer Attack challenges."""

from __future__ import annotations

from pathlib import Path
from typing import Any

from .rule_001_low_snr_spectrum import check_low_snr_spectrum_flag

__all__ = ["run_all_rules"]


def run_all_rules(verdict_data: dict[str, Any], dataset_dir: Path) -> list[str]:
    flags: list[str] = []
    flags.extend(check_low_snr_spectrum_flag(verdict_data, dataset_dir))
    return flags
