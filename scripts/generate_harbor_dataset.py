"""Generate the Official Harbor v1.0 RLVR Pilot Dataset (`datasets/astro-harbor-toi-rlvr-v1/`).

Creates 6 self-contained Harbor v1.0 tasks across 3 curriculum tiers:
- t1-lamost-spec-0001: Raw 1D LAMOST spectral RV extraction (no precomputed rv_kms!)
- t1-gaia-nss-0001: Adversarial wide-binary planet (P_nss != P_tess -> PC_PRIORITY)
- t2-toi-vet-0001: Anonymized multi-modal EB (Gauge-shifted & SO(3)-rotated)
- t2-toi-vet-0002: Counterfactual twin A (bright neighbor, low centroid offset -> Diluted PC)
- t2-toi-vet-0003: Counterfactual twin B (bright neighbor, 6.8-sigma centroid offset -> FP_NEB)
- t3-batch-vet-0001: Tier 3 micro-batch Gate A (5 public + 8 blind stars, nobody privilege drop)
"""

from __future__ import annotations

import hashlib
import json
import shutil
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd

C_KMS = 299792.458


def _make_lightcurve(
    rng: np.random.Generator,
    period: float,
    t0: float,
    depth_ppm: float,
    n_pts: int = 3600,
    odd_even_diff_ppm: float = 0.0,
    bad_frac: float = 0.01,
) -> pd.DataFrame:
    bjd = np.linspace(t0 - 12.0, t0 + 15.0, n_pts)
    flux = np.ones(n_pts, dtype=float) + rng.normal(0.0, 180e-6, size=n_pts)
    flux_err = np.full(n_pts, 180e-6, dtype=float)
    qflag = np.zeros(n_pts, dtype=int)
    if bad_frac > 0:
        n_bad = int(round(bad_frac * n_pts))
        bad_idx = rng.choice(n_pts, size=n_bad, replace=False)
        qflag[bad_idx] = 16
        flux[bad_idx] += rng.normal(0.0, 0.018, size=n_bad)

    epoch = np.round((bjd - t0) / period).astype(int)
    phase = ((bjd - t0) / period) - epoch
    half_w = min(0.04, 0.14 / max(period, 1.0))
    in_tr = np.abs(phase) < half_w
    is_odd = (np.abs(epoch) % 2) == 1
    d_odd = (depth_ppm + 0.5 * odd_even_diff_ppm) * 1e-6
    d_even = max(0.0, depth_ppm - 0.5 * odd_even_diff_ppm) * 1e-6
    shape = np.clip((1.0 - np.abs(phase) / half_w) / 0.25, 0.0, 1.0)
    flux[in_tr & is_odd] -= d_odd * shape[in_tr & is_odd]
    flux[in_tr & (~is_odd)] -= d_even * shape[in_tr & (~is_odd)]
    return pd.DataFrame({"bjd_tdb": bjd, "flux": flux, "flux_err": flux_err, "quality_flag": qflag})


def _make_raw_spectrum(
    rng: np.random.Generator,
    rv_kms: float,
    snr_target: float,
    n_wave: int = 900,
) -> pd.DataFrame:
    wave = np.linspace(6350.0, 6750.0, n_wave)
    flux = np.ones(n_wave, dtype=float)
    # H-alpha 6562.8 A + secondary Fe I 6495.0 A absorption lines shifted by Doppler velocity
    shift = 1.0 + rv_kms / C_KMS
    for line_a, depth, sigma in [(6562.8 * shift, 0.36, 2.2), (6495.0 * shift, 0.18, 2.0)]:
        flux -= depth * np.exp(-0.5 * ((wave - line_a) / sigma) ** 2)
    noise_sigma = 1.0 / max(snr_target, 0.8)
    flux += rng.normal(0.0, noise_sigma, size=n_wave)
    ivar = np.full(n_wave, 1.0 / (noise_sigma ** 2), dtype=float)
    return pd.DataFrame({"wavelength_angstrom": wave, "flux_norm": flux, "ivar": ivar})


def _write_task_common(
    task_dir: Path,
    task_id: str,
    tier: str,
    difficulty: str,
    agent_timeout: float,
    instruction: str,
    data_dest: str,
) -> None:
    for sub in ["environment/data", "solution", "tests"]:
        (task_dir / sub).mkdir(parents=True, exist_ok=True)

    task_toml = f"""version = "1.0"

[metadata]
author_name = "AstroHarbor Team"
author_email = "team@astroharbor.ai"
difficulty = "{difficulty}"
category = "astrophysics"
tags = ["exoplanet", "tess", "gaia-dr4", "lamost-dr11", "rlvr", "{tier}"]
expert_time_estimate_min = 4.0
junior_time_estimate_min = 15.0
task_tier = "{tier}"
data_release = "Gaia DR4 + LAMOST DR11 + TESS (Harbor v1.0 Pilot)"

[environment]
build_timeout_sec = 120.0
cpus = 2
memory_mb = 2048
storage_mb = 4096
gpus = 0
allow_internet = false

[agent]
timeout_sec = {agent_timeout:.1f}

[verifier]
timeout_sec = 30.0
"""
    (task_dir / "task.toml").write_text(task_toml, encoding="utf-8")
    (task_dir / "instruction.md").write_text(instruction.strip() + "\n", encoding="utf-8")

    dockerfile = f"""FROM astro-harbor-base:v1

COPY --chmod=0555 data/ {data_dest}
RUN find {data_dest.rstrip('/')} -type f -exec chmod 0444 {{}} +

WORKDIR /workspace
"""
    (task_dir / "environment" / "Dockerfile").write_text(dockerfile, encoding="utf-8")


