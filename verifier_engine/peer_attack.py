"""L3 Peer Attack adjudication engine with negative-sum staking & 4 deterministic falsification certificates."""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
from typing import Any

import pandas as pd

from verifier_engine.schemas import CertType, FalsificationCertificate

SUBMIT_STAKE = 100.0
CHALLENGE_STAKE = 50.0
CHALLENGE_UPHELD_BOUNTY = 80.0  # Challenger gets 50 stake back + 80 bounty; submitter loses 100 -> net collusion = -20
CHALLENGE_REJECTED_COMPENSATION = 30.0  # Original author gets 30 from slashed 50 stake; 20 burned


@dataclass
class AttackAdjudicationResult:
    upheld: bool
    cert_type: CertType
    reason: str
    submitter_delta: float
    challenger_delta: float
    evidence_summary: dict[str, Any]


def adjudicate_certificate(
    cert: FalsificationCertificate,
    original_verdict: str,
    dataset_dir: Path,
    original_measurements: dict[str, Any] | None = None,
) -> AttackAdjudicationResult:
    """Deterministically verify a FalsificationCertificate against frozen Gaia/LAMOST catalogs."""
    pub_dir = dataset_dir / "public"
    cat_df = pd.read_parquet(pub_dir / "toi_catalog_batch_01.parquet")
    cat_row = cat_df[cat_df["toi_id"].astype(str) == cert.toi_id]
    if cat_row.empty:
        return AttackAdjudicationResult(
            upheld=False,
            cert_type=cert.cert_type,
            reason=f"Target {cert.toi_id} not found in frozen catalog",
            submitter_delta=CHALLENGE_REJECTED_COMPENSATION,
            challenger_delta=-CHALLENGE_STAKE,
            evidence_summary={},
        )
    target_meta = cat_row.iloc[0]
    depth_ppm = float(target_meta["tess_depth_ppm"])
    tess_period = float(target_meta["tess_period_days"])

    upheld = False
    detail: dict[str, Any] = {}
    verdict_reason = ""

    if cert.cert_type == CertType.CERT_NEIGHBOR_BLEND:
        nb_df = pd.read_parquet(pub_dir / "gaia_dr4_neighbors.parquet")
        nb_sub = nb_df[nb_df["toi_id"].astype(str) == cert.toi_id]
        req_nb_id = str(cert.params.get("neighbor_gaia_id", ""))
        matched = nb_sub[nb_sub["neighbor_gaia_id"].astype(str) == req_nb_id] if req_nb_id else nb_sub
        if not matched.empty:
            best = matched.iloc[0]
            sep = float(best["sep_arcsec"])
            dg = float(best["delta_gmag"])
            flux_ratio = 10.0 ** (-0.4 * dg)
            max_apparent_depth = (flux_ratio / (1.0 + flux_ratio)) * 1e6 * 0.5
            dilution_ratio = max_apparent_depth / max(depth_ppm, 1.0)
            detail = {"neighbor_gaia_id": str(best["neighbor_gaia_id"]), "sep_arcsec": sep, "delta_gmag": dg, "dilution_ratio": round(dilution_ratio, 3)}
            if sep <= 10.0 and dilution_ratio >= 0.75 and original_verdict == "PC_PRIORITY":
                upheld = True
                verdict_reason = f"Confirmed bright neighbor blend ({detail['neighbor_gaia_id']}, sep={sep}\", dG={dg}) explains {dilution_ratio*100:.0f}% of transit depth."
            else:
                verdict_reason = "Neighbor dilution insufficient or original verdict already accounted for blend."
        else:
            verdict_reason = "Specified neighbor not present within 10 arcsec in frozen Gaia catalog."

    elif cert.cert_type == CertType.CERT_LOW_SNR_SPECTRUM:
        lam_df = pd.read_parquet(pub_dir / "lamost_dr11_epochs.parquet")
        obsid = str(cert.params.get("obsid", ""))
        all_target_lam = lam_df[lam_df["toi_id"].astype(str) == cert.toi_id]
        matched = all_target_lam[all_target_lam["obsid"].astype(str) == obsid]
        if not matched.empty:
            row = matched.iloc[0]
            snr = float(row["snr"])
            qflag = str(row["quality_flag"])
            is_bad = snr < 8.0 or qflag != "GOOD"
            good_only = all_target_lam[(all_target_lam["snr"] >= 8.0) & (all_target_lam["quality_flag"] == "GOOD")]
            good_drv = float(good_only["rv_kms"].max() - good_only["rv_kms"].min()) if len(good_only) >= 2 else (0.0 if len(good_only) == 1 else None)
            all_drv = float(all_target_lam["rv_kms"].max() - all_target_lam["rv_kms"].min()) if len(all_target_lam) >= 2 else None
            sub_drv = original_measurements.get("lamost_delta_rv_kms") if original_measurements else None

            contaminated = True
            if original_measurements is not None:
                if good_drv is None:
                    contaminated = sub_drv is not None
                elif sub_drv is None:
                    contaminated = False
                else:
                    contaminated = abs(float(sub_drv) - good_drv) >= 2.0 or (
                        all_drv is not None and abs(float(sub_drv) - all_drv) <= 1.0 and abs(all_drv - good_drv) >= 2.0
                    )

            detail = {"obsid": obsid, "snr": snr, "quality_flag": qflag, "submitted_lam_drv": sub_drv, "clean_lam_drv": good_drv}
            if is_bad and contaminated:
                upheld = True
                verdict_reason = f"Confirmed {obsid} has SNR={snr:.2f} / flag={qflag} and directly contaminated submitted spectral RV."
            elif is_bad and not contaminated:
                verdict_reason = f"Spectrum {obsid} is low-SNR, but original submission already excluded it properly."
            else:
                verdict_reason = f"Spectrum {obsid} passes quality check (SNR={snr:.2f}, flag={qflag})."
        else:
            verdict_reason = f"Observation {obsid} not found for {cert.toi_id}."

    elif cert.cert_type == CertType.CERT_GAIA_NSS_MISMATCH:
        gaia_df = pd.read_parquet(pub_dir / "gaia_dr4_astrometry_nss.parquet")
        matched = gaia_df[gaia_df["toi_id"].astype(str) == cert.toi_id]
        if not matched.empty:
            row = matched.iloc[0]
            nss = str(row["nss_solution_type"])
            k_kms = float(row["rv_semi_amp_kms"]) if pd.notna(row["rv_semi_amp_kms"]) else 0.0
            nss_p = float(row["nss_period_days"]) if "nss_period_days" in row and pd.notna(row["nss_period_days"]) else None
            commensurate = (
                nss_p is not None
                and tess_period > 0
                and min(abs(nss_p - k * tess_period) / tess_period for k in (0.5, 1.0, 2.0)) <= 0.08
            )
            detail = {"nss_solution_type": nss, "rv_semi_amp_kms": k_kms, "nss_period_days": nss_p, "commensurate": commensurate}
            if ((nss != "NONE" and (nss_p is None or commensurate)) or k_kms >= 4.0) and original_verdict == "PC_PRIORITY":
                upheld = True
                verdict_reason = f"Gaia DR4 NSS={nss} (P={nss_p}), K={k_kms:.2f} km/s contradicts PC_PRIORITY classification."
            else:
                verdict_reason = "No commensurate Gaia DR4 binary orbit contradicts PC_PRIORITY."
        else:
            verdict_reason = "Target missing from Gaia DR4 table."

    elif cert.cert_type == CertType.CERT_REPRO_DRIFT:
        # Never trust self-reported rv_drift_kms or flipped_verdict: recompute deterministically from frozen epochs!
        outlier_idx = cert.params.get("outlier_epoch_index")
        outlier_obsid = str(cert.params.get("outlier_obsid", "")) if cert.params.get("outlier_obsid") else ""
        if outlier_obsid:
            lam_df = pd.read_parquet(pub_dir / "lamost_dr11_epochs.parquet")
            sub_lam = lam_df[lam_df["toi_id"].astype(str) == cert.toi_id].reset_index(drop=True)
            if len(sub_lam) >= 3 and outlier_obsid in set(sub_lam["obsid"].astype(str)):
                before_drv = float(sub_lam["rv_kms"].max() - sub_lam["rv_kms"].min())
                rem = sub_lam[sub_lam["obsid"].astype(str) != outlier_obsid]
                after_drv = float(rem["rv_kms"].max() - rem["rv_kms"].min()) if len(rem) >= 2 else 0.0
                actual_drift = abs(before_drv - after_drv)
                detail = {"source": "LAMOST", "outlier_obsid": outlier_obsid, "before_drv": round(before_drv, 3), "after_drv": round(after_drv, 3), "drift": round(actual_drift, 3)}
                crossed = (before_drv >= 8.0 and after_drv < 8.0 and original_verdict == "FP_EB") or (before_drv < 8.0 and after_drv >= 8.0 and original_verdict == "PC_PRIORITY")
                if actual_drift >= 3.0 and crossed:
                    upheld = True
                    verdict_reason = f"Server-verified outlier removal ({outlier_obsid}) shifts LAMOST dRV by {actual_drift:.2f} km/s and flips physical regime."
                else:
                    verdict_reason = f"Recomputed LAMOST drift ({actual_drift:.2f} km/s) did not flip binary regime."
            else:
                verdict_reason = "Valid LAMOST outlier_obsid not found for deterministic recomputation."
        elif outlier_idx is not None:
            rv_df = pd.read_parquet(pub_dir / "gaia_dr4_rv_epochs.parquet")
            sub_rv = rv_df[rv_df["toi_id"].astype(str) == cert.toi_id].reset_index(drop=True)
            idx_int = int(outlier_idx)
            if len(sub_rv) >= 3 and 0 <= idx_int < len(sub_rv):
                before_k = 0.5 * float(sub_rv["rv_kms"].max() - sub_rv["rv_kms"].min())
                rem = sub_rv.drop(index=idx_int)
                after_k = 0.5 * float(rem["rv_kms"].max() - rem["rv_kms"].min()) if len(rem) >= 2 else 0.0
                actual_drift = abs(before_k - after_k)
                detail = {"source": "Gaia_DR4", "outlier_epoch_index": idx_int, "before_k": round(before_k, 3), "after_k": round(after_k, 3), "drift": round(actual_drift, 3)}
                crossed = (before_k >= 4.0 and after_k < 4.0 and original_verdict == "FP_EB") or (before_k < 4.0 and after_k >= 4.0 and original_verdict == "PC_PRIORITY")
                if actual_drift >= 3.0 and crossed:
                    upheld = True
                    verdict_reason = f"Server-verified epoch #{idx_int} removal shifts Gaia K by {actual_drift:.2f} km/s and flips physical regime."
                else:
                    verdict_reason = f"Recomputed Gaia K drift ({actual_drift:.2f} km/s) did not cross binary threshold."
            else:
                verdict_reason = "Valid outlier_epoch_index out of bounds for deterministic recomputation."
        else:
            verdict_reason = "CERT_REPRO_DRIFT requires verifiable outlier_epoch_index or outlier_obsid."

    elif cert.cert_type == CertType.CERT_FALSE_REJECTION:
        if original_verdict not in {"FP_EB", "FP_NEB"}:
            verdict_reason = "CERT_FALSE_REJECTION only applies to FP_EB or FP_NEB rejections."
        else:
            gaia_df = pd.read_parquet(pub_dir / "gaia_dr4_astrometry_nss.parquet")
            nb_df = pd.read_parquet(pub_dir / "gaia_dr4_neighbors.parquet")
            g_row = gaia_df[gaia_df["toi_id"].astype(str) == cert.toi_id]
            k_kms = float(g_row.iloc[0]["rv_semi_amp_kms"]) if not g_row.empty and pd.notna(g_row.iloc[0]["rv_semi_amp_kms"]) else 0.0
            nss = str(g_row.iloc[0]["nss_solution_type"]) if not g_row.empty else "NONE"
            nb_sub = nb_df[nb_df["toi_id"].astype(str) == cert.toi_id]
            has_blend = False
            for _, nb in nb_sub.iterrows():
                if float(nb["sep_arcsec"]) <= 10.0:
                    fr = 10.0 ** (-0.4 * float(nb["delta_gmag"]))
                    if ((fr / (1.0 + fr)) * 1e6 * 0.5) / max(depth_ppm, 1.0) >= 0.75:
                        has_blend = True
            detail = {"k_kms": k_kms, "nss": nss, "has_close_blend": has_blend}
            if k_kms < 1.5 and nss == "NONE" and not has_blend:
                upheld = True
                verdict_reason = f"Confirmed false rejection: K={k_kms:.2f} km/s (<1.5), NSS=NONE, and no severe blend; candidate stands."
            else:
                verdict_reason = "Original FP rejection has supporting physical evidence."

    if upheld:
        return AttackAdjudicationResult(
            upheld=True,
            cert_type=cert.cert_type,
            reason=verdict_reason,
            submitter_delta=-SUBMIT_STAKE,
            challenger_delta=CHALLENGE_UPHELD_BOUNTY,
            evidence_summary=detail,
        )
    return AttackAdjudicationResult(
        upheld=False,
        cert_type=cert.cert_type,
        reason=verdict_reason,
        submitter_delta=CHALLENGE_REJECTED_COMPENSATION,
        challenger_delta=-CHALLENGE_STAKE,
        evidence_summary=detail,
    )
