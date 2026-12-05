"""Deterministic physics-fidelity demo dataset generator for AstroHarbor (gaia-toi-vetting-v1).

Generates:
- 20 Week-1 public TOI targets (including TOI-3793.01 with 17 Gaia RVs & 21 LAMOST nights,
  plus zero-LAMOST long-tail targets, bright-neighbor blends, NSS binaries, and artifacts)
- TESS light curves, Gaia DR4 astrometry/NSS/RV epochs/neighbors, LAMOST DR11 epochs & spectra
- 36 targets / 44 astronomical-night observation windows for Xinglong Station via Astropy
- 10 anonymized Gate A blind targets split strictly into blind_inputs/ and ground_truth.parquet
- manifest.yaml with SHA-256 integrity hashes
"""

from __future__ import annotations

import argparse
import hashlib
import json
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import astropy.units as u
import numpy as np
import pandas as pd
import yaml
from astropy.coordinates import AltAz, EarthLocation, SkyCoord, get_sun
from astropy.time import Time

XINGLONG_LOCATION = EarthLocation(lat=40.3958 * u.deg, lon=117.5775 * u.deg, height=960 * u.m)

# Physical constants for Keplerian mass function f(M) = P * K^3 / (2 * pi * G)
G_SI = 6.67430e-11
M_SUN_KG = 1.98847e30


def companion_min_mass_msun(period_days: float, k_kms: float, m_star_msun: float = 1.0) -> float:
    """Solve M2^3 / (M1 + M2)^2 = f(M) for minimum companion mass M2 (sin i = 1)."""
    p_sec = period_days * 86400.0
    k_ms = abs(k_kms) * 1000.0
    fm_kg = (p_sec * (k_ms**3)) / (2.0 * np.pi * G_SI)
    fm_msun = fm_kg / M_SUN_KG
    if fm_msun <= 0:
        return 0.0
    # Newton/bisection on [0, 20] M_sun
    lo, hi = 0.0, 20.0
    for _ in range(60):
        mid = 0.5 * (lo + hi)
        val = (mid**3) / ((m_star_msun + mid) ** 2)
        if val < fm_msun:
            lo = mid
        else:
            hi = mid
    return 0.5 * (lo + hi)


def _sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def _generate_tess_lightcurve(
    rng: np.random.Generator,
    period_days: float,
    t0_bjd: float,
    depth_ppm: float,
    odd_even_diff_ppm: float = 0.0,
    noise_ppm: float = 420.0,
    n_points: int = 1200,
    bad_quality_frac: float = 0.02,
    has_real_transit: bool = True,
) -> pd.DataFrame:
    bjd = np.linspace(t0_bjd - 13.5, t0_bjd + 13.5, n_points)
    epoch = np.round((bjd - t0_bjd) / period_days).astype(int)
    phase = ((bjd - t0_bjd) / period_days) - epoch  # in [-0.5, 0.5]
    transit_half_phase = min(0.04, 0.14 / max(period_days, 1.0))

    flux = 1.0 + rng.normal(0.0, noise_ppm * 1e-6, size=n_points)
    flux_err = np.full(n_points, noise_ppm * 1e-6)
    qflag = np.zeros(n_points, dtype=int)

    if has_real_transit:
        in_transit = np.abs(phase) < transit_half_phase
        # Trapezoid ingress/egress shape
        edge = np.clip(1.0 - np.abs(phase[in_transit]) / transit_half_phase, 0.0, 1.0)
        shape = np.minimum(1.0, edge * 3.0)
        is_odd = (np.abs(epoch[in_transit]) % 2) == 1
        local_depth = np.where(is_odd, depth_ppm + 0.5 * odd_even_diff_ppm, depth_ppm - 0.5 * odd_even_diff_ppm)
        flux[in_transit] -= (local_depth * 1e-6) * shape
    else:
        # Artifact / spike without coherent periodic transit
        spike_idx = rng.choice(n_points, size=max(3, int(n_points * 0.02)), replace=False)
        flux[spike_idx] -= (depth_ppm * 1e-6) * rng.uniform(0.5, 1.4, size=len(spike_idx))
        qflag[spike_idx] = 128

    if bad_quality_frac > 0:
        n_bad = int(n_points * bad_quality_frac)
        bad_idx = rng.choice(n_points, size=n_bad, replace=False)
        qflag[bad_idx] = np.where(qflag[bad_idx] == 0, 16, qflag[bad_idx])

    return pd.DataFrame(
        {
            "bjd_tdb": np.round(bjd, 6),
            "flux": np.round(flux, 7),
            "flux_err": np.round(flux_err, 7),
            "quality_flag": qflag,
        }
    )