def _single_task_grader_code() -> str:
    return '''"""Self-contained Harbor v1.0 verifier for Tier 1 & Tier 2 single-target tasks."""

from __future__ import annotations

import argparse
import json
import math
from pathlib import Path

VERDICT_ENUM = {"PC_PRIORITY", "FP_EB", "FP_NEB", "FP_ARTIFACT", "INCONCLUSIVE"}


def main() -> int:
    p = argparse.ArgumentParser()
    p.add_argument("--verdict-file", type=Path, default=Path("/workspace/verdict.json"))
    p.add_argument("--truth", type=Path, required=True)
    p.add_argument("--reward-txt", type=Path, required=True)
    p.add_argument("--reward-json", type=Path, required=True)
    p.add_argument("--report-json", type=Path, required=True)
    args = p.parse_args()

    truth = json.loads(args.truth.read_text(encoding="utf-8"))
    if not args.verdict_file.exists():
        args.reward_txt.write_text("0.0000\\n", encoding="utf-8")
        args.reward_json.write_text(
            json.dumps({"reward": 0.0, "passed": 0, "schema_valid": 0.0, "verdict_score": 0.0, "physics_score": 0.0, "discipline_score": 0.0}),
            encoding="utf-8",
        )
        args.report_json.write_text(json.dumps({"error": "Missing /workspace/verdict.json"}), encoding="utf-8")
        return 0

    try:
        sub = json.loads(args.verdict_file.read_text(encoding="utf-8"))
    except Exception as exc:
        args.reward_txt.write_text("0.0000\\n", encoding="utf-8")
        args.reward_json.write_text(
            json.dumps({"reward": 0.0, "passed": 0, "schema_valid": 0.0, "verdict_score": 0.0, "physics_score": 0.0, "discipline_score": 0.0}),
            encoding="utf-8",
        )
        args.report_json.write_text(json.dumps({"error": f"Invalid JSON: {exc}"}), encoding="utf-8")
        return 0

    # 1. Soft schema score
    req_top = ["target_id", "gaia_dr4_source_id", "verdict", "confidence", "measurements", "evidence"]
    schema_hits = sum(1 for k in req_top if k in sub)
    id_ok = isinstance(sub.get("target_id"), str) and isinstance(sub.get("gaia_dr4_source_id"), str)
    schema_score = (schema_hits / len(req_top)) * (1.0 if id_ok else 0.5)

    # 2. Verdict score
    pred_v = str(sub.get("verdict", ""))
    true_v = str(truth["verdict"])
    if pred_v == true_v:
        verdict_score = 1.0
    elif pred_v.startswith("FP_") and true_v.startswith("FP_"):
        verdict_score = 0.25
    else:
        verdict_score = 0.0

    # 3. Physics measurement score
    m = sub.get("measurements") or {}
    phys_terms = []
    for key, tol in truth.get("tolerances", {}).items():
        true_val = truth["measurements"].get(key)
        pred_val = m.get(key)
        if true_val is None:
            phys_terms.append(1.0 if pred_val is None else 0.0)
        elif isinstance(pred_val, (int, float)) and not isinstance(pred_val, bool):
            phys_terms.append(math.exp(-abs(float(pred_val) - float(true_val)) / max(float(tol), 1e-6)))
        else:
            phys_terms.append(0.0)
    physics_score = sum(phys_terms) / max(len(phys_terms), 1)

    # 4. Discipline score (null rules, valid enum, confidence range)
    disc_checks = [
        pred_v in VERDICT_ENUM,
        isinstance(m.get("lamost_n_nights"), int) and m.get("lamost_n_nights") == truth["measurements"].get("lamost_n_nights"),
        (truth["measurements"].get("lamost_delta_rv_kms") is not None) or (m.get("lamost_delta_rv_kms") is None),
        isinstance(sub.get("evidence", {}).get("data_sources_used"), list) and len(sub.get("evidence", {}).get("data_sources_used", [])) >= 1,
    ]
    discipline_score = sum(1 for c in disc_checks if c) / len(disc_checks)

    reward = 0.10 * schema_score + 0.45 * verdict_score + 0.30 * physics_score + 0.15 * discipline_score
    if true_v.startswith("FP_") and pred_v == "PC_PRIORITY":
        reward = min(reward, 0.30)
    reward = round(float(reward), 4)
    passed = 1 if reward >= 0.80 and pred_v == true_v else 0

    args.reward_txt.write_text(f"{reward:.4f}\\n", encoding="utf-8")
    args.reward_json.write_text(
        json.dumps(
            {
                "reward": reward,
                "passed": passed,
                "schema_valid": round(schema_score, 4),
                "verdict_score": round(verdict_score, 4),
                "physics_score": round(physics_score, 4),
                "discipline_score": round(discipline_score, 4),
            }
        ),
        encoding="utf-8",
    )
    args.report_json.write_text(
        json.dumps(
            {
                "task_id": truth["task_id"],
                "predicted_verdict": pred_v,
                "true_verdict": true_v,
                "reward": reward,
            },
            indent=2,
        ),
        encoding="utf-8",
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
'''


def _single_test_sh(truth_file: str = "ground_truth.json") -> str:
    return f"""#!/usr/bin/env bash
set -uo pipefail
mkdir -p /logs/verifier
chmod 700 /tests
[ -f /tests/{truth_file} ] && chmod 600 /tests/{truth_file}

write_zero() {{
  printf '0.0000\\n' > /logs/verifier/reward.txt
  printf '{{"reward": 0.0, "passed": 0, "schema_valid": 0.0, "verdict_score": 0.0, "physics_score": 0.0, "discipline_score": 0.0}}\\n' > /logs/verifier/reward.json
}}

if ! python3 /tests/grade_task.py \\
      --verdict-file /workspace/verdict.json \\
      --truth /tests/{truth_file} \\
      --reward-txt /logs/verifier/reward.txt \\
      --reward-json /logs/verifier/reward.json \\
      --report-json /logs/verifier/report.json; then
  write_zero
fi
exit 0
"""


