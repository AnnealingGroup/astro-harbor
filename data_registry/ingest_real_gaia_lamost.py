"""Phase 2 ingestion template for real 1-2 GB Gaia DR4 + LAMOST DR11 + NASA TESS slices.

This script defines the frozen schema contract for replacing the M1 physics-fidelity demo
slice with real archival TAP/DataLink & LAMOST DR11 downloads without changing any downstream
verifier, API, or frontend code.
"""

from __future__ import annotations

import argparse
from pathlib import Path


def main() -> None:
    parser = argparse.ArgumentParser(description="Ingest frozen Gaia DR4 + LAMOST DR11 + TESS archive slices")
    parser.add_argument("--toi-csv", type=Path, required=True, help="Frozen NASA ExoFOP TOI catalog CSV")
    parser.add_argument("--gaia-parquet", type=Path, required=True, help="Gaia DR4 cross-matched astrometry/NSS/RV parquet")
    parser.add_argument("--lamost-dir", type=Path, required=True, help="LAMOST DR11 matched spectra & RV directory")
    parser.add_argument("--out-dir", type=Path, default=Path(__file__).resolve().parent / "gaia-toi-vetting-v1")
    args = parser.parse_args()
    raise SystemExit(
        f"Phase 2 ingestion contract ready. Provide real archive files at {args.toi_csv}, "
        f"{args.gaia_parquet}, {args.lamost_dir} to freeze into {args.out_dir}."
    )


if __name__ == "__main__":
    main()
