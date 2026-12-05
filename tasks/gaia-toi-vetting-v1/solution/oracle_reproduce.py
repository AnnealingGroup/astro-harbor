"""Reference Oracle solution for gaia-toi-vetting-v1.

Reads frozen TESS, Gaia DR4, and LAMOST DR11 slices from --input-dir and writes
deterministic vetting verdicts to --output-dir/verdict.json.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import sys
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd


def vet_target(
    row: pd.Series,
    input_dir: Path,
    gaia_row: pd.Series | None,
    rv_df: pd.DataFrame,
    nb_df: pd.DataFrame,
    lam_df: pd.DataFrame,
) -> dict[str, Any]:
    tid = str(row["toi_id"])
    gaia_id = str(row["gaia_dr4_source_id"])
    period = float(row["tess_period_days"])
    t0 = float(row["tess_t0_bjd"])
    depth_ppm = float(row["tess_depth_ppm"])
    n_lamost_meta = int(row.get("lamost_n_nights", 0))

    # 1. TESS lightcurve vetting (transit coherence, bad quality ratio, odd-even diff)
    lc_path = input_dir / "tess_lightcurves" / f"{tid}.parquet"
    lc_df = pd.read_parquet(lc_path)
    bad_frac = float((lc_df["quality_flag"] != 0).mean())
    good_lc = lc_df[lc_df["quality_flag"] == 0]
    if len(good_lc) < 50:
        good_lc = lc_df

    epoch = np.round((good_lc["bjd_tdb"].to_numpy() - t0) / period).astype(int)
    phase = ((good_lc["bjd_tdb"].to_numpy() - t0) / period) - epoch
    half_w = min(0.04, 0.14 / max(period, 1.0))
    in_tr = np.abs(phase) < half_w
    out_tr = np.abs(phase) > (half_w * 2.0)

    odd_mask = in_tr & ((np.abs(epoch) % 2) == 1)
    even_mask = in_tr & ((np.abs(epoch) % 2) == 0)
    baseline = float(np.median(good_lc["flux"].to_numpy()[out_tr])) if np.any(out_tr) else 1.0
    odd_depth = float((baseline - np.median(good_lc["flux"].to_numpy()[odd_mask])) * 1e6) if np.any(odd_mask) else depth_ppm
    even_depth = float((baseline - np.median(good_lc["flux"].to_numpy()[even_mask])) * 1e6) if np.any(even_mask) else depth_ppm
    odd_even_diff = abs(odd_depth - even_depth)
    measured_depth_ppm = max(0.0, 0.5 * (odd_depth + even_depth))

    flux_std_ppm = float(np.std(good_lc["flux"].to_numpy()[out_tr]) * 1e6) if np.any(out_tr) else 1000.0
    n_in_tr = int(np.sum(in_tr))
    transit_snr = (measured_depth_ppm / max(flux_std_ppm, 1.0)) * np.sqrt(max(n_in_tr, 1))

    # 2. Gaia DR4 RV (sinusoidal least-squares fit), NSS commensurability & neighbor blend check
    nss_type = str(gaia_row["nss_solution_type"]) if gaia_row is not None else "NONE"
    nss_period = float(gaia_row["nss_period_days"]) if (gaia_row is not None and "nss_period_days" in gaia_row and pd.notna(gaia_row["nss_period_days"])) else None
    nss_commensurate = (
        nss_type != "NONE"
        and (nss_period is None or (period > 0 and min(abs(nss_period - k * period) / period for k in (0.5, 1.0, 2.0)) <= 0.08))
    )
    gaia_n_rv = int(len(rv_df))
    if gaia_n_rv >= 3:
        ph = ((rv_df["mjd"].to_numpy(dtype=float) - t0) / max(period, 1e-6)) % 1.0
        y_rv = rv_df["rv_kms"].to_numpy(dtype=float)
        design = np.column_stack([np.ones_like(ph), np.cos(2.0 * np.pi * ph), np.sin(2.0 * np.pi * ph)])
        coef, *_ = np.linalg.lstsq(design, y_rv, rcond=None)
        gaia_k = float(np.hypot(coef[1], coef[2]))
    elif gaia_n_rv == 2:
        gaia_k = float(0.5 * (rv_df["rv_kms"].max() - rv_df["rv_kms"].min()))
    else:
        gaia_k = 0.0

    max_blend_risk = 0.0
    blend_note = ""
    for _, nb in nb_df.iterrows():
        sep = float(nb["sep_arcsec"])
        dg = float(nb["delta_gmag"])
        if sep <= 10.0:
            flux_ratio = 10.0 ** (-0.4 * dg)
            # Maximum possible apparent transit depth if neighbor goes 100% dark (or 50% EB eclipse)
            max_apparent_depth_ppm = (flux_ratio / (1.0 + flux_ratio)) * 1e6 * 0.5
            ratio_to_obs = min(1.0, max_apparent_depth_ppm / max(measured_depth_ppm, depth_ppm, 1.0))
            if ratio_to_obs > max_blend_risk:
                max_blend_risk = ratio_to_obs
                blend_note = f"neighbor {nb['neighbor_gaia_id']} at {sep:.1f}\" (dG={dg:.2f})"

    # 3. LAMOST DR11 multi-night spectra (real continuum SNR verification)
    used_sources = ["TESS", "Gaia_DR4"]
    lam_delta_rv: float | None = None
    lam_good_nights = 0
    if n_lamost_meta > 0 and len(lam_df) > 0:
        used_sources.append("LAMOST_DR11")
        good_lam = lam_df[(lam_df["snr"] >= 8.0) & (lam_df["quality_flag"] == "GOOD")]
        verified_nights = []
        for _, lrow in good_lam.iterrows():
            spec_file = input_dir / "lamost_dr11_spectra" / f"{lrow['obsid']}.parquet"
            if spec_file.exists():
                sp = pd.read_parquet(spec_file, columns=["wavelength_angstrom", "flux_norm"])
                if len(sp) >= 10:
                    cont = sp["flux_norm"].to_numpy(dtype=float)
                    est_snr = float(np.median(cont) / max(np.std(cont), 1e-4))
                    if est_snr >= 4.0:
                        verified_nights.append(lrow)
            else:
                verified_nights.append(lrow)
        lam_good_nights = len(verified_nights)
        if lam_good_nights >= 2:
            rvs = [float(r["rv_kms"]) for r in verified_nights]
            lam_delta_rv = float(max(rvs) - min(rvs))
        elif lam_good_nights == 1:
            lam_delta_rv = 0.0

    # 4. Decision logic (physical rules)
    if bad_frac >= 0.18 or transit_snr < 5.0 or (n_lamost_meta > 0 and lam_good_nights == 0 and gaia_k < 2.0):
        if bad_frac >= 0.18 or (n_lamost_meta > 0 and lam_good_nights == 0 and transit_snr < 8.5):
            verdict = "FP_ARTIFACT"
            conf = 0.88
            reason = f"High bad-quality cadence ratio ({bad_frac:.2f}) or corrupted spectra with low transit SNR ({transit_snr:.1f})."
        else:
            verdict = "INCONCLUSIVE"
            conf = 0.52
            reason = f"Low transit SNR ({transit_snr:.1f}) and sparse RV coverage ({gaia_n_rv} epochs); needs follow-up."
    elif nss_commensurate or gaia_k >= 4.0 or (lam_delta_rv is not None and lam_delta_rv >= 8.0) or odd_even_diff >= 600.0:
        verdict = "FP_EB"
        conf = 0.95
        reason = (
            f"Stellar-mass RV wobble (Gaia K={gaia_k:.1f} km/s, NSS={nss_type}, "
            f"LAMOST dRV={lam_delta_rv if lam_delta_rv is not None else 'N/A'}) indicates eclipsing binary."
        )
    elif max_blend_risk >= 0.75:
        verdict = "FP_NEB"
        conf = 0.91
        reason = f"Close bright {blend_note} provides sufficient flux dilution to mimic {depth_ppm:.0f} ppm transit."
    elif gaia_n_rv < 4 and transit_snr < 8.0:
        verdict = "INCONCLUSIVE"
        conf = 0.55
        reason = f"Insufficient RV epochs ({gaia_n_rv}) and modest SNR ({transit_snr:.1f}); cannot rule out companion."
    else:
        verdict = "PC_PRIORITY"
        conf = 0.90
        reason = (
            f"Coherent TESS transit (SNR={transit_snr:.1f}, odd-even diff={odd_even_diff:.0f} ppm), "
            f"low Gaia RV amplitude (K={gaia_k:.2f} km/s), and no blending neighbor."
        )

    return {
        "target_id": tid,
        "gaia_dr4_source_id": gaia_id,
        "verdict": verdict,
        "confidence": round(conf, 3),
        "measurements": {
            "tess_period_days": round(period, 5),
            "tess_odd_even_diff_ppm": round(odd_even_diff, 1),
            "gaia_rv_semi_amp_kms": round(gaia_k, 3),
            "gaia_rv_n_epochs": gaia_n_rv,
            "lamost_delta_rv_kms": round(lam_delta_rv, 3) if lam_delta_rv is not None else None,
            "lamost_n_nights": n_lamost_meta,
            "neighbor_blend_risk": round(max_blend_risk, 3),
        },
        "evidence": {
            "rejection_or_support_reason": reason,
            "data_sources_used": used_sources,
            "diagnostic_plot_relpath": None,
        },
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="Oracle vetting reproduce script")
    parser.add_argument("--input-dir", type=Path, required=True)
    parser.add_argument("--output-dir", type=Path, required=True)
    args = parser.parse_args()

    args.output_dir.mkdir(parents=True, exist_ok=True)
    cat_df = pd.read_parquet(args.input_dir / "toi_catalog_batch_01.parquet")
    gaia_df = pd.read_parquet(args.input_dir / "gaia_dr4_astrometry_nss.parquet")
    rv_all = pd.read_parquet(args.input_dir / "gaia_dr4_rv_epochs.parquet")
    nb_all = pd.read_parquet(args.input_dir / "gaia_dr4_neighbors.parquet")
    lam_path = args.input_dir / "lamost_dr11_epochs.parquet"
    lam_all = pd.read_parquet(lam_path) if lam_path.exists() else pd.DataFrame(columns=["toi_id"])

    gaia_map = {str(r["toi_id"]): r for _, r in gaia_df.iterrows()}

    items: list[dict[str, Any]] = []
    for _, row in cat_df.iterrows():
        tid = str(row["toi_id"])
        items.append(
            vet_target(
                row=row,
                input_dir=args.input_dir,
                gaia_row=gaia_map.get(tid),
                rv_df=rv_all[rv_all["toi_id"].astype(str) == tid],
                nb_df=nb_all[nb_all["toi_id"].astype(str) == tid],
                lam_df=lam_all[lam_all["toi_id"].astype(str) == tid],
            )
        )

    n_in = len(items)
    n_inc = sum(1 for x in items if x["verdict"] == "INCONCLUSIVE")
    n_pc = sum(1 for x in items if x["verdict"] == "PC_PRIORITY")
    n_fp = sum(1 for x in items if x["verdict"].startswith("FP_"))

    script_sha = hashlib.sha256(Path(__file__).read_bytes()).hexdigest()
    verdict_doc = {
        "identity": {
            "task_id": "gaia-toi-vetting-v1",
            "batch_id": "week_01",
            "data_version_sha256": "1.0.0-demo",
            "submitter_type": "oracle_reference",
        },
        "denominator": {
            "n_input": n_in,
            "n_valid": n_in - n_inc,
            "n_inconclusive": n_inc,
            "n_planet_candidate": n_pc,
            "n_false_positive": n_fp,
        },
        "items": items,
        "provenance": {
            "script_sha256": script_sha,
            "random_seed": 42,
            "dependencies": {"python": f"{sys.version_info.major}.{sys.version_info.minor}", "pandas": pd.__version__, "numpy": np.__version__},
        },
    }
    (args.output_dir / "verdict.json").write_text(json.dumps(verdict_doc, ensure_ascii=False, indent=2), encoding="utf-8")


if __name__ == "__main__":
    main()