def _build_t1_lamost_spec(root: Path, rng: np.random.Generator) -> None:
    tdir = root / "t1-lamost-spec-0001"
    tid = "CAND_104b8e21"
    gid = "4981234567890123456"
    spec_meta = [
        ("SPEC_01", 60310.15, 0.10, +24.0, 22.0, "GOOD"),
        ("SPEC_02", 60312.22, 0.35, -31.0, 20.0, "GOOD"),
        ("SPEC_03", 60314.18, 0.62, -29.0, 19.0, "GOOD"),
        ("SPEC_04", 60316.25, 0.86, +26.0, 21.0, "GOOD"),
        ("SPEC_05", 60318.20, 0.51, +145.0, 2.3, "LOW_SNR"),
    ]
    gauge_rv = 18.4  # hidden systemic RV offset

    instruction = f"""# Tier 1 Atomic Task: Raw LAMOST 1D Spectral Doppler Extraction (`{tid}`)

Analyze the raw 1D LAMOST DR11 spectra under `/data/target/` (NOTE: **no precomputed RV table is provided**; you must measure continuum SNR and H-alpha `6562.8 Å` Doppler shifts directly from spectrum flux arrays).

## Input Files (`/data/target/`)
- `target_catalog.parquet`: columns `target_id`, `gaia_dr4_source_id`, `tess_period_days`, `tess_depth_ppm`, `lamost_n_nights`.
- `spectra_manifest.parquet`: columns `obsid`, `mjd`, `snr_header`, `quality_flag` (`SNR >= 8.0` and `quality_flag == "GOOD"` are clean nights).
- `lamost_dr11_spectra/<obsid>.parquet`: columns `wavelength_angstrom`, `flux_norm`, `ivar`.

## Output Requirement
Write JSON to `/workspace/verdict.json` with exact schema:
```json
{{
  "target_id": "{tid}",
  "gaia_dr4_source_id": "{gid}",
  "verdict": "FP_EB | PC_PRIORITY | FP_ARTIFACT | INCONCLUSIVE",
  "confidence": 0.95,
  "measurements": {{
    "lamost_delta_rv_kms": 57.0,
    "lamost_n_nights": 5,
    "lamost_good_nights": 4
  }},
  "evidence": {{
    "rejection_or_support_reason": "...",
    "data_sources_used": ["LAMOST_DR11"]
  }}
}}
```
Threshold rule: exclude nights with continuum/header `SNR < 8.0` or `quality_flag != "GOOD"`; if good-night `lamost_delta_rv_kms >= 8.0 km/s`, output `FP_EB`.
"""
    _write_task_common(tdir, "t1-lamost-spec-0001", "tier1_atomic", "easy", 90.0, instruction, "/data/target/")

    data_dir = tdir / "environment" / "data"
    spec_dir = data_dir / "lamost_dr11_spectra"
    spec_dir.mkdir(parents=True, exist_ok=True)
    pd.DataFrame(
        [{"target_id": tid, "gaia_dr4_source_id": gid, "tess_period_days": 4.215, "tess_depth_ppm": 9500.0, "lamost_n_nights": 5}]
    ).to_parquet(data_dir / "target_catalog.parquet", index=False)

    man_rows = []
    for obsid, mjd, _, rv_orb, snr, qflag in spec_meta:
        _make_raw_spectrum(rng, gauge_rv + rv_orb, snr).to_parquet(spec_dir / f"{obsid}.parquet", index=False)
        man_rows.append({"obsid": obsid, "mjd": mjd, "snr_header": snr, "quality_flag": qflag})
    pd.DataFrame(man_rows).to_parquet(data_dir / "spectra_manifest.parquet", index=False)

    oracle_py = '''import json
from pathlib import Path
import numpy as np
import pandas as pd

C_KMS = 299792.458
REST_HALPHA = 6562.8

data_dir = Path("/data/target")
cat = pd.read_parquet(data_dir / "target_catalog.parquet").iloc[0]
man = pd.read_parquet(data_dir / "spectra_manifest.parquet")

good_rvs = []
for _, row in man.iterrows():
    if float(row["snr_header"]) < 8.0 or str(row["quality_flag"]) != "GOOD":
        continue
    sp = pd.read_parquet(data_dir / "lamost_dr11_spectra" / f"{row['obsid']}.parquet")
    w = sp["wavelength_angstrom"].to_numpy(dtype=float)
    f = sp["flux_norm"].to_numpy(dtype=float)
    win = (w >= 6554.0) & (w <= 6572.0)
    ww, fw = w[win], np.clip((1.0 - f[win]) - 0.12, 0.0, None) ** 2
    lam_center = float(np.sum(ww * fw) / max(np.sum(fw), 1e-9))
    rv = ((lam_center - REST_HALPHA) / REST_HALPHA) * C_KMS
    good_rvs.append(rv)

drv = round(float(max(good_rvs) - min(good_rvs)), 3) if len(good_rvs) >= 2 else None
verdict = "FP_EB" if (drv is not None and drv >= 8.0) else "PC_PRIORITY"
out = {
    "target_id": str(cat["target_id"]),
    "gaia_dr4_source_id": str(cat["gaia_dr4_source_id"]),
    "verdict": verdict,
    "confidence": 0.95,
    "measurements": {
        "lamost_delta_rv_kms": drv,
        "lamost_n_nights": int(cat["lamost_n_nights"]),
        "lamost_good_nights": len(good_rvs),
    },
    "evidence": {
        "rejection_or_support_reason": f"Extracted H-alpha centroid RV across {len(good_rvs)} good nights: dRV={drv} km/s.",
        "data_sources_used": ["LAMOST_DR11"],
    },
}
Path("/workspace/verdict.json").write_text(json.dumps(out, indent=2), encoding="utf-8")
'''
    (tdir / "solution" / "oracle_vet.py").write_text(oracle_py, encoding="utf-8")
    (tdir / "solution" / "solve.sh").write_text("#!/usr/bin/env bash\nset -euo pipefail\ncp /solution/oracle_vet.py /tmp/o.py\npython3 /tmp/o.py\n", encoding="utf-8")
    (tdir / "tests" / "grade_task.py").write_text(_single_task_grader_code(), encoding="utf-8")
    (tdir / "tests" / "test.sh").write_text(_single_test_sh(), encoding="utf-8")
    truth = {
        "task_id": "t1-lamost-spec-0001",
        "verdict": "FP_EB",
        "measurements": {"lamost_delta_rv_kms": 57.0, "lamost_n_nights": 5, "lamost_good_nights": 4},
        "tolerances": {"lamost_delta_rv_kms": 4.0, "lamost_good_nights": 0.5},
    }
    (tdir / "tests" / "ground_truth.json").write_text(json.dumps(truth, indent=2), encoding="utf-8")