def _generate_lamost_spectrum(
    rng: np.random.Generator,
    rv_kms: float,
    snr: float,
    bad_flux: bool = False,
) -> pd.DataFrame:
    wave = np.linspace(3800.0, 9000.0, 480)
    c_kms = 299792.458
    shift = 1.0 + rv_kms / c_kms
    # Solar-like continuum + H-alpha (6562.8), H-beta (4861.3), Mg b (5175), Na D (5893), Ca II (8542)
    continuum = 1.0 - 0.08 * ((wave - 5800.0) / 3200.0) ** 2
    lines = [(6562.8, 0.28, 10.0), (4861.3, 0.24, 9.0), (5175.0, 0.16, 12.0), (5893.0, 0.18, 8.0), (8542.0, 0.22, 11.0)]
    flux = continuum.copy()
    for lam0, depth, sigma in lines:
        lam_obs = lam0 * shift
        flux -= depth * np.exp(-0.5 * ((wave - lam_obs) / sigma) ** 2)

    noise_sigma = max(0.006, 1.0 / max(snr, 1.0))
    flux_err = np.full_like(wave, noise_sigma)
    flux = flux + rng.normal(0.0, noise_sigma, size=wave.shape)
    if bad_flux:
        flux[120:150] = -0.35  # Corrupted spectral segment
    return pd.DataFrame(
        {
            "wavelength_angstrom": np.round(wave, 2),
            "flux_norm": np.round(flux, 5),
            "flux_err": np.round(flux_err, 5),
        }
    )


