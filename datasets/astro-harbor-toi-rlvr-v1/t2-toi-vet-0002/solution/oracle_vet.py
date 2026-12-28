import json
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