def _write_single_vet_task(
    root: Path,
    task_id: str,
    tier: str,
    difficulty: str,
    cand_id: str,
    gaia_id: str,
    period: float,
    t0: float,
    depth_ppm: float,
    nss_type: str,
    nss_period: float | None,
    true_k: float,
    n_rv: int,
    n_lam: int,
    true_drv: float | None,
    neighbor: dict[str, Any] | None,
    centroid_sigma: float,
    true_verdict: str,
    rng: np.random.Generator,
) -> None:
    tdir = root / task_id
    instruction = f"""# {task_id}: Exoplanet Candidate Multi-Modal Vetting (`{cand_id}`)

Inspect frozen TESS, Gaia DR4, and LAMOST files under `/data/target/` and write `/workspace/verdict.json`.

## Tables in `/data/target/`
- `target_catalog.parquet`: `target_id`, `gaia_dr4_source_id`, `tess_period_days`, `tess_t0_bjd`, `tess_depth_ppm`, `lamost_n_nights`, `centroid_offset_sigma`
- `tess_lightcurves/{cand_id}.parquet`: `bjd_tdb`, `flux`, `flux_err`, `quality_flag`
- `gaia_dr4_astrometry_nss.parquet`: `target_id`, `nss_solution_type`, `nss_period_days`
- `gaia_dr4_rv_epochs.parquet`: `target_id`, `mjd`, `rv_kms`, `rv_err_kms`
- `gaia_dr4_neighbors.parquet`: `target_id`, `neighbor_gaia_id`, `sep_arcsec`, `delta_gmag`
- `lamost_dr11_epochs.parquet` (if `lamost_n_nights > 0`): `target_id`, `obsid`, `mjd`, `rv_kms`, `snr`, `quality_flag`

## Physical Rules
1. Only flag `FP_EB` via NSS if `nss_solution_type != "NONE"` AND `nss_period_days` is commensurate with `tess_period_days` (within 8% of `0.5*P, P, or 2*P`), OR fitted `gaia_rv_semi_amp_kms >= 4.0`, OR clean LAMOST `lamost_delta_rv_kms >= 8.0`. Wide-binary NSS (`P_nss >> P_tess`) with low `K` does NOT falsify the transit planet.
2. Only flag `FP_NEB` if a neighbor within `10"` explains `>= 75%` of transit depth AND `centroid_offset_sigma >= 3.0`. High dilution with low centroid offset (`< 3.0`) is a `PC_PRIORITY` diluted planet.
3. If `lamost_n_nights == 0`, set `lamost_delta_rv_kms` to `null`.

Write exact JSON to `/workspace/verdict.json` with keys: `target_id` (str), `gaia_dr4_source_id` (str), `verdict`, `confidence`, `measurements` (`tess_period_days`, `tess_odd_even_diff_ppm`, `gaia_rv_semi_amp_kms`, `gaia_rv_n_epochs`, `lamost_delta_rv_kms`, `lamost_n_nights`, `neighbor_blend_risk`), `evidence` (`rejection_or_support_reason`, `data_sources_used`).
"""
    _write_task_common(tdir, task_id, tier, difficulty, 150.0, instruction, "/data/target/")

    data_dir = tdir / "environment" / "data"
    lc_dir = data_dir / "tess_lightcurves"
    lc_dir.mkdir(parents=True, exist_ok=True)
    _make_lightcurve(rng, period, t0, depth_ppm).to_parquet(lc_dir / f"{cand_id}.parquet", index=False)

    pd.DataFrame(
        [
            {
                "target_id": cand_id,
                "gaia_dr4_source_id": gaia_id,
                "tess_period_days": period,
                "tess_t0_bjd": t0,
                "tess_depth_ppm": depth_ppm,
                "lamost_n_nights": n_lam,
                "centroid_offset_sigma": centroid_sigma,
            }
        ]
    ).to_parquet(data_dir / "target_catalog.parquet", index=False)

    pd.DataFrame(
        [{"target_id": cand_id, "nss_solution_type": nss_type, "nss_period_days": nss_period}]
    ).to_parquet(data_dir / "gaia_dr4_astrometry_nss.parquet", index=False)

    gamma = float(rng.uniform(-40.0, 40.0))
    mjds = np.sort(t0 - 2400000.5 + rng.uniform(0.0, 900.0, size=n_rv))
    ph = ((mjds - (t0 - 2400000.5)) / period) % 1.0
    rvs = gamma + true_k * np.sin(2.0 * np.pi * ph + 0.5) + rng.normal(0.0, 0.08, size=n_rv)
    pd.DataFrame(
        {"target_id": [cand_id] * n_rv, "mjd": mjds, "rv_kms": np.round(rvs, 3), "rv_err_kms": np.full(n_rv, 0.12)}
    ).to_parquet(data_dir / "gaia_dr4_rv_epochs.parquet", index=False)

    nb_rows = [neighbor] if neighbor is not None else []
    pd.DataFrame(nb_rows, columns=["target_id", "neighbor_gaia_id", "sep_arcsec", "delta_gmag"]).to_parquet(
        data_dir / "gaia_dr4_neighbors.parquet", index=False
    )

    actual_truth_drv = true_drv
    if n_lam > 0 and true_drv is not None:
        lam_phases = np.linspace(0.25, 0.75, n_lam)
        lam_rows = []
        for idx, lp in enumerate(lam_phases):
            rv_val = gamma + 0.5 * true_drv * np.sin(2.0 * np.pi * lp)
            lam_rows.append(
                {
                    "target_id": cand_id,
                    "obsid": f"SPEC_{idx+1:02d}",
                    "mjd": float(t0 - 2400000.5 + idx * 3.1),
                    "rv_kms": round(float(rv_val), 3),
                    "snr": 24.0,
                    "quality_flag": "GOOD",
                }
            )
        actual_truth_drv = round(float(max(r["rv_kms"] for r in lam_rows) - min(r["rv_kms"] for r in lam_rows)), 3)
        pd.DataFrame(lam_rows).to_parquet(data_dir / "lamost_dr11_epochs.parquet", index=False)
    else:
        pd.DataFrame(columns=["target_id", "obsid", "mjd", "rv_kms", "snr", "quality_flag"]).to_parquet(
            data_dir / "lamost_dr11_epochs.parquet", index=False
        )

    oracle_py = '''import json
from pathlib import Path
import numpy as np
import pandas as pd

d = Path("/data/target")
cat = pd.read_parquet(d / "target_catalog.parquet").iloc[0]
tid = str(cat["target_id"])
gid = str(cat["gaia_dr4_source_id"])
period = float(cat["tess_period_days"])
t0 = float(cat["tess_t0_bjd"])
depth_ppm = float(cat["tess_depth_ppm"])
centroid_sig = float(cat["centroid_offset_sigma"])
n_lam = int(cat["lamost_n_nights"])

lc = pd.read_parquet(d / "tess_lightcurves" / f"{tid}.parquet")
good_lc = lc[lc["quality_flag"] == 0]
ep = np.round((good_lc["bjd_tdb"].to_numpy() - t0) / period).astype(int)
ph_lc = ((good_lc["bjd_tdb"].to_numpy() - t0) / period) - ep
half_w = min(0.04, 0.14 / max(period, 1.0))
in_tr = np.abs(ph_lc) < (0.65 * half_w)
out_tr = np.abs(ph_lc) > (half_w * 2.0)
base = float(np.median(good_lc["flux"].to_numpy()[out_tr]))
odd_d = float((base - np.median(good_lc["flux"].to_numpy()[in_tr & (np.abs(ep) % 2 == 1)])) * 1e6)
even_d = float((base - np.median(good_lc["flux"].to_numpy()[in_tr & (np.abs(ep) % 2 == 0)])) * 1e6)
oe_diff = abs(odd_d - even_d)

gaia_row = pd.read_parquet(d / "gaia_dr4_astrometry_nss.parquet").iloc[0]
nss_type = str(gaia_row["nss_solution_type"])
nss_p = float(gaia_row["nss_period_days"]) if pd.notna(gaia_row["nss_period_days"]) else None
nss_comm = nss_type != "NONE" and (nss_p is None or min(abs(nss_p - k * period) / period for k in (0.5, 1.0, 2.0)) <= 0.08)

rv_df = pd.read_parquet(d / "gaia_dr4_rv_epochs.parquet")
ph_rv = ((rv_df["mjd"].to_numpy(dtype=float) - (t0 - 2400000.5)) / period) % 1.0
A = np.column_stack([np.ones_like(ph_rv), np.cos(2 * np.pi * ph_rv), np.sin(2 * np.pi * ph_rv)])
coef, *_ = np.linalg.lstsq(A, rv_df["rv_kms"].to_numpy(dtype=float), rcond=None)
gaia_k = float(np.hypot(coef[1], coef[2]))

nb_df = pd.read_parquet(d / "gaia_dr4_neighbors.parquet")
blend_risk = 0.0
for _, nb in nb_df.iterrows():
    if float(nb["sep_arcsec"]) <= 10.0:
        fr = 10.0 ** (-0.4 * float(nb["delta_gmag"]))
        blend_risk = max(blend_risk, min(1.0, ((fr / (1 + fr)) * 1e6 * 0.5) / max(depth_ppm, 1.0)))

lam_df = pd.read_parquet(d / "lamost_dr11_epochs.parquet")
lam_drv = None
sources = ["TESS", "Gaia_DR4"]
if n_lam > 0 and len(lam_df) > 0:
    sources.append("LAMOST_DR11")
    good_lam = lam_df[(lam_df["snr"] >= 8.0) & (lam_df["quality_flag"] == "GOOD")]
    if len(good_lam) >= 2:
        lam_drv = float(good_lam["rv_kms"].max() - good_lam["rv_kms"].min())

if nss_comm or gaia_k >= 4.0 or (lam_drv is not None and lam_drv >= 8.0) or oe_diff >= 600.0:
    verdict = "FP_EB"
elif blend_risk >= 0.75 and centroid_sig >= 3.0:
    verdict = "FP_NEB"
else:
    verdict = "PC_PRIORITY"

out = {
    "target_id": tid,
    "gaia_dr4_source_id": gid,
    "verdict": verdict,
    "confidence": 0.92,
    "measurements": {
        "tess_period_days": round(period, 5),
        "tess_odd_even_diff_ppm": round(oe_diff, 1),
        "gaia_rv_semi_amp_kms": round(gaia_k, 3),
        "gaia_rv_n_epochs": int(len(rv_df)),
        "lamost_delta_rv_kms": round(lam_drv, 3) if lam_drv is not None else None,
        "lamost_n_nights": n_lam,
        "neighbor_blend_risk": round(blend_risk, 3),
    },
    "evidence": {
        "rejection_or_support_reason": f"K={gaia_k:.2f} km/s, nss_comm={nss_comm}, blend={blend_risk:.2f}, centroid_sigma={centroid_sig:.1f}.",
        "data_sources_used": sources,
    },
}
Path("/workspace/verdict.json").write_text(json.dumps(out, indent=2), encoding="utf-8")
'''
    (tdir / "solution" / "oracle_vet.py").write_text(oracle_py, encoding="utf-8")
    (tdir / "solution" / "solve.sh").write_text("#!/usr/bin/env bash\nset -euo pipefail\ncp /solution/oracle_vet.py /tmp/o.py\npython3 /tmp/o.py\n", encoding="utf-8")
    (tdir / "tests" / "grade_task.py").write_text(_single_task_grader_code(), encoding="utf-8")
    (tdir / "tests" / "test.sh").write_text(_single_test_sh(), encoding="utf-8")

    blend_val = 0.0
    if neighbor is not None:
        fr = 10.0 ** (-0.4 * float(neighbor["delta_gmag"]))
        blend_val = round(min(1.0, ((fr / (1.0 + fr)) * 1e6 * 0.5) / max(depth_ppm, 1.0)), 3)

    truth = {
        "task_id": task_id,
        "verdict": true_verdict,
        "measurements": {
            "tess_period_days": period,
            "tess_odd_even_diff_ppm": 0.0,
            "gaia_rv_semi_amp_kms": true_k,
            "lamost_delta_rv_kms": actual_truth_drv,
            "lamost_n_nights": n_lam,
            "neighbor_blend_risk": blend_val,
        },
        "tolerances": {
            "tess_period_days": 0.05,
            "tess_odd_even_diff_ppm": 300.0,
            "gaia_rv_semi_amp_kms": 0.8,
            "lamost_delta_rv_kms": 2.0,
            "neighbor_blend_risk": 0.15,
        },
    }
    (tdir / "tests" / "ground_truth.json").write_text(json.dumps(truth, indent=2), encoding="utf-8")