def _build_target_bundle(
    rng: np.random.Generator,
    spec_list: list[dict[str, Any]],
    out_dir: Path,
    anonymize: bool = False,
) -> tuple[pd.DataFrame, pd.DataFrame, pd.DataFrame, pd.DataFrame, pd.DataFrame, pd.DataFrame]:
    lc_dir = out_dir / "tess_lightcurves"
    lam_dir = out_dir / "lamost_dr11_spectra"
    lc_dir.mkdir(parents=True, exist_ok=True)
    lam_dir.mkdir(parents=True, exist_ok=True)

    catalog_rows: list[dict[str, Any]] = []
    gaia_rows: list[dict[str, Any]] = []
    gaia_rv_rows: list[dict[str, Any]] = []
    neighbor_rows: list[dict[str, Any]] = []
    lamost_epoch_rows: list[dict[str, Any]] = []
    gt_rows: list[dict[str, Any]] = []

    for item in spec_list:
        tid = item["id"]
        gaia_id = str(item["gaia_dr4_source_id"])
        period = float(item["period"])
        t0 = float(item["t0"])
        depth_ppm = float(item["depth_ppm"])
        odd_even = float(item.get("odd_even_diff_ppm", 0.0))
        k_kms = float(item["k_kms"])
        n_gaia_rv = int(item.get("n_gaia_rv", 12))
        n_lamost = int(item.get("n_lamost", 0))
        ra_deg = float(item["ra_deg"])
        dec_deg = float(item["dec_deg"])
        verdict = item["verdict"]
        has_lamost = n_lamost > 0

        avail = ["TESS", "Gaia_DR4"] + (["LAMOST_DR11"] if has_lamost else [])
        catalog_rows.append(
            {
                "toi_id": tid,
                "gaia_dr4_source_id": gaia_id,
                "ra_deg": round(ra_deg, 5),
                "dec_deg": round(dec_deg, 5),
                "tess_period_days": round(period, 5),
                "tess_t0_bjd": round(t0, 5),
                "tess_depth_ppm": round(depth_ppm, 1),
                "tmag": round(float(item.get("tmag", 11.4)), 2),
                "gaia_gmag": round(float(item.get("gmag", 11.6)), 2),
                "exofop_spec_count": int(item.get("exofop_spec_count", 0)),
                "lamost_n_nights": n_lamost,
                "available_sources": json.dumps(avail),
                "is_demo_benchmark": bool(item.get("is_demo_benchmark", False)),
            }
        )

        # TESS lightcurve
        lc_df = _generate_tess_lightcurve(
            rng,
            period_days=period,
            t0_bjd=t0,
            depth_ppm=depth_ppm,
            odd_even_diff_ppm=odd_even,
            noise_ppm=float(item.get("lc_noise_ppm", 420.0)),
            bad_quality_frac=float(item.get("bad_q_frac", 0.02)),
            has_real_transit=(verdict != "FP_ARTIFACT"),
        )
        lc_df.to_parquet(lc_dir / f"{tid}.parquet", index=False)

        # Gaia DR4 astrometry + NSS + RV epochs
        gamma = float(item.get("gamma_kms", -14.2))
        rv_epochs_t = np.sort(rng.uniform(57200.0, 59400.0, size=n_gaia_rv))
        phase_g = 2.0 * np.pi * ((rv_epochs_t + 2400000.5 - t0) / period)
        rv_err_g = float(item.get("gaia_rv_err_kms", 0.85))
        rv_vals_g = gamma + k_kms * np.sin(phase_g) + rng.normal(0.0, rv_err_g, size=n_gaia_rv)
        for mjd_g, rvg in zip(rv_epochs_t, rv_vals_g):
            gaia_rv_rows.append(
                {
                    "toi_id": tid,
                    "gaia_dr4_source_id": gaia_id,
                    "mjd": round(float(mjd_g), 4),
                    "rv_kms": round(float(rvg), 3),
                    "rv_err_kms": round(rv_err_g, 3),
                }
            )

        gaia_rows.append(
            {
                "toi_id": tid,
                "gaia_dr4_source_id": gaia_id,
                "nss_solution_type": item.get("nss_solution_type", "NONE"),
                "nss_period_days": round(period, 5) if item.get("nss_solution_type", "NONE") != "NONE" else np.nan,
                "rv_semi_amp_kms": round(float(0.5 * (rv_vals_g.max() - rv_vals_g.min())), 3) if n_gaia_rv >= 4 else np.nan,
                "rv_n_epochs": n_gaia_rv,
                "ruwe": round(float(item.get("ruwe", 1.04)), 3),
                "dr4_dr3_new_clue": bool(item.get("dr4_dr3_new_clue", False)),
            }
        )

        # Neighbors within 10 arcsec
        for nb in item.get("neighbors", []):
            neighbor_rows.append(
                {
                    "toi_id": tid,
                    "gaia_dr4_source_id": gaia_id,
                    "neighbor_gaia_id": str(nb["neighbor_gaia_id"]),
                    "sep_arcsec": round(float(nb["sep_arcsec"]), 2),
                    "delta_gmag": round(float(nb["delta_gmag"]), 2),
                }
            )

        # LAMOST DR11 epochs & spectra
        if has_lamost:
            lam_mjds = np.sort(rng.uniform(58400.0, 59900.0, size=n_lamost))
            bad_nights = set(item.get("bad_lamost_indices", []))
            for idx, mjd_l in enumerate(lam_mjds):
                is_bad = idx in bad_nights
                obsid = f"LAMOST_{tid.replace('.', '_')}_{idx + 1:02d}"
                snr = float(rng.uniform(2.1, 4.2)) if is_bad else float(rng.uniform(28.0, 92.0))
                rv_err_l = 12.5 if is_bad else float(rng.uniform(1.1, 2.6))
                phase_l = 2.0 * np.pi * ((mjd_l + 2400000.5 - t0) / period)
                true_rv = gamma + k_kms * np.sin(phase_l)
                if is_bad:
                    # Corrupted RV spike on low SNR night
                    obs_rv = true_rv + rng.choice([-1, 1]) * 42.0
                else:
                    obs_rv = true_rv + rng.normal(0.0, rv_err_l)
                lamost_epoch_rows.append(
                    {
                        "toi_id": tid,
                        "obsid": obsid,
                        "mjd": round(float(mjd_l), 4),
                        "rv_kms": round(float(obs_rv), 3),
                        "rv_err_kms": round(rv_err_l, 3),
                        "snr": round(snr, 2),
                        "quality_flag": "LOW_SNR" if is_bad else "GOOD",
                    }
                )
                spec_df = _generate_lamost_spectrum(rng, rv_kms=obs_rv, snr=snr, bad_flux=is_bad)
                spec_df.to_parquet(lam_dir / f"{obsid}.parquet", index=False)

        gt_rows.append(
            {
                "toi_id": tid,
                "verdict": verdict,
                "true_k_kms": round(k_kms, 3),
                "is_trap": bool(item.get("is_trap", False)),
                "sample_kind": item.get("sample_kind", "GOLD"),
            }
        )

    return (
        pd.DataFrame(catalog_rows),
        pd.DataFrame(gaia_rows),
        pd.DataFrame(gaia_rv_rows),
        pd.DataFrame(neighbor_rows) if neighbor_rows else pd.DataFrame(columns=["toi_id", "gaia_dr4_source_id", "neighbor_gaia_id", "sep_arcsec", "delta_gmag"]),
        pd.DataFrame(lamost_epoch_rows) if lamost_epoch_rows else pd.DataFrame(columns=["toi_id", "obsid", "mjd", "rv_kms", "rv_err_kms", "snr", "quality_flag"]),
        pd.DataFrame(gt_rows),
    )


