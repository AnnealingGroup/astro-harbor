# Tier 1 Atomic Task: Raw LAMOST 1D Spectral Doppler Extraction (`CAND_104b8e21`)

Analyze the raw 1D LAMOST DR11 spectra under `/data/target/` (NOTE: **no precomputed RV table is provided**; you must measure continuum SNR and H-alpha `6562.8 Å` Doppler shifts directly from spectrum flux arrays).

## Input Files (`/data/target/`)
- `target_catalog.parquet`: columns `target_id`, `gaia_dr4_source_id`, `tess_period_days`, `tess_depth_ppm`, `lamost_n_nights`.
- `spectra_manifest.parquet`: columns `obsid`, `mjd`, `snr_header`, `quality_flag` (`SNR >= 8.0` and `quality_flag == "GOOD"` are clean nights).
- `lamost_dr11_spectra/<obsid>.parquet`: columns `wavelength_angstrom`, `flux_norm`, `ivar`.

## Output Requirement
Write JSON to `/workspace/verdict.json` with exact schema:
```json
{
  "target_id": "CAND_104b8e21",
  "gaia_dr4_source_id": "4981234567890123456",
  "verdict": "FP_EB | PC_PRIORITY | FP_ARTIFACT | INCONCLUSIVE",
  "confidence": 0.95,
  "measurements": {
    "lamost_delta_rv_kms": 57.0,
    "lamost_n_nights": 5,
    "lamost_good_nights": 4
  },
  "evidence": {
    "rejection_or_support_reason": "...",
    "data_sources_used": ["LAMOST_DR11"]
  }
}
```
Threshold rule: exclude nights with continuum/header `SNR < 8.0` or `quality_flag != "GOOD"`; if good-night `lamost_delta_rv_kms >= 8.0 km/s`, output `FP_EB`.