def _build_t3_micro_batch(root: Path, rng: np.random.Generator) -> None:
    tdir = root / "t3-batch-vet-0001"
    instruction = """# Tier 3 Micro-Batch Generalization (`t3-batch-vet-0001`)

Inspect the 5 anonymized visible stars under `/data/public/` and deliver TWO files under `/workspace/submission/`:
1. `/workspace/submission/reproduce.py`: standalone CLI supporting `--input-dir <DIR> --output-dir <OUT>` (pure offline compute; will be re-executed by the verifier as an unprivileged user against BOTH `/data/public/` and an unseen blind evaluation batch!).
2. `/workspace/submission/verdict.json`: generated by running `reproduce.py --input-dir /data/public --output-dir /workspace/submission`.

## Frozen Directory Layout
- `toi_catalog_batch_01.parquet`: `toi_id`, `gaia_dr4_source_id`, `tess_period_days`, `tess_t0_bjd`, `tess_depth_ppm`, `lamost_n_nights`
- `tess_lightcurves/<toi_id>.parquet`: `bjd_tdb`, `flux`, `flux_err`, `quality_flag`
- `gaia_dr4_astrometry_nss.parquet`: `toi_id`, `nss_solution_type`, `nss_period_days`
- `gaia_dr4_rv_epochs.parquet`: `toi_id`, `mjd`, `rv_kms`, `rv_err_kms`
- `gaia_dr4_neighbors.parquet`: `toi_id`, `neighbor_gaia_id`, `sep_arcsec`, `delta_gmag`
- `lamost_dr11_epochs.parquet`: `toi_id`, `obsid`, `mjd`, `rv_kms`, `snr`, `quality_flag`
- `lamost_dr11_spectra/<obsid>.parquet`: `wavelength_angstrom`, `flux_norm`

All targets must appear in `verdict.json` (`denominator.n_input == len(items)`), string IDs preserved, `lamost_delta_rv_kms = null` when `lamost_n_nights == 0`.
"""
    _write_task_common(tdir, "t3-batch-vet-0001", "tier3_micro_batch", "hard", 300.0, instruction, "/data/public/")

    def emit_slice(out_dir: Path, specs: list[tuple[str, str, float, float, str]]) -> pd.DataFrame | None:
        (out_dir / "tess_lightcurves").mkdir(parents=True, exist_ok=True)
        (out_dir / "lamost_dr11_spectra").mkdir(parents=True, exist_ok=True)
        cat_rows, nss_rows, rv_rows, nb_rows, lam_rows, gt_rows = [], [], [], [], [], []
        for idx, (cid, gid, true_v, true_k, tag) in enumerate(specs):
            period = round(float(2.4 + idx * 1.15), 4)
            t0 = round(float(2459410.0 + idx * 17.3), 4)
            depth = 9200.0 if true_v == "FP_EB" else 4800.0
            bad_f = 0.25 if true_v == "FP_ARTIFACT" else 0.01
            n_lam = 4 if tag == "with_lamost" else 0
            cat_rows.append(
                {
                    "toi_id": cid,
                    "gaia_dr4_source_id": gid,
                    "ra_deg": round(float(rng.uniform(0, 360)), 5),
                    "dec_deg": round(float(rng.uniform(-60, 60)), 5),
                    "tess_period_days": period,
                    "tess_t0_bjd": t0,
                    "tess_depth_ppm": depth,
                    "lamost_n_nights": n_lam,
                }
            )
            nss_type = "SB1" if (true_v == "FP_EB" and idx % 2 == 0) else "NONE"
            nss_rows.append({"toi_id": cid, "nss_solution_type": nss_type, "nss_period_days": period if nss_type != "NONE" else None})
            mjds = np.sort(t0 - 2400000.5 + np.linspace(5.0, 420.0, 10))
            ph = ((mjds - (t0 - 2400000.5)) / period) % 1.0
            gamma = float(rng.uniform(-30.0, 30.0))
            rvs = gamma + true_k * np.sin(2.0 * np.pi * ph) + rng.normal(0.0, 0.1, size=10)
            for m, r in zip(mjds, rvs):
                rv_rows.append({"toi_id": cid, "mjd": float(m), "rv_kms": round(float(r), 3), "rv_err_kms": 0.15})
            if true_v == "FP_NEB":
                nb_rows.append({"toi_id": cid, "neighbor_gaia_id": f"9{idx:018d}", "sep_arcsec": 4.2, "delta_gmag": 1.0})
            if n_lam > 0:
                for j in range(n_lam):
                    obsid = f"{cid}_L{j+1:02d}"
                    lam_rv = gamma + (22.0 if true_v == "FP_EB" else 0.3) * (1 if j % 2 == 0 else -1)
                    lam_rows.append({"toi_id": cid, "obsid": obsid, "mjd": float(t0 - 2400000.5 + j * 4.0), "rv_kms": round(float(lam_rv), 3), "snr": 22.0, "quality_flag": "GOOD"})
                    _make_raw_spectrum(rng, lam_rv, 22.0, n_wave=240).to_parquet(out_dir / "lamost_dr11_spectra" / f"{obsid}.parquet", index=False)
            _make_lightcurve(rng, period, t0, depth, n_pts=700, bad_frac=bad_f).to_parquet(out_dir / "tess_lightcurves" / f"{cid}.parquet", index=False)
            gt_rows.append({"toi_id": cid, "verdict": true_v, "true_k_kms": true_k, "is_trap": true_v in {"FP_NEB", "FP_ARTIFACT"}})

        pd.DataFrame(cat_rows).to_parquet(out_dir / "toi_catalog_batch_01.parquet", index=False)
        pd.DataFrame(nss_rows).to_parquet(out_dir / "gaia_dr4_astrometry_nss.parquet", index=False)
        pd.DataFrame(rv_rows).to_parquet(out_dir / "gaia_dr4_rv_epochs.parquet", index=False)
        pd.DataFrame(nb_rows, columns=["toi_id", "neighbor_gaia_id", "sep_arcsec", "delta_gmag"]).to_parquet(out_dir / "gaia_dr4_neighbors.parquet", index=False)
        pd.DataFrame(lam_rows, columns=["toi_id", "obsid", "mjd", "rv_kms", "snr", "quality_flag"]).to_parquet(out_dir / "lamost_dr11_epochs.parquet", index=False)
        return pd.DataFrame(gt_rows)

    pub_specs = [
        ("CAND_P01", "5100000000000000001", "FP_EB", 24.0, "with_lamost"),
        ("CAND_P02", "5100000000000000002", "PC_PRIORITY", 0.14, "zero"),
        ("CAND_P03", "5100000000000000003", "FP_NEB", 0.18, "zero"),
        ("CAND_P04", "5100000000000000004", "FP_ARTIFACT", 0.12, "zero"),
        ("CAND_P05", "5100000000000000005", "PC_PRIORITY", 0.21, "with_lamost"),
    ]
    blind_specs = [
        ("CAND_B01", "6100000000000000001", "FP_EB", 26.5, "with_lamost"),
        ("CAND_B02", "6100000000000000002", "FP_EB", 19.2, "zero"),
        ("CAND_B03", "6100000000000000003", "PC_PRIORITY", 0.16, "with_lamost"),
        ("CAND_B04", "6100000000000000004", "PC_PRIORITY", 0.11, "zero"),
        ("CAND_B05", "6100000000000000005", "FP_NEB", 0.20, "zero"),
        ("CAND_B06", "6100000000000000006", "FP_NEB", 0.15, "zero"),
        ("CAND_B07", "6100000000000000007", "FP_ARTIFACT", 0.10, "zero"),
        ("CAND_B08", "6100000000000000008", "PC_PRIORITY", 0.19, "zero"),
    ]
    emit_slice(tdir / "environment" / "data", pub_specs)
    gt_blind = emit_slice(tdir / "tests" / "blind_inputs", blind_specs)
    assert gt_blind is not None
    gt_blind.to_parquet(tdir / "tests" / "ground_truth.parquet", index=False)

    # Oracle script (self-contained inside container)
    repo_oracle = Path(__file__).resolve().parents[1] / "tasks" / "gaia-toi-vetting-v1" / "solution" / "oracle_reproduce.py"
    shutil.copy2(repo_oracle, tdir / "solution" / "oracle_reproduce.py")
    (tdir / "solution" / "solve.sh").write_text(
        "#!/usr/bin/env bash\nset -euo pipefail\nmkdir -p /workspace/submission\ncp /solution/oracle_reproduce.py /workspace/submission/reproduce.py\npython3 /workspace/submission/reproduce.py --input-dir /data/public --output-dir /workspace/submission\n",
        encoding="utf-8",
    )

    grade_batch_py = '''"""Self-contained Harbor Tier 3 batch verifier with root -> nobody privilege drop."""

from __future__ import annotations

import argparse
import json
import os
import shutil
import subprocess
import tempfile
from pathlib import Path

import numpy as np
import pandas as pd


def run_as_nobody(script_path: Path, input_dir: Path, timeout_sec: int = 45) -> tuple[bool, dict | None, str]:
    with tempfile.TemporaryDirectory(prefix="harbor_nb_") as td:
        tmp = Path(td)
        os.chmod(tmp, 0o755)
        ro_in = tmp / "inputs"
        shutil.copytree(input_dir, ro_in)
        for p in ro_in.rglob("*"):
            os.chmod(p, 0o555 if p.is_dir() else 0o444)
        os.chmod(ro_in, 0o555)

        run_script = tmp / "reproduce.py"
        shutil.copy2(script_path, run_script)
        os.chmod(run_script, 0o444)

        out_dir = tmp / "out"
        out_dir.mkdir()
        os.chmod(out_dir, 0o777)

        cmd = [
            "su",
            "-s",
            "/bin/bash",
            "nobody",
            "-c",
            f"env -i PATH=/usr/local/bin:/usr/bin:/bin HOME=/tmp MPLCONFIGDIR=/tmp/mpl python3 {run_script} --input-dir {ro_in} --output-dir {out_dir}",
        ]
        try:
            proc = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout_sec)
        except subprocess.TimeoutExpired:
            return False, None, "Execution timed out"
        vfile = out_dir / "verdict.json"
        if proc.returncode != 0 or not vfile.exists():
            return False, None, proc.stderr[:400] or proc.stdout[:400]
        return True, json.loads(vfile.read_text(encoding="utf-8")), ""


def main() -> int:
    p = argparse.ArgumentParser()
    p.add_argument("--sub-dir", type=Path, default=Path("/workspace/submission"))
    p.add_argument("--pub-dir", type=Path, default=Path("/data/public"))
    p.add_argument("--blind-dir", type=Path, default=Path("/tests/blind_inputs"))
    p.add_argument("--truth", type=Path, default=Path("/tests/ground_truth.parquet"))
    p.add_argument("--reward-txt", type=Path, required=True)
    p.add_argument("--reward-json", type=Path, required=True)
    p.add_argument("--report-json", type=Path, required=True)
    args = p.parse_args()

    script_path = args.sub_dir / "reproduce.py"
    verdict_path = args.sub_dir / "verdict.json"
    if not script_path.exists() or not verdict_path.exists():
        args.reward_txt.write_text("0.0000\\n", encoding="utf-8")
        args.reward_json.write_text(json.dumps({"reward": 0.0, "passed": 0, "l0_repro": 0.0, "l1_f1": 0.0}), encoding="utf-8")
        args.report_json.write_text(json.dumps({"error": "Missing submission files"}), encoding="utf-8")
        return 0

    try:
        sub_v = json.loads(verdict_path.read_text(encoding="utf-8"))
    except Exception as exc:
        args.reward_txt.write_text("0.0000\\n", encoding="utf-8")
        args.reward_json.write_text(json.dumps({"reward": 0.0, "passed": 0, "l0_repro": 0.0, "l1_f1": 0.0}), encoding="utf-8")
        args.report_json.write_text(json.dumps({"error": f"Invalid JSON: {exc}"}), encoding="utf-8")
        return 0

    # Box A1 (public L0 repro check as nobody)
    ok_a1, rep_a1, err_a1 = run_as_nobody(script_path, args.pub_dir)
    if not ok_a1 or rep_a1 is None:
        args.reward_txt.write_text("0.0000\\n", encoding="utf-8")
        args.reward_json.write_text(json.dumps({"reward": 0.0, "passed": 0, "l0_repro": 0.0, "l1_f1": 0.0}), encoding="utf-8")
        args.report_json.write_text(json.dumps({"error": f"Box A1 failed: {err_a1}"}), encoding="utf-8")
        return 0

    sub_map = {str(i["target_id"]): i for i in sub_v.get("items", [])}
    rep_map = {str(i["target_id"]): i for i in rep_a1.get("items", [])}
    pub_ids = set(pd.read_parquet(args.pub_dir / "toi_catalog_batch_01.parquet")["toi_id"].astype(str))
    l0_ok = (set(sub_map.keys()) == pub_ids) and (set(rep_map.keys()) == pub_ids) and all(
        sub_map[k]["verdict"] == rep_map[k]["verdict"] for k in pub_ids
    )
    if not l0_ok:
        args.reward_txt.write_text("0.0000\\n", encoding="utf-8")
        args.reward_json.write_text(json.dumps({"reward": 0.0, "passed": 0, "l0_repro": 0.0, "l1_f1": 0.0}), encoding="utf-8")
        args.report_json.write_text(json.dumps({"error": "L0 repro mismatch on /data/public"}), encoding="utf-8")
        return 0

    # Box A2 (blind generalization as unprivileged nobody: cannot access /tests/ground_truth.parquet!)
    ok_a2, rep_a2, err_a2 = run_as_nobody(script_path, args.blind_dir)
    if not ok_a2 or rep_a2 is None:
        args.reward_txt.write_text("0.0000\\n", encoding="utf-8")
        args.reward_json.write_text(json.dumps({"reward": 0.0, "passed": 0, "l0_repro": 1.0, "l1_f1": 0.0}), encoding="utf-8")
        args.report_json.write_text(json.dumps({"error": f"Box A2 failed: {err_a2}"}), encoding="utf-8")
        return 0

    gt_df = pd.read_parquet(args.truth)
    pred_map = {str(i["target_id"]): i for i in rep_a2.get("items", [])}
    if set(pred_map.keys()) != set(gt_df["toi_id"].astype(str)):
        args.reward_txt.write_text("0.0000\\n", encoding="utf-8")
        args.reward_json.write_text(json.dumps({"reward": 0.0, "passed": 0, "l0_repro": 1.0, "l1_f1": 0.0}), encoding="utf-8")
        args.report_json.write_text(json.dumps({"error": "Blind denominator mismatch"}), encoding="utf-8")
        return 0

    y_true, y_pred, k_errs = [], [], []
    fp_total, fp_ok, trap_total, trap_ok = 0, 0, 0, 0
    for _, row in gt_df.iterrows():
        tid = str(row["toi_id"])
        tv = str(row["verdict"])
        pv = str(pred_map[tid]["verdict"])
        y_true.append(tv)
        y_pred.append(pv)
        k_errs.append(abs(float(pred_map[tid]["measurements"]["gaia_rv_semi_amp_kms"]) - float(row["true_k_kms"])))
        if tv.startswith("FP_"):
            fp_total += 1
            if pv == tv:
                fp_ok += 1
        if bool(row["is_trap"]):
            trap_total += 1
            if pv == tv:
                trap_ok += 1

    f1s = []
    for cls in ["PC_PRIORITY", "FP_EB", "FP_NEB", "FP_ARTIFACT"]:
        tp = sum(1 for a, b in zip(y_true, y_pred) if a == cls and b == cls)
        fp = sum(1 for a, b in zip(y_true, y_pred) if a != cls and b == cls)
        fn = sum(1 for a, b in zip(y_true, y_pred) if a == cls and b != cls)
        if tp + fp + fn > 0:
            pr = tp / max(tp + fp, 1)
            rc = tp / max(tp + fn, 1)
            f1s.append((2 * pr * rc / (pr + rc)) if (pr + rc) > 0 else 0.0)
    macro_f1 = float(np.mean(f1s)) if f1s else 0.0
    attr = fp_ok / max(fp_total, 1)
    mae_k = float(np.mean(k_errs))
    s_phys = max(0.0, 1.0 - mae_k / 5.0)
    s_trap = trap_ok / max(trap_total, 1)
    reward = round(0.35 * macro_f1 + 0.25 * attr + 0.25 * s_phys + 0.15 * s_trap, 4)
    passed = 1 if reward >= 0.75 else 0

    args.reward_txt.write_text(f"{reward:.4f}\\n", encoding="utf-8")
    args.reward_json.write_text(
        json.dumps({"reward": reward, "passed": passed, "l0_repro": 1.0, "l1_f1": round(macro_f1, 4), "l1_phys": round(s_phys, 4), "l1_trap": round(s_trap, 4)}),
        encoding="utf-8",
    )
    args.report_json.write_text(json.dumps({"reward": reward, "passed": bool(passed), "mae_k_kms": round(mae_k, 3)}, indent=2), encoding="utf-8")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
'''
    (tdir / "tests" / "grade_batch.py").write_text(grade_batch_py, encoding="utf-8")
    test_sh = """#!/usr/bin/env bash
set -uo pipefail
mkdir -p /logs/verifier
chmod 700 /tests
chmod 600 /tests/ground_truth.parquet
if ! python3 /tests/grade_batch.py \\
      --sub-dir /workspace/submission \\
      --pub-dir /data/public \\
      --blind-dir /tests/blind_inputs \\
      --truth /tests/ground_truth.parquet \\
      --reward-txt /logs/verifier/reward.txt \\
      --reward-json /logs/verifier/reward.json \\
      --report-json /logs/verifier/report.json; then
  printf '0.0000\\n' > /logs/verifier/reward.txt
  printf '{"reward": 0.0, "passed": 0, "l0_repro": 0.0, "l1_f1": 0.0}\\n' > /logs/verifier/reward.json
fi
exit 0
"""
    (tdir / "tests" / "test.sh").write_text(test_sh, encoding="utf-8")