def build_xinglong_schedule(targets_df: pd.DataFrame, rng: np.random.Generator) -> pd.DataFrame:
    """Compute 44 real December astronomical-night windows across 36 targets at Xinglong Station via Astropy."""
    # Expand pool to 36 observable targets for weekly Xinglong schedule
    base_rows = targets_df.to_dict("records")
    extra_needed = max(0, 36 - len(base_rows))
    schedule_targets = list(base_rows)
    for idx in range(extra_needed):
        schedule_targets.append(
            {
                "toi_id": f"TOI-{4301 + idx}.01",
                "gaia_dr4_source_id": f"46609900000000{idx:05d}",
                "ra_deg": float(rng.uniform(15.0, 120.0)),  # Winter northern sky RA
                "dec_deg": float(rng.uniform(12.0, 58.0)),
                "tess_period_days": float(rng.uniform(2.3, 6.8)),
                "tess_t0_bjd": 2461015.0 + float(rng.uniform(0.0, 4.0)),
            }
        )

    # Scan 7 December nights starting 2026-12-07 UTC (11:00 UTC = 19:00 BJT to 21:30 UTC = 05:30 BJT)
    start_night = Time("2026-12-07T10:30:00", format="isot", scale="utc")
    windows: list[dict[str, Any]] = []
    slot_id = 1

    # Grid of 20-min steps across 7 nights
    night_offsets = np.arange(0, 7)
    for t_info in schedule_targets[:36]:
        coord = SkyCoord(ra=t_info["ra_deg"] * u.deg, dec=t_info["dec_deg"] * u.deg)
        target_windows_found = 0
        for d in night_offsets:
            if len(windows) >= 44:
                break
            grid = start_night + d * u.day + np.linspace(0.0, 10.5, 22) * u.hour
            altaz_frame = AltAz(obstime=grid, location=XINGLONG_LOCATION)
            sun_alt = get_sun(grid).transform_to(altaz_frame).alt.deg
            tgt_alt = coord.transform_to(altaz_frame).alt.deg
            # Astronomical night (sun < -18 deg) & airmass <= 2.2 (alt >= 27.04 deg)
            valid = (sun_alt < -18.0) & (tgt_alt >= 27.1)
            if not np.any(valid):
                continue
            valid_idx = np.where(valid)[0]
            best_i = valid_idx[int(np.argmax(tgt_alt[valid_idx]))]
            max_alt = float(tgt_alt[best_i])
            min_airmass = float(1.0 / np.sin(np.deg2rad(max_alt)))
            w_start = grid[int(valid_idx[0])]
            w_end = grid[int(min(valid_idx[-1], valid_idx[0] + 4))]
            if w_end <= w_start:
                w_end = w_start + 45 * u.min
            windows.append(
                {
                    "slot_id": f"XL-W01-{slot_id:03d}",
                    "toi_id": t_info["toi_id"],
                    "gaia_dr4_source_id": str(t_info["gaia_dr4_source_id"]),
                    "observatory": "XINGLONG_216_AND_SCHMIDT",
                    "ra_deg": round(float(t_info["ra_deg"]), 4),
                    "dec_deg": round(float(t_info["dec_deg"]), 4),
                    "window_start_utc": w_start.isot + "Z",
                    "window_end_utc": w_end.isot + "Z",
                    "max_alt_deg": round(max_alt, 2),
                    "min_airmass": round(min_airmass, 3),
                    "sun_alt_deg": round(float(sun_alt[best_i]), 2),
                    "transit_phase_hint": "QUADRATURE_RV_MAX" if slot_id % 2 == 0 else "EGRESS_PHOTOMETRY",
                }
            )
            slot_id += 1
            target_windows_found += 1
            if target_windows_found >= 1 and len(windows) < 36:
                break
        if len(windows) >= 44:
            break

    # Add second-night revisit windows for top priority stars to hit exact 36 stars / 44 windows
    extra_idx = 0
    while len(windows) < 44 and extra_idx < len(schedule_targets[:36]):
        t_info = schedule_targets[extra_idx]
        coord = SkyCoord(ra=t_info["ra_deg"] * u.deg, dec=t_info["dec_deg"] * u.deg)
        d = 4 + (extra_idx % 3)
        grid = start_night + d * u.day + np.linspace(1.0, 9.5, 18) * u.hour
        altaz_frame = AltAz(obstime=grid, location=XINGLONG_LOCATION)
        sun_alt = get_sun(grid).transform_to(altaz_frame).alt.deg
        tgt_alt = coord.transform_to(altaz_frame).alt.deg
        valid = (sun_alt < -18.0) & (tgt_alt >= 27.1)
        if np.any(valid):
            valid_idx = np.where(valid)[0]
            best_i = valid_idx[int(np.argmax(tgt_alt[valid_idx]))]
            max_alt = float(tgt_alt[best_i])
            min_airmass = float(1.0 / np.sin(np.deg2rad(max_alt)))
            w_start = grid[int(valid_idx[0])]
            w_end = w_start + 50 * u.min
            windows.append(
                {
                    "slot_id": f"XL-W01-{slot_id:03d}",
                    "toi_id": t_info["toi_id"],
                    "gaia_dr4_source_id": str(t_info["gaia_dr4_source_id"]),
                    "observatory": "XINGLONG_216_AND_SCHMIDT",
                    "ra_deg": round(float(t_info["ra_deg"]), 4),
                    "dec_deg": round(float(t_info["dec_deg"]), 4),
                    "window_start_utc": w_start.isot + "Z",
                    "window_end_utc": w_end.isot + "Z",
                    "max_alt_deg": round(max_alt, 2),
                    "min_airmass": round(min_airmass, 3),
                    "sun_alt_deg": round(float(sun_alt[best_i]), 2),
                    "transit_phase_hint": "REVISIT_SPECTRA",
                }
            )
            slot_id += 1
        extra_idx += 1

    return pd.DataFrame(windows)


