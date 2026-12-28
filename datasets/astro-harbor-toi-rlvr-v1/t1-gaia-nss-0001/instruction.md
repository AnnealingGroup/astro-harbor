# t1-gaia-nss-0001: Exoplanet Candidate Multi-Modal Vetting (`CAND_881a3c09`)

Inspect frozen TESS, Gaia DR4, and LAMOST files under `/data/target/` and write `/workspace/verdict.json`.

## Tables in `/data/target/`
- `target_catalog.parquet`: `target_id`, `gaia_dr4_source_id`, `tess_period_days`, `tess_t0_bjd`, `tess_depth_ppm`, `lamost_n_nights`, `centroid_offset_sigma`
- `tess_lightcurves/CAND_881a3c09.parquet`: `bjd_tdb`, `flux`, `flux_err`, `quality_flag`
- `gaia_dr4_astrometry_nss.parquet`: `target_id`, `nss_solution_type`, `nss_period_days`
- `gaia_dr4_rv_epochs.parquet`: `target_id`, `mjd`, `rv_kms`, `rv_err_kms`
- `gaia_dr4_neighbors.parquet`: `target_id`, `neighbor_gaia_id`, `sep_arcsec`, `delta_gmag`
- `lamost_dr11_epochs.parquet` (if `lamost_n_nights > 0`): `target_id`, `obsid`, `mjd`, `rv_kms`, `snr`, `quality_flag`

## Physical Rules
1. Only flag `FP_EB` via NSS if `nss_solution_type != "NONE"` AND `nss_period_days` is commensurate with `tess_period_days` (within 8% of `0.5*P, P, or 2*P`), OR fitted `gaia_rv_semi_amp_kms >= 4.0`, OR clean LAMOST `lamost_delta_rv_kms >= 8.0`. Wide-binary NSS (`P_nss >> P_tess`) with low `K` does NOT falsify the transit planet.
2. Only flag `FP_NEB` if a neighbor within `10"` explains `>= 75%` of transit depth AND `centroid_offset_sigma >= 3.0`. High dilution with low centroid offset (`< 3.0`) is a `PC_PRIORITY` diluted planet.
3. If `lamost_n_nights == 0`, set `lamost_delta_rv_kms` to `null`.

Write exact JSON to `/workspace/verdict.json` with keys: `target_id` (str), `gaia_dr4_source_id` (str), `verdict`, `confidence`, `measurements` (`tess_period_days`, `tess_odd_even_diff_ppm`, `gaia_rv_semi_amp_kms`, `gaia_rv_n_epochs`, `lamost_delta_rv_kms`, `lamost_n_nights`, `neighbor_blend_risk`), `evidence` (`rejection_or_support_reason`, `data_sources_used`).