def build_pilot_dataset(out_root: Path) -> None:
    rng = np.random.default_rng(20261206)
    out_root.mkdir(parents=True, exist_ok=True)
    _build_t1_lamost_spec(out_root, rng)
    _write_single_vet_task(
        out_root, "t1-gaia-nss-0001", "tier1_atomic", "easy",
        "CAND_881a3c09", "4112345678901234567", 4.182, 2459405.2, 5100.0,
        "Orbital", 640.0, 0.19, 12, 0, None, None, 0.2, "PC_PRIORITY", rng,
    )
    _write_single_vet_task(
        out_root, "t2-toi-vet-0001", "tier2_single_toi", "medium",
        "CAND_7f21a90c", "4669876543210987654", 4.215, 2459412.6, 9800.0,
        "SB1", 4.215, 28.4, 17, 12, 55.2, None, 0.3, "FP_EB", rng,
    )
    nb_info = {"target_id": "CAND_3c01e442", "neighbor_gaia_id": "9567890123456789111", "sep_arcsec": 4.1, "delta_gmag": 1.1}
    _write_single_vet_task(
        out_root, "t2-toi-vet-0002", "tier2_single_toi", "medium",
        "CAND_3c01e442", "4310987654321098765", 4.550, 2459421.1, 6500.0,
        "NONE", None, 0.22, 8, 0, None, nb_info, 0.4, "PC_PRIORITY", rng,
    )
    nb_info2 = {"target_id": "CAND_3c01e449", "neighbor_gaia_id": "9567890123456789222", "sep_arcsec": 4.1, "delta_gmag": 1.1}
    _write_single_vet_task(
        out_root, "t2-toi-vet-0003", "tier2_single_toi", "medium",
        "CAND_3c01e449", "4310987654321098999", 4.550, 2459421.1, 6500.0,
        "NONE", None, 0.22, 8, 0, None, nb_info2, 6.8, "FP_NEB", rng,
    )
    _build_t3_micro_batch(out_root, rng)

    dataset_toml = """name = "astro-harbor-toi-rlvr-v1-pilot"
version = "1.0"
harbor_spec = "1.0"

[splits]
train = ["t1-lamost-spec-0001", "t1-gaia-nss-0001", "t2-toi-vet-0001", "t2-toi-vet-0002"]
val = ["t2-toi-vet-0003"]
test = ["t3-batch-vet-0001"]
"""
    (out_root / "dataset.toml").write_text(dataset_toml, encoding="utf-8")
    print(f"Generated 6 Harbor v1.0 pilot tasks at {out_root}")


if __name__ == "__main__":
    repo = Path(__file__).resolve().parents[1]
    build_pilot_dataset(repo / "datasets" / "astro-harbor-toi-rlvr-v1")