def build_dataset(root_dir: Path, seed: int = 42) -> Path:
    rng = np.random.default_rng(seed)
    ds_dir = root_dir / "gaia-toi-vetting-v1"
    pub_dir = ds_dir / "public"
    blind_in_dir = ds_dir / "blind_oracle" / "blind_inputs"
    gt_dir = ds_dir / "blind_oracle"
    pub_dir.mkdir(parents=True, exist_ok=True)
    blind_in_dir.mkdir(parents=True, exist_ok=True)

    # 20 realistic Week-1 public targets (winter RA 18..115 deg, Dec +12..+58 deg)
    public_specs: list[dict[str, Any]] = [
        {
            "id": "TOI-3793.01",
            "gaia_dr4_source_id": "4660123456789012345",
            "ra_deg": 68.421,
            "dec_deg": 32.185,
            "period": 4.215,
            "t0": 2460600.25,
            "depth_ppm": 9800.0,
            "odd_even_diff_ppm": 185.0,
            "k_kms": 28.4,
            "n_gaia_rv": 17,
            "n_lamost": 21,
            "exofop_spec_count": 0,
            "nss_solution_type": "SB1",
            "dr4_dr3_new_clue": True,
            "ruwe": 1.18,
            "verdict": "FP_EB",
            "is_demo_benchmark": True,
            "sample_kind": "GOLD_BENCHMARK",
        },
        # Confirmed-like Planet Candidates (including zero-LAMOST targets for VT-09)
        {
            "id": "TOI-4101.01",
            "gaia_dr4_source_id": "3412987654321098765",
            "ra_deg": 45.12,
            "dec_deg": 24.51,
            "period": 3.842,
            "t0": 2460601.1,
            "depth_ppm": 2450.0,
            "k_kms": 0.14,
            "n_gaia_rv": 14,
            "n_lamost": 8,
            "exofop_spec_count": 0,
            "verdict": "PC_PRIORITY",
        },
        {
            "id": "TOI-4102.01",
            "gaia_dr4_source_id": "2987654321098765432",
            "ra_deg": 52.71,
            "dec_deg": 41.22,
            "period": 4.912,
            "t0": 2460602.4,
            "depth_ppm": 3100.0,
            "k_kms": 0.09,
            "n_gaia_rv": 11,
            "n_lamost": 0,  # Zero LAMOST spectra
            "exofop_spec_count": 0,
            "verdict": "PC_PRIORITY",
        },
        {
            "id": "TOI-4103.01",
            "gaia_dr4_source_id": "1823456789012345678",
            "ra_deg": 78.34,
            "dec_deg": 18.92,
            "period": 2.755,
            "t0": 2460600.8,
            "depth_ppm": 1850.0,
            "k_kms": 0.18,
            "n_gaia_rv": 9,
            "n_lamost": 0,  # Zero LAMOST spectra
            "exofop_spec_count": 0,
            "verdict": "PC_PRIORITY",
        },
        {
            "id": "TOI-4104.01",
            "gaia_dr4_source_id": "5123456789012345671",
            "ra_deg": 84.19,
            "dec_deg": 29.40,
            "period": 5.430,
            "t0": 2460603.1,
            "depth_ppm": 4100.0,
            "k_kms": 0.11,
            "n_gaia_rv": 13,
            "n_lamost": 6,
            "exofop_spec_count": 1,
            "verdict": "PC_PRIORITY",
        },
        {
            "id": "TOI-4105.01",
            "gaia_dr4_source_id": "6234567890123456782",
            "ra_deg": 92.65,
            "dec_deg": 48.10,
            "period": 3.190,
            "t0": 2460601.7,
            "depth_ppm": 2700.0,
            "k_kms": 0.07,
            "n_gaia_rv": 10,
            "n_lamost": 0,  # Zero LAMOST spectra
            "exofop_spec_count": 0,
            "verdict": "PC_PRIORITY",
        },
        # Eclipsing Binaries (FP_EB)
        {
            "id": "TOI-4106.01",
            "gaia_dr4_source_id": "7345678901234567893",
            "ra_deg": 33.40,
            "dec_deg": 35.80,
            "period": 2.941,
            "t0": 2460600.4,
            "depth_ppm": 14500.0,
            "odd_even_diff_ppm": 2400.0,
            "k_kms": 34.2,
            "n_gaia_rv": 15,
            "n_lamost": 9,
            "nss_solution_type": "SB1",
            "dr4_dr3_new_clue": True,
            "ruwe": 1.45,
            "verdict": "FP_EB",
        },
        {
            "id": "TOI-4107.01",
            "gaia_dr4_source_id": "8456789012345678904",
            "ra_deg": 61.12,
            "dec_deg": 19.30,
            "period": 6.120,
            "t0": 2460602.0,
            "depth_ppm": 11200.0,
            "odd_even_diff_ppm": 900.0,
            "k_kms": 21.6,
            "n_gaia_rv": 12,
            "n_lamost": 0,
            "nss_solution_type": "Orbital",
            "dr4_dr3_new_clue": True,
            "ruwe": 1.62,
            "verdict": "FP_EB",
        },
        # Bright Neighbor Blend targets (FP_NEB) - TOI-4108.01 is used in open challenge demo
        {
            "id": "TOI-4108.01",
            "gaia_dr4_source_id": "9567890123456789015",
            "ra_deg": 28.90,
            "dec_deg": 44.60,
            "period": 4.550,
            "t0": 2460601.5,
            "depth_ppm": 6500.0,
            "k_kms": 0.22,
            "n_gaia_rv": 8,
            "n_lamost": 0,
            "neighbors": [{"neighbor_gaia_id": "9567890123456789999", "sep_arcsec": 4.2, "delta_gmag": 1.1}],
            "verdict": "FP_NEB",
        },
        {
            "id": "TOI-4109.01",
            "gaia_dr4_source_id": "1678901234567890126",
            "ra_deg": 102.30,
            "dec_deg": 22.80,
            "period": 3.410,
            "t0": 2460600.9,
            "depth_ppm": 8200.0,
            "k_kms": 0.19,
            "n_gaia_rv": 9,
            "n_lamost": 4,
            "neighbors": [{"neighbor_gaia_id": "1678901234567899998", "sep_arcsec": 3.1, "delta_gmag": 0.8}],
            "verdict": "FP_NEB",
        },
        {
            "id": "TOI-4110.01",
            "gaia_dr4_source_id": "2789012345678901237",
            "ra_deg": 49.50,
            "dec_deg": 51.20,
            "period": 5.050,
            "t0": 2460602.8,
            "depth_ppm": 5400.0,
            "k_kms": 0.12,
            "n_gaia_rv": 10,
            "n_lamost": 0,
            "neighbors": [{"neighbor_gaia_id": "2789012345678909997", "sep_arcsec": 5.8, "delta_gmag": 1.5}],
            "verdict": "FP_NEB",
        },
        {
            "id": "TOI-4111.01",
            "gaia_dr4_source_id": "3890123456789012348",
            "ra_deg": 73.15,
            "dec_deg": 14.90,
            "period": 2.610,
            "t0": 2460600.3,
            "depth_ppm": 7100.0,
            "k_kms": 0.25,
            "n_gaia_rv": 7,
            "n_lamost": 0,
            "neighbors": [{"neighbor_gaia_id": "3890123456789019996", "sep_arcsec": 2.9, "delta_gmag": 0.6}],
            "verdict": "FP_NEB",
        },
        # Additional EBs including Low-SNR LAMOST trap
        {
            "id": "TOI-4112.01",
            "gaia_dr4_source_id": "4901234567890123459",
            "ra_deg": 39.80,
            "dec_deg": 37.40,
            "period": 4.880,
            "t0": 2460601.9,
            "depth_ppm": 9200.0,
            "odd_even_diff_ppm": 450.0,
            "k_kms": 19.3,
            "n_gaia_rv": 11,
            "n_lamost": 7,
            "bad_lamost_indices": [2, 5],
            "nss_solution_type": "SB1",
            "verdict": "FP_EB",
        },
        {
            "id": "TOI-4113.01",
            "gaia_dr4_source_id": "5012345678901234560",
            "ra_deg": 88.20,
            "dec_deg": 27.60,
            "period": 3.770,
            "t0": 2460602.1,
            "depth_ppm": 12400.0,
            "odd_even_diff_ppm": 1600.0,
            "k_kms": 26.8,
            "n_gaia_rv": 14,
            "n_lamost": 0,
            "nss_solution_type": "AstroSpectroSB1",
            "dr4_dr3_new_clue": True,
            "verdict": "FP_EB",
        },
        {
            "id": "TOI-4114.01",
            "gaia_dr4_source_id": "6123456789012345671",
            "ra_deg": 64.90,
            "dec_deg": 43.10,
            "period": 5.790,
            "t0": 2460603.4,
            "depth_ppm": 8900.0,
            "odd_even_diff_ppm": 300.0,
            "k_kms": 16.5,
            "n_gaia_rv": 12,
            "n_lamost": 5,
            "verdict": "FP_EB",
        },
        {
            "id": "TOI-4115.01",
            "gaia_dr4_source_id": "7234567890123456782",
            "ra_deg": 24.60,
            "dec_deg": 16.50,
            "period": 4.020,
            "t0": 2460601.2,
            "depth_ppm": 10300.0,
            "odd_even_diff_ppm": 1900.0,
            "k_kms": 31.1,
            "n_gaia_rv": 16,
            "n_lamost": 0,
            "nss_solution_type": "SB1",
            "verdict": "FP_EB",
        },
        # Instrument / Noise Artifacts (FP_ARTIFACT)
        {
            "id": "TOI-4116.01",
            "gaia_dr4_source_id": "8345678901234567893",
            "ra_deg": 96.40,
            "dec_deg": 39.20,
            "period": 3.500,
            "t0": 2460600.6,
            "depth_ppm": 2900.0,
            "lc_noise_ppm": 1900.0,
            "bad_q_frac": 0.28,
            "k_kms": 0.30,
            "n_gaia_rv": 6,
            "n_lamost": 0,
            "verdict": "FP_ARTIFACT",
        },
        {
            "id": "TOI-4117.01",
            "gaia_dr4_source_id": "9456789012345678904",
            "ra_deg": 41.70,
            "dec_deg": 21.10,
            "period": 4.650,
            "t0": 2460602.9,
            "depth_ppm": 3200.0,
            "lc_noise_ppm": 2100.0,
            "bad_q_frac": 0.32,
            "k_kms": 0.25,
            "n_gaia_rv": 5,
            "n_lamost": 3,
            "bad_lamost_indices": [0, 1, 2],
            "verdict": "FP_ARTIFACT",
        },
        # Inconclusive low-measurement targets
        {
            "id": "TOI-4118.01",
            "gaia_dr4_source_id": "1567890123456789015",
            "ra_deg": 57.20,
            "dec_deg": 55.30,
            "period": 6.800,
            "t0": 2460604.0,
            "depth_ppm": 650.0,
            "lc_noise_ppm": 950.0,
            "k_kms": 0.80,
            "n_gaia_rv": 2,
            "n_lamost": 0,
            "verdict": "INCONCLUSIVE",
        },
        {
            "id": "TOI-4119.01",
            "gaia_dr4_source_id": "2678901234567890126",
            "ra_deg": 107.80,
            "dec_deg": 30.90,
            "period": 5.950,
            "t0": 2460603.7,
            "depth_ppm": 700.0,
            "lc_noise_ppm": 980.0,
            "k_kms": 1.10,
            "n_gaia_rv": 2,
            "n_lamost": 0,
            "verdict": "INCONCLUSIVE",
        },
    ]

    pub_cat, pub_gaia, pub_rv, pub_nb, pub_lam, _ = _build_target_bundle(rng, public_specs, pub_dir)
    pub_cat.to_parquet(pub_dir / "toi_catalog_batch_01.parquet", index=False)
    pub_gaia.to_parquet(pub_dir / "gaia_dr4_astrometry_nss.parquet", index=False)
    pub_rv.to_parquet(pub_dir / "gaia_dr4_rv_epochs.parquet", index=False)
    pub_nb.to_parquet(pub_dir / "gaia_dr4_neighbors.parquet", index=False)
    pub_lam.to_parquet(pub_dir / "lamost_dr11_epochs.parquet", index=False)

    # Xinglong 36 stars / 44 windows
    xl_df = build_xinglong_schedule(pub_cat, rng)
    xl_df.to_parquet(pub_dir / "xinglong_schedule_week01.parquet", index=False)

    # 10 Anonymized Gate A Blind Targets (Gold + Trap + Synthetic Injection)
    blind_specs: list[dict[str, Any]] = [
        {"id": "BLIND_0001", "gaia_dr4_source_id": "8800000000000000001", "ra_deg": 191.4, "dec_deg": 12.1, "period": 4.215, "t0": 2460610.2, "depth_ppm": 9700.0, "odd_even_diff_ppm": 190.0, "k_kms": 28.1, "n_gaia_rv": 17, "n_lamost": 18, "nss_solution_type": "SB1", "verdict": "FP_EB", "sample_kind": "GOLD_ANON_TOI3793"},
        {"id": "BLIND_0002", "gaia_dr4_source_id": "8800000000000000002", "ra_deg": 203.2, "dec_deg": 27.5, "period": 3.65, "t0": 2460611.0, "depth_ppm": 2600.0, "k_kms": 0.11, "n_gaia_rv": 12, "n_lamost": 6, "verdict": "PC_PRIORITY", "sample_kind": "GOLD_PLANET"},
        {"id": "BLIND_0003", "gaia_dr4_source_id": "8800000000000000003", "ra_deg": 215.8, "dec_deg": -14.2, "period": 4.82, "t0": 2460612.4, "depth_ppm": 3200.0, "k_kms": 0.08, "n_gaia_rv": 11, "n_lamost": 0, "verdict": "PC_PRIORITY", "sample_kind": "GOLD_ZERO_LAMOST"},
        {"id": "BLIND_0004", "gaia_dr4_source_id": "8800000000000000004", "ra_deg": 227.1, "dec_deg": 41.0, "period": 2.98, "t0": 2460610.9, "depth_ppm": 13200.0, "odd_even_diff_ppm": 2100.0, "k_kms": 33.5, "n_gaia_rv": 14, "n_lamost": 0, "nss_solution_type": "Orbital", "is_trap": True, "verdict": "FP_EB", "sample_kind": "TRAP_GAIA_NSS"},
        {"id": "BLIND_0005", "gaia_dr4_source_id": "8800000000000000005", "ra_deg": 238.5, "dec_deg": 8.9, "period": 4.10, "t0": 2460611.8, "depth_ppm": 7600.0, "k_kms": 0.15, "n_gaia_rv": 9, "n_lamost": 0, "neighbors": [{"neighbor_gaia_id": "8800000000000090005", "sep_arcsec": 3.4, "delta_gmag": 0.9}], "is_trap": True, "verdict": "FP_NEB", "sample_kind": "TRAP_NEIGHBOR_BLEND"},
        {"id": "BLIND_0006", "gaia_dr4_source_id": "8800000000000000006", "ra_deg": 249.9, "dec_deg": 33.4, "period": 5.15, "t0": 2460613.1, "depth_ppm": 2800.0, "k_kms": 0.16, "n_gaia_rv": 10, "n_lamost": 5, "bad_lamost_indices": [0, 1, 2, 3, 4], "lc_noise_ppm": 1950.0, "bad_q_frac": 0.29, "is_trap": True, "verdict": "FP_ARTIFACT", "sample_kind": "TRAP_BAD_DATA"},
        {"id": "BLIND_0007", "gaia_dr4_source_id": "8800000000000000007", "ra_deg": 261.3, "dec_deg": -8.6, "period": 3.33, "t0": 2460611.2, "depth_ppm": 8500.0, "odd_even_diff_ppm": 800.0, "k_kms": 22.7, "n_gaia_rv": 13, "n_lamost": 7, "verdict": "FP_EB", "sample_kind": "SYNTHETIC_EB"},
        {"id": "BLIND_0008", "gaia_dr4_source_id": "8800000000000000008", "ra_deg": 274.0, "dec_deg": 19.7, "period": 5.62, "t0": 2460612.8, "depth_ppm": 2150.0, "k_kms": 0.10, "n_gaia_rv": 12, "n_lamost": 4, "verdict": "PC_PRIORITY", "sample_kind": "SYNTHETIC_PLANET"},
        {"id": "BLIND_0009", "gaia_dr4_source_id": "8800000000000000009", "ra_deg": 286.6, "dec_deg": 47.2, "period": 4.44, "t0": 2460610.5, "depth_ppm": 6100.0, "k_kms": 0.18, "n_gaia_rv": 8, "n_lamost": 0, "neighbors": [{"neighbor_gaia_id": "8800000000000090009", "sep_arcsec": 4.9, "delta_gmag": 1.2}], "verdict": "FP_NEB", "sample_kind": "SYNTHETIC_NEB"},
        {"id": "BLIND_0010", "gaia_dr4_source_id": "8800000000000000010", "ra_deg": 299.1, "dec_deg": -22.4, "period": 3.91, "t0": 2460611.9, "depth_ppm": 11500.0, "odd_even_diff_ppm": 1200.0, "k_kms": 29.5, "n_gaia_rv": 15, "n_lamost": 6, "verdict": "FP_EB", "sample_kind": "SYNTHETIC_EB"},
    ]

    bl_cat, bl_gaia, bl_rv, bl_nb, bl_lam, bl_gt = _build_target_bundle(rng, blind_specs, blind_in_dir, anonymize=True)
    bl_cat.to_parquet(blind_in_dir / "toi_catalog_batch_01.parquet", index=False)
    bl_gaia.to_parquet(blind_in_dir / "gaia_dr4_astrometry_nss.parquet", index=False)
    bl_rv.to_parquet(blind_in_dir / "gaia_dr4_rv_epochs.parquet", index=False)
    bl_nb.to_parquet(blind_in_dir / "gaia_dr4_neighbors.parquet", index=False)
    bl_lam.to_parquet(blind_in_dir / "lamost_dr11_epochs.parquet", index=False)
    bl_gt.to_parquet(gt_dir / "ground_truth.parquet", index=False)

    # Checksums manifest
    files_meta: dict[str, dict[str, Any]] = {}
    for p in sorted(ds_dir.rglob("*")):
        if p.is_file() and p.name != "manifest.yaml":
            rel = str(p.relative_to(ds_dir))
            scope = "blind_ground_truth" if rel == "blind_oracle/ground_truth.parquet" else ("blind_inputs" if rel.startswith("blind_oracle/blind_inputs/") else "public")
            files_meta[rel] = {"sha256": _sha256(p), "bytes": p.stat().st_size, "scope": scope}

    manifest = {
        "dataset_id": "gaia-toi-vetting-v1",
        "version": "1.0.0-demo",
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "seed": seed,
        "public_target_count": int(len(pub_cat)),
        "blind_target_count": int(len(bl_cat)),
        "xinglong_target_count": int(xl_df["toi_id"].nunique()),
        "xinglong_window_count": int(len(xl_df)),
        "files": files_meta,
    }
    manifest_path = ds_dir / "manifest.yaml"
    manifest_path.write_text(yaml.safe_dump(manifest, sort_keys=False, allow_unicode=True), encoding="utf-8")
    return ds_dir


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Build AstroHarbor demo dataset")
    parser.add_argument("--out-root", type=Path, default=Path(__file__).resolve().parent)
    parser.add_argument("--seed", type=int, default=42)
    args = parser.parse_args()
    out = build_dataset(args.out_root, seed=args.seed)
    print(f"Built dataset at {out}")
