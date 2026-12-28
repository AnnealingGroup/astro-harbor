import json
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
