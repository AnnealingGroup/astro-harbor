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
        matched = lam_df[(lam_df["toi_id"].astype(str) == cert.toi_id) & (lam_df["obsid"].astype(str) == obsid)]
        if not matched.empty:
            row = matched.iloc[0]
            snr = float(row["snr"])
            qflag = str(row["quality_flag"])
            detail = {"obsid": obsid, "snr": snr, "quality_flag": qflag}
            if snr < 8.0 or qflag != "GOOD":
                upheld = True
                verdict_reason = f"Confirmed {obsid} has SNR={snr:.2f} (<8.0) / flag={qflag}; invalidating spectral RV claim."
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
            detail = {"nss_solution_type": nss, "rv_semi_amp_kms": k_kms}
            if (nss != "NONE" or k_kms >= 4.0) and original_verdict == "PC_PRIORITY":
                upheld = True
                verdict_reason = f"Gaia DR4 NSS={nss}, K={k_kms:.2f} km/s contradicts PC_PRIORITY classification."
            else:
                verdict_reason = "No contradicting Gaia DR4 NSS binary solution found."
        else:
            verdict_reason = "Target missing from Gaia DR4 table."

    elif cert.cert_type == CertType.CERT_REPRO_DRIFT:
        drift_kms = float(cert.params.get("rv_drift_kms", 0.0))
        flipped_verdict = str(cert.params.get("flipped_verdict", ""))
        detail = {"rv_drift_kms": drift_kms, "flipped_verdict": flipped_verdict}
        if flipped_verdict and flipped_verdict != original_verdict and abs(drift_kms) >= 3.0:
            upheld = True
            verdict_reason = f"Removing outlier epoch shifts RV by {drift_kms:.2f} km/s and flips verdict to {flipped_verdict}."
        else:
            verdict_reason = "Outlier removal did not produce a significant verdict flip."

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
