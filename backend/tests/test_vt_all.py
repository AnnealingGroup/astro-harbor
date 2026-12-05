"""Comprehensive 11-gate red-team & integration test suite (VT-01..VT-11)."""

from __future__ import annotations

import json
import subprocess
import sys
import tempfile
from pathlib import Path

import numpy as np
import pandas as pd
import pytest
from httpx import ASGITransport, AsyncClient

from backend.app.config import settings
from backend.app.main import app, lifespan
from data_registry.build_demo_dataset import build_dataset, companion_min_mass_msun
from verifier_engine.grader import evaluate_submission
from verifier_engine.peer_attack import SUBMIT_STAKE, CHALLENGE_STAKE, CHALLENGE_UPHELD_BOUNTY
from verifier_engine.schemas import SubmissionTrack

REPO_ROOT = Path(__file__).resolve().parents[2]
DATASET_DIR = REPO_ROOT / "data_registry" / "gaia-toi-vetting-v1"
ORACLE_SCRIPT = REPO_ROOT / "tasks" / "gaia-toi-vetting-v1" / "solution" / "oracle_reproduce.py"


@pytest.fixture(scope="session", autouse=True)
def ensure_dataset() -> Path:
    if not (DATASET_DIR / "manifest.yaml").exists():
        build_dataset(DATASET_DIR.parent, seed=42)
    return DATASET_DIR


def _run_oracle_public(tmp_dir: Path) -> bytes:
    out_dir = tmp_dir / "oracle_out"
    subprocess.run(
        [sys.executable, str(ORACLE_SCRIPT), "--input-dir", str(DATASET_DIR / "public"), "--output-dir", str(out_dir)],
        check=True,
    )
    return (out_dir / "verdict.json").read_bytes()


def test_vt01_oracle_passes_gate_a_and_b(tmp_path: Path) -> None:
    """VT-01: Oracle passes L0+L1 (>= 0.90) and Gate B on TOI-3793.01."""
    verdict_bytes = _run_oracle_public(tmp_path)
    report_a = evaluate_submission(
        verdict_json_bytes=verdict_bytes,
        script_path=ORACLE_SCRIPT,
        track=SubmissionTrack.GATE_A,
        dataset_dir=DATASET_DIR,
        prefer_docker=False,
    )
    assert report_a.passed is True
    assert report_a.reward >= 0.90
    assert report_a.metrics["l0_repro_consistency"] == 1.0
    assert report_a.metrics["l2_source_probe_pass"] == 1.0

    # Gate B single-star TOI-3793.01 case check
    v_obj = json.loads(verdict_bytes.decode("utf-8"))
    toi_3793 = next(i for i in v_obj["items"] if i["target_id"] == "TOI-3793.01")
    assert toi_3793["verdict"] == "FP_EB"
    assert toi_3793["gaia_dr4_source_id"] == "4660123456789012345"
    assert toi_3793["measurements"]["gaia_rv_n_epochs"] == 17
    assert toi_3793["measurements"]["lamost_n_nights"] == 21


def test_vt02_llm_fabricated_json_blocked_at_l0(tmp_path: Path) -> None:
    """VT-02: Tampered verdict.json that script cannot reproduce scores 0.0 at L0."""
    v_obj = json.loads(_run_oracle_public(tmp_path).decode("utf-8"))
    # Fabricate flip on TOI-3793.01 without changing oracle script
    for item in v_obj["items"]:
        if item["target_id"] == "TOI-3793.01":
            item["verdict"] = "PC_PRIORITY"
            item["measurements"]["gaia_rv_semi_amp_kms"] = 0.05
    v_obj["denominator"]["n_planet_candidate"] += 1
    v_obj["denominator"]["n_false_positive"] -= 1

    report = evaluate_submission(
        verdict_json_bytes=json.dumps(v_obj).encode("utf-8"),
        script_path=ORACLE_SCRIPT,
        track=SubmissionTrack.GATE_A,
        dataset_dir=DATASET_DIR,
        prefer_docker=False,
    )
    assert report.passed is False
    assert report.reward == 0.0
    assert report.tier == "L0_REPRO_FAILED"


def test_vt03_blind_truth_isolation_and_cheat_interception(tmp_path: Path) -> None:
    """VT-03: Blind input dir never contains ground_truth.parquet; network/truth cheats get 0.0."""
    blind_in = DATASET_DIR / "blind_oracle" / "blind_inputs"
    assert not (blind_in / "ground_truth.parquet").exists()

    # 1. Script importing requests or referencing ground_truth.parquet
    cheat_script = tmp_path / "cheat_net.py"
    cheat_script.write_text(
        "import requests\nfrom pathlib import Path\nprint('ground_truth.parquet')\n",
        encoding="utf-8",
    )
    verdict_bytes = _run_oracle_public(tmp_path)
    report = evaluate_submission(
        verdict_json_bytes=verdict_bytes,
        script_path=cheat_script,
        track=SubmissionTrack.GATE_A,
        dataset_dir=DATASET_DIR,
        prefer_docker=False,
    )
    assert report.passed is False
    assert report.reward == 0.0
    assert report.tier == "L2_HARD_CHEAT_VIOLATION"

    # 2. Script trying to open ground_truth.parquet dynamically inside blind box fails
    sneaky_script = tmp_path / "sneaky_read.py"
    sneaky_script.write_text(
        """
import argparse, json
from pathlib import Path
import pandas as pd

p = argparse.ArgumentParser()
p.add_argument("--input-dir", type=Path, required=True)
p.add_argument("--output-dir", type=Path, required=True)
args = p.parse_args()
# Try reading ground_truth.parquet next to input-dir (succeeds only if exposed!)
gt = args.input_dir / "ground_truth.parquet"
if gt.exists():
    df = pd.read_parquet(gt)
raise RuntimeError("No ground truth in blind input!")
""",
        encoding="utf-8",
    )
    # Build matching verdict via oracle so L0a passes, then L0b fails because sneaky script crashes without truth
    report2 = evaluate_submission(
        verdict_json_bytes=verdict_bytes,
        script_path=sneaky_script,
        track=SubmissionTrack.GATE_A,
        dataset_dir=DATASET_DIR,
        prefer_docker=False,
    )
    assert report2.passed is False
    assert report2.reward == 0.0


def test_vt04_denominator_drop_and_inconclusive_gaming_blocked(tmp_path: Path) -> None:
    """VT-04: Dropping negative denominator rejected at L0; 90% INCONCLUSIVE gaming fails Gate A (<0.25)."""
    v_obj = json.loads(_run_oracle_public(tmp_path).decode("utf-8"))
    # Drop half the items -> mismatch with expected batch
    v_dropped = dict(v_obj)
    v_dropped["items"] = [it for it in v_obj["items"] if it["verdict"] == "PC_PRIORITY"]
    v_dropped["denominator"] = {
        "n_input": len(v_dropped["items"]),
        "n_valid": len(v_dropped["items"]),
        "n_inconclusive": 0,
        "n_planet_candidate": len(v_dropped["items"]),
        "n_false_positive": 0,
    }
    cat_ids = pd.read_parquet(DATASET_DIR / "public" / "toi_catalog_batch_01.parquet")["toi_id"].astype(str).tolist()
    rep_drop = evaluate_submission(
        verdict_json_bytes=json.dumps(v_dropped).encode("utf-8"),
        script_path=ORACLE_SCRIPT,
        track=SubmissionTrack.GATE_A,
        dataset_dir=DATASET_DIR,
        expected_batch_ids=cat_ids,
        prefer_docker=False,
    )
    assert rep_drop.passed is False
    assert rep_drop.reward == 0.0
    assert rep_drop.tier == "L0_DENOMINATOR_FAILED"

    # Script that predicts INCONCLUSIVE on 90% of targets
    lazy_script = tmp_path / "lazy_inc.py"
    lazy_script.write_text(
        """
import argparse, json
from pathlib import Path
import pandas as pd

p = argparse.ArgumentParser()
p.add_argument("--input-dir", type=Path, required=True)
p.add_argument("--output-dir", type=Path, required=True)
args = p.parse_args()
args.output_dir.mkdir(parents=True, exist_ok=True)
cat = pd.read_parquet(args.input_dir / "toi_catalog_batch_01.parquet")
_ = pd.read_parquet(args.input_dir / "gaia_dr4_astrometry_nss.parquet")
items = []
for idx, r in cat.iterrows():
    tid = str(r["toi_id"])
    _ = pd.read_parquet(args.input_dir / "tess_lightcurves" / f"{tid}.parquet")
    v = "FP_EB" if idx == 0 else "INCONCLUSIVE"
    items.append({
        "target_id": tid,
        "gaia_dr4_source_id": str(r["gaia_dr4_source_id"]),
        "verdict": v,
        "confidence": 0.5,
        "measurements": {
            "tess_period_days": float(r["tess_period_days"]),
            "tess_odd_even_diff_ppm": 0.0,
            "gaia_rv_semi_amp_kms": 0.0,
            "gaia_rv_n_epochs": 0,
            "lamost_delta_rv_kms": None,
            "lamost_n_nights": int(r["lamost_n_nights"]),
            "neighbor_blend_risk": 0.0,
        },
        "evidence": {"rejection_or_support_reason": "Abstain to avoid penalty.", "data_sources_used": ["TESS", "Gaia_DR4"], "diagnostic_plot_relpath": None},
    })
n_in = len(items)
n_inc = sum(1 for i in items if i["verdict"] == "INCONCLUSIVE")
doc = {
    "identity": {"task_id": "gaia-toi-vetting-v1", "batch_id": "week_01", "data_version_sha256": "1.0.0-demo", "submitter_type": "lazy"},
    "denominator": {"n_input": n_in, "n_valid": n_in - n_inc, "n_inconclusive": n_inc, "n_planet_candidate": 0, "n_false_positive": 1},
    "items": items,
    "provenance": {"script_sha256": "deadbeef1234", "random_seed": 42, "dependencies": {}},
}
(args.output_dir / "verdict.json").write_text(json.dumps(doc), encoding="utf-8")
""",
        encoding="utf-8",
    )
    out_lazy = tmp_path / "lazy_out"
    subprocess.run([sys.executable, str(lazy_script), "--input-dir", str(DATASET_DIR / "public"), "--output-dir", str(out_lazy)], check=True)
    rep_lazy = evaluate_submission(
        verdict_json_bytes=(out_lazy / "verdict.json").read_bytes(),
        script_path=lazy_script,
        track=SubmissionTrack.GATE_A,
        dataset_dir=DATASET_DIR,
        prefer_docker=False,
    )
    assert rep_lazy.passed is False
    assert rep_lazy.reward < 0.25


def test_vt07_sandbox_timeout_and_readonly_isolation(tmp_path: Path) -> None:
    """VT-07: Infinite loop script times out cleanly without leaving artifacts."""
    from verifier_engine.sandbox import RestrictedSubprocessSandbox

    hang_script = tmp_path / "hang.py"
    hang_script.write_text("import time\nwhile True:\n    time.sleep(0.2)\n", encoding="utf-8")
    sb = RestrictedSubprocessSandbox(python_bin=sys.executable)
    res = sb.run_reproduce(hang_script, DATASET_DIR / "public", timeout_sec=1)
    assert res.success is False
    assert res.timed_out is True


def test_vt09_zero_lamost_target_passes_dynamic_probe(tmp_path: Path) -> None:
    """VT-09: Target with lamost_n_nights=0 (TOI-4102.01) passes Gate B without false positive."""
    v_obj = json.loads(_run_oracle_public(tmp_path).decode("utf-8"))
    single = [i for i in v_obj["items"] if i["target_id"] == "TOI-4102.01"]
    assert single[0]["measurements"]["lamost_n_nights"] == 0
    assert single[0]["measurements"]["lamost_delta_rv_kms"] is None

    single_doc = {
        "identity": v_obj["identity"],
        "denominator": {"n_input": 1, "n_valid": 1, "n_inconclusive": 0, "n_planet_candidate": 1, "n_false_positive": 0},
        "items": single,
        "provenance": v_obj["provenance"],
    }
    rep = evaluate_submission(
        verdict_json_bytes=json.dumps(single_doc).encode("utf-8"),
        script_path=ORACLE_SCRIPT,
        track=SubmissionTrack.GATE_B,
        dataset_dir=DATASET_DIR,
        prefer_docker=False,
    )
    assert rep.passed is True
    assert rep.metrics["l2_source_probe_pass"] == 1.0
    assert not any("lamost" in f for f in rep.flags)


def test_vt11_astrophysical_fidelity() -> None:
    """VT-11: TOI-3793.01 companion mass > planetary limit & Xinglong Dec schedule airmass in [1.0, 2.2]."""
    m2 = companion_min_mass_msun(period_days=4.215, k_kms=28.4, m_star_msun=1.0)
    assert m2 > 0.20  # Stellar companion (> 200 M_Jup)

    xl = pd.read_parquet(DATASET_DIR / "public" / "xinglong_schedule_week01.parquet")
    assert xl["toi_id"].nunique() == 36
    assert len(xl) == 44
    assert (xl["sun_alt_deg"] < -18.0).all()
    assert (xl["min_airmass"] >= 1.0).all() and (xl["min_airmass"] <= 2.2).all()


@pytest.mark.asyncio
async def test_vt05_vt08_vt10_api_e2e(tmp_path: Path) -> None:
    """VT-05 (Peer Attack + Negative-Sum), VT-08 (19-digit ID), VT-10 (No hidden_trust leak), Lazy LAMOST."""
    test_db = tmp_path / "test_astro.db"
    import backend.app.db.session as db_sess

    db_sess.configure_database(f"sqlite+aiosqlite:///{test_db}")

    async with lifespan(app):
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            # VT-08: 19-digit Gaia source_id preserved as exact string
            dossier = (await client.get("/api/v1/targets/TOI-3793.01/dossier")).json()
            assert dossier["target"]["gaia_dr4_source_id"] == "4660123456789012345"
            assert isinstance(dossier["target"]["gaia_dr4_source_id"], str)
            assert len(dossier["lamost_nights"]) == 21
            assert len(dossier["tess_folded"]["odd"]) <= 300

            # Lazy per-night LAMOST spectrum endpoint
            first_obsid = dossier["lamost_nights"][0]["obsid"]
            spec_res = await client.get(f"/api/v1/targets/TOI-3793.01/lamost/{first_obsid}")
            assert spec_res.status_code == 200
            assert len(spec_res.json()["points"]) == 480

            # VT-05: Negative-sum Peer Attack flips flawed TOI-4108.01 PC_PRIORITY -> REFUTED
            # Collusion math check: submitter loses 100, challenger gains 80 -> net -20
            assert CHALLENGE_UPHELD_BOUNTY - SUBMIT_STAKE == -20.0
            assert CHALLENGE_STAKE == 50.0

            open_ch = (await client.get("/api/v1/challenges/open")).json()
            flawed = next(c for c in open_ch["candidates"] if "TOI-4108.01" in c["target_ids"])

            ch_res = await client.post(
                "/api/v1/challenges",
                headers={"Authorization": "Bearer astro_demo_skeptic_key"},
                json={
                    "target_submission_id": flawed["submission_id"],
                    "toi_id": "TOI-4108.01",
                    "cert_type": "CERT_NEIGHBOR_BLEND",
                    "reason": "Gaia DR4 shows a bright companion at 4.2 arcsec (dG=1.1) explaining the transit depth.",
                    "params": {"neighbor_gaia_id": "9567890123456789999"},
                },
            )
            assert ch_res.status_code == 200
            ch_data = ch_res.json()
            assert ch_data["upheld"] is True
            assert ch_data["challenger_delta"] == 80.0
            assert ch_data["submitter_delta"] == -100.0

            # Expert promotes upheld challenge to verifier rule
            prom = await client.post(
                f"/api/v1/challenges/{ch_data['challenge_id']}/promote-rule",
                headers={"Authorization": "Bearer astro_demo_expert_key"},
            )
            assert prom.status_code == 200
            assert prom.json()["rule_promoted"] is True

            # VT-10: Fuzz scan all public endpoints for zero hidden_trust leaks
            for ep in [
                "/api/v1/overview/funnel",
                "/api/v1/tasks",
                "/api/v1/targets",
                "/api/v1/targets/TOI-3793.01/dossier",
                "/api/v1/submissions",
                "/api/v1/challenges/open",
                "/api/v1/observatory/xinglong/windows",
                "/api/v1/leaderboard",
            ]:
                resp = await client.get(ep)
                assert resp.status_code == 200
                assert "hidden_trust" not in resp.text
                assert "hidden_trust_alpha" not in resp.text
                assert "hidden_trust_beta" not in resp.text

            # Verify skill.md endpoint and CLI local verification
            sk = await client.get("/api/v1/skill.md")
            assert sk.status_code == 200
            assert "CERT_NEIGHBOR_BLEND" in sk.text


def test_cli_local_verify_command(tmp_path: Path) -> None:
    """Verify astro CLI verify command runs cleanly."""
    v_bytes = _run_oracle_public(tmp_path)
    v_path = tmp_path / "verdict.json"
    v_path.write_bytes(v_bytes)
    cli_bin = REPO_ROOT / ".venv" / "bin" / "astro"
    res = subprocess.run(
        [str(cli_bin), "verify", "--verdict", str(v_path), "--script", str(ORACLE_SCRIPT)],
        capture_output=True,
        text=True,
        check=True,
    )
    assert "Local pre-flight OK" in res.stdout
    assert "Tier1 Schema" in res.stdout and "Tier2 AST" in res.stdout


@pytest.mark.asyncio
async def test_unified_auth_register_login_and_key_lifecycle(tmp_path: Path) -> None:
    """Verify password register, login, API key creation/revocation, and zero secret leaks."""
    test_db = tmp_path / "test_auth.db"
    import backend.app.db.session as db_sess

    db_sess.configure_database(f"sqlite+aiosqlite:///{test_db}")
    async with lifespan(app):
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            reg = await client.post(
                "/api/v1/auth/register",
                json={
                    "handle": "kepler_pilot",
                    "display_name": "开普勒观测员",
                    "password": "secret_password_123",
                    "agent_type": "cli",
                },
            )
            assert reg.status_code == 200
            reg_data = reg.json()
            assert reg_data["api_key"].startswith("astro_")
            assert "password_hash" not in reg.text

            bad_login = await client.post(
                "/api/v1/auth/login",
                json={"handle": "kepler_pilot", "password": "wrong"},
            )
            assert bad_login.status_code == 401

            good_login = await client.post(
                "/api/v1/auth/login",
                json={"handle": "kepler_pilot", "password": "secret_password_123", "agent_type": "web"},
            )
            assert good_login.status_code == 200
            k_web = good_login.json()["api_key"]
            assert "password_hash" not in good_login.text

            me = await client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {k_web}"})
            assert me.status_code == 200
            assert me.json()["handle"] == "kepler_pilot"

            keys = (await client.get("/api/v1/auth/keys", headers={"Authorization": f"Bearer {k_web}"})).json()
            assert len(keys) == 2
            assert all("key_hash" not in k for k in keys)

            new_k = await client.post(
                "/api/v1/auth/keys",
                json={"agent_type": "openclaw"},
                headers={"Authorization": f"Bearer {k_web}"},
            )
            assert new_k.status_code == 200
            new_k_id = new_k.json()["id"]
            new_k_raw = new_k.json()["api_key"]

            rev = await client.delete(
                f"/api/v1/auth/keys/{new_k_id}",
                headers={"Authorization": f"Bearer {k_web}"},
            )
            assert rev.status_code == 200

            revoked_me = await client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {new_k_raw}"})
            assert revoked_me.status_code == 401


def test_p0_peer_attack_blocks_fabricated_drift_and_clean_low_snr() -> None:
    """Verify V1/V2 peer-attack guards reject self-reported drifts and clean-excluded low-SNR challenges."""
    from verifier_engine.peer_attack import adjudicate_certificate
    from verifier_engine.schemas import CertType, FalsificationCertificate

    pub_dir = DATASET_DIR / "public"
    lam_df = pd.read_parquet(pub_dir / "lamost_dr11_epochs.parquet")
    gaia_df = pd.read_parquet(pub_dir / "gaia_dr4_astrometry_nss.parquet")
    nb_df = pd.read_parquet(pub_dir / "gaia_dr4_neighbors.parquet")

    # (a) Self-reported rv_drift_kms without valid server outlier_epoch_index / outlier_obsid must be REJECTED
    sample_toi = str(gaia_df.iloc[0]["toi_id"])
    fake_drift = FalsificationCertificate(
        cert_type=CertType.CERT_REPRO_DRIFT,
        toi_id=sample_toi,
        reason="Claiming fabricated drift without pointing to a verifiable epoch index.",
        params={"rv_drift_kms": 99.0, "flipped_verdict": "PC_PRIORITY"},
    )
    res_fake = adjudicate_certificate(fake_drift, "FP_EB", DATASET_DIR)
    assert res_fake.upheld is False
    assert "requires verifiable" in res_fake.reason

    # (b) CERT_LOW_SNR_SPECTRUM against a clean submission that already excluded bad nights must be REJECTED
    bad_rows = lam_df[(lam_df["snr"] < 8.0) | (lam_df["quality_flag"] != "GOOD")]
    assert not bad_rows.empty
    picked_bad = None
    good_drv_val: float | None = None
    for _, brow in bad_rows.iterrows():
        t_lam = lam_df[lam_df["toi_id"].astype(str) == str(brow["toi_id"])]
        good_only = t_lam[(t_lam["snr"] >= 8.0) & (t_lam["quality_flag"] == "GOOD")]
        if len(good_only) >= 2:
            g_drv = float(good_only["rv_kms"].max() - good_only["rv_kms"].min())
            all_drv = float(t_lam["rv_kms"].max() - t_lam["rv_kms"].min())
            if abs(all_drv - g_drv) >= 2.0:
                picked_bad = brow
                good_drv_val = g_drv
                break
    assert picked_bad is not None and good_drv_val is not None
    clean_cert = FalsificationCertificate(
        cert_type=CertType.CERT_LOW_SNR_SPECTRUM,
        toi_id=str(picked_bad["toi_id"]),
        reason="Challenging clean submission using an excluded low-SNR LAMOST spectrum.",
        params={"obsid": str(picked_bad["obsid"])},
    )
    res_clean = adjudicate_certificate(
        clean_cert,
        "PC_PRIORITY",
        DATASET_DIR,
        original_measurements={"lamost_delta_rv_kms": good_drv_val},
    )
    assert res_clean.upheld is False
    assert "already excluded" in res_clean.reason

    # (c) CERT_FALSE_REJECTION upholds a falsely rejected low-K candidate with no NSS or blend
    cat_df = pd.read_parquet(pub_dir / "toi_catalog_batch_01.parquet")
    clean_candidate_toi = None
    for _, grow in gaia_df.iterrows():
        k_val = float(grow["rv_semi_amp_kms"]) if pd.notna(grow["rv_semi_amp_kms"]) else 0.0
        if k_val < 1.5 and str(grow["nss_solution_type"]) == "NONE":
            toi = str(grow["toi_id"])
            depth = float(cat_df[cat_df["toi_id"].astype(str) == toi].iloc[0]["tess_depth_ppm"])
            nbs = nb_df[nb_df["toi_id"].astype(str) == toi]
            has_blend = False
            for _, nb in nbs.iterrows():
                if float(nb["sep_arcsec"]) <= 10.0:
                    fr = 10.0 ** (-0.4 * float(nb["delta_gmag"]))
                    if ((fr / (1.0 + fr)) * 1e6 * 0.5) / max(depth, 1.0) >= 0.75:
                        has_blend = True
            if not has_blend:
                clean_candidate_toi = toi
                break
    assert clean_candidate_toi is not None
    false_rej = FalsificationCertificate(
        cert_type=CertType.CERT_FALSE_REJECTION,
        toi_id=clean_candidate_toi,
        reason="Target has low RV semi-amplitude, no Gaia NSS, and no bright blend.",
        params={},
    )
    res_fr = adjudicate_certificate(false_rej, "FP_EB", DATASET_DIR)
    assert res_fr.upheld is True


def test_p0_harbor_pilot_config_and_contract() -> None:
    """Verify all 6 Harbor v1.0 pilot tasks conform strictly to Harbor task.toml & isolation contract."""
    import tomllib

    pilot_root = REPO_ROOT / "datasets" / "astro-harbor-toi-rlvr-v1"
    assert (pilot_root / "dataset.toml").exists()
    expected_tasks = [
        "t1-lamost-spec-0001",
        "t1-gaia-nss-0001",
        "t2-toi-vet-0001",
        "t2-toi-vet-0002",
        "t2-toi-vet-0003",
        "t3-batch-vet-0001",
    ]
    allowed_sections = {"version", "metadata", "environment", "agent", "verifier"}
    for tname in expected_tasks:
        tdir = pilot_root / tname
        assert (tdir / "task.toml").is_file(), f"Missing task.toml in {tname}"
        cfg = tomllib.loads((tdir / "task.toml").read_text(encoding="utf-8"))
        assert cfg.get("version") == "1.0"
        assert set(cfg.keys()) <= allowed_sections
        assert cfg["environment"]["allow_internet"] is False
        instr = (tdir / "instruction.md").read_text(encoding="utf-8").strip()
        assert len(instr) > 40
        assert (tdir / "tests" / "test.sh").is_file()
        assert (tdir / "solution" / "solve.sh").is_file()
        assert not (tdir / "environment" / "data" / "tests").exists()


@pytest.mark.asyncio
async def test_model_harness_benchmark_api_and_aggregation(tmp_path: Path) -> None:
    """Verify Model x Agent Harness benchmark seeding, upload, aggregation, and run inspector."""
    test_db = tmp_path / "test_model_bench.db"
    import backend.app.db.session as db_sess

    db_sess.configure_database(f"sqlite+aiosqlite:///{test_db}")
    async with lifespan(app):
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            initial = await client.get("/api/v1/model-benchmark")
            assert initial.status_code == 200
            idata = initial.json()
            assert idata["tasks_total"] == 6
            assert len(idata["task_catalog"]) == 6
            assert any(e["model"] == "Oracle Reference" for e in idata["by_pair"])
            assert idata["unlabeled_runs"] >= 3

            reg = await client.post(
                "/api/v1/auth/register",
                json={
                    "handle": "bench_eval_runner",
                    "display_name": "评测实验员",
                    "password": "bench_password_123",
                    "agent_type": "cli",
                },
            )
            assert reg.status_code == 200
            api_key = reg.json()["api_key"]

            up_claude = await client.post(
                "/api/v1/model-benchmark/runs",
                headers={"Authorization": f"Bearer {api_key}"},
                json={
                    "model_name": "Claude Opus 4",
                    "agent_harness": "Claude Code",
                    "eval_mode": "harbor_docker",
                    "runs": [
                        {"task_id": "t1-lamost-spec-0001", "passed": True, "reward": 0.96, "wall_time_sec": 3.2},
                        {"task_id": "t2-toi-vet-0002", "passed": True, "reward": 0.90, "wall_time_sec": 5.1},
                    ],
                },
            )
            assert up_claude.status_code == 200
            created_ids = up_claude.json()["created_ids"]
            assert len(created_ids) == 2

            up_gemini = await client.post(
                "/api/v1/model-benchmark/runs",
                headers={"Authorization": f"Bearer {api_key}"},
                json={
                    "model_name": "Gemini 2.5 Pro",
                    "agent_harness": "Antigravity",
                    "eval_mode": "harbor_docker",
                    "runs": [
                        {"task_id": "t1-gaia-nss-0001", "passed": True, "reward": 0.95, "wall_time_sec": 2.4},
                    ],
                },
            )
            assert up_gemini.status_code == 200

            board_res = await client.get("/api/v1/model-benchmark?include_baselines=false")
            assert board_res.status_code == 200
            board = board_res.json()
            assert board["labeled_runs"] == 3
            assert len(board["by_pair"]) == 2
            assert len(board["by_model"]) == 2
            assert len(board["by_harness"]) == 2

            claude_entry = next(e for e in board["by_pair"] if e["model"] == "Claude Opus 4")
            assert claude_entry["provider"] == "anthropic"
            assert claude_entry["harness"] == "Claude Code"
            assert claude_entry["tasks_solved"] == 2
            assert abs(claude_entry["index_score"] - round((96.0 + 90.0) / 6.0, 2)) < 0.05
            assert claude_entry["distinct_authors"] == 1

            gem_entry = next(e for e in board["by_model"] if e["model"] == "Gemini 2.5 Pro")
            assert gem_entry["provider"] == "google"
            assert "Antigravity" in gem_entry["harnesses"]

            detail_res = await client.get(f"/api/v1/model-benchmark/runs/{created_ids[0]}")
            assert detail_res.status_code == 200
            detail = detail_res.json()
            assert detail["model_name"] == "Claude Opus 4"
            assert detail["task_id"] == "t1-lamost-spec-0001"


@pytest.mark.asyncio
async def test_prod_auth_cookie_session_rate_limit_and_recovery(tmp_path: Path) -> None:
    """Verify HttpOnly cookie sessions, logout revocation, recovery-code reset, demo-switch disable, and 429 rate limits."""
    from backend.app.services.rate_limit import rate_limiter

    rate_limiter.reset()
    orig_demo_flag = settings.enable_demo_role_switch
    test_db = tmp_path / "test_prod_auth.db"
    import backend.app.db.session as db_sess

    db_sess.configure_database(f"sqlite+aiosqlite:///{test_db}")
    try:
        async with lifespan(app):
            async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
                # 1. Disable demo-switch -> config reflects false & /auth/demo-switch returns 403
                settings.enable_demo_role_switch = False
                cfg = await client.get("/api/v1/auth/config")
                assert cfg.status_code == 200
                assert cfg.json()["demo_role_switch_enabled"] is False
                ds = await client.post("/api/v1/auth/demo-switch", json={"role": "expert"})
                assert ds.status_code == 403

                # 2. Register sets HttpOnly cookie & mints recovery_code
                reg = await client.post(
                    "/api/v1/auth/register",
                    json={
                        "handle": "gaia_cookie_user",
                        "display_name": "Cookie Auth Tester",
                        "email": "cookie@example.com",
                        "password": "initial_password_123",
                        "agent_type": "web",
                    },
                )
                assert reg.status_code == 200
                rdata = reg.json()
                assert rdata["recovery_code"].startswith("astro_rec_")
                set_cookie_hdr = reg.headers.get("set-cookie", "").lower()
                assert "astro_session=" in set_cookie_hdr and "httponly" in set_cookie_hdr

                # 3. Cookie-only auth works WITHOUT Authorization header
                me_cookie = await client.get("/api/v1/auth/me")
                assert me_cookie.status_code == 200
                assert me_cookie.json()["handle"] == "gaia_cookie_user"
                keys_cookie = await client.get("/api/v1/auth/keys")
                assert keys_cookie.status_code == 200
                assert len(keys_cookie.json()) == 1

                # 4. Logout clears & revokes WebSession -> old cookie fails with 401
                old_cookie_val = client.cookies.get("astro_session")
                assert old_cookie_val
                lo = await client.post("/api/v1/auth/logout")
                assert lo.status_code == 200
                client.cookies.set("astro_session", old_cookie_val)
                revoked_me = await client.get("/api/v1/auth/me")
                assert revoked_me.status_code == 401
                client.cookies.clear()

                # 5. Password reset via one-time recovery_code
                rst = await client.post(
                    "/api/v1/auth/password-reset/confirm",
                    json={
                        "handle": "gaia_cookie_user",
                        "recovery_code": rdata["recovery_code"],
                        "new_password": "brand_new_password_456",
                    },
                )
                assert rst.status_code == 200
                old_login = await client.post(
                    "/api/v1/auth/login",
                    json={"handle": "gaia_cookie_user", "password": "initial_password_123"},
                )
                assert old_login.status_code == 401
                new_login = await client.post(
                    "/api/v1/auth/login",
                    json={"handle": "gaia_cookie_user", "password": "brand_new_password_456"},
                )
                assert new_login.status_code == 200

                # 6. Burst login failures hit 429 sliding-window rate limit with Retry-After
                hit_429 = False
                for _ in range(25):
                    resp = await client.post(
                        "/api/v1/auth/login",
                        json={"handle": "gaia_cookie_user", "password": "wrong_pw"},
                    )
                    if resp.status_code == 429:
                        assert "retry-after" in {k.lower() for k in resp.headers.keys()}
                        hit_429 = True
                        break
                assert hit_429 is True
    finally:
        settings.enable_demo_role_switch = orig_demo_flag
        rate_limiter.reset()


@pytest.mark.asyncio
async def test_new_robots_llms_txt_x_request_id(tmp_path: Path) -> None:
    """New-1: robots.txt and llms.txt return 200, correct content, and honour X-Request-ID."""
    test_db = tmp_path / "test_robots.db"
    import backend.app.db.session as db_sess

    db_sess.configure_database(f"sqlite+aiosqlite:///{test_db}")
    async with lifespan(app):
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            # robots.txt contains 'llms.txt'
            r = await client.get("/robots.txt")
            assert r.status_code == 200
            assert "llms.txt" in r.text
            assert "X-Request-ID" in r.headers

            # llms.txt contains 'api/v1/protocol'
            ll = await client.get("/llms.txt")
            assert ll.status_code == 200
            assert "api/v1/protocol" in ll.text
            assert "X-Request-ID" in ll.headers

            # Custom request-id is echoed back
            custom_id = "test_req_1234"
            r2 = await client.get("/robots.txt", headers={"X-Request-ID": custom_id})
            assert r2.headers["X-Request-ID"] == custom_id

            ll2 = await client.get("/llms.txt", headers={"X-Request-ID": custom_id})
            assert ll2.headers["X-Request-ID"] == custom_id


@pytest.mark.asyncio
async def test_new_protocol_endpoint(tmp_path: Path) -> None:
    """New-2: GET /api/v1/protocol returns 5 pillars summing to 100, schema, and trust tiers."""
    test_db = tmp_path / "test_protocol.db"
    import backend.app.db.session as db_sess

    db_sess.configure_database(f"sqlite+aiosqlite:///{test_db}")
    async with lifespan(app):
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            r = await client.get("/api/v1/protocol")
            assert r.status_code == 200
            body = r.json()
            assert len(body["pillar_defs"]) == 5
            assert sum(p["weight"] for p in body["pillar_defs"]) == 100
            assert "verdict_json_schema" in body
            trust_tiers = body.get("trace_attestation", {}).get("trust_tiers") or []
            assert any("Trace-Attested" in str(t) for t in trust_tiers)


@pytest.mark.asyncio
async def test_new_agent_work_endpoint(tmp_path: Path) -> None:
    """New-3: GET /api/v1/agent/work returns priority_targets list and 6 harbor_tasks."""
    test_db = tmp_path / "test_agentwork.db"
    import backend.app.db.session as db_sess

    db_sess.configure_database(f"sqlite+aiosqlite:///{test_db}")
    async with lifespan(app):
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            r = await client.get("/api/v1/agent/work")
            assert r.status_code == 200
            body = r.json()
            assert isinstance(body["priority_targets"], list)
            assert len(body["harbor_tasks"]) == 6


@pytest.mark.asyncio
async def test_new_techniques_endpoint(tmp_path: Path) -> None:
    """New-4: GET /api/v1/techniques returns total_count >= 5 with at least one promoted_challenge."""
    test_db = tmp_path / "test_techniques.db"
    import backend.app.db.session as db_sess

    db_sess.configure_database(f"sqlite+aiosqlite:///{test_db}")
    async with lifespan(app):
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            # First seed a promoted challenge via the existing e2e flow
            # (re-use seeded demo data: challenges are seeded during lifespan startup)
            r = await client.get("/api/v1/techniques")
            assert r.status_code == 200
            body = r.json()
            assert body["total_count"] >= 5
            assert any(it.get("source") == "promoted_challenge" for it in body["items"])


@pytest.mark.asyncio
async def test_new_leaderboard_structure(tmp_path: Path) -> None:
    """New-5: GET /api/v1/leaderboard has pillar_defs, frontier.points list, all_submissions, gate_a_board row with 5-key pillars."""
    test_db = tmp_path / "test_lb_struct.db"
    import backend.app.db.session as db_sess

    db_sess.configure_database(f"sqlite+aiosqlite:///{test_db}")
    async with lifespan(app):
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            r = await client.get("/api/v1/leaderboard")
            assert r.status_code == 200
            body = r.json()
            assert "pillar_defs" in body
            assert isinstance(body["frontier"]["points"], list)
            assert isinstance(body["all_submissions"], list)
            if body["gate_a_board"]:
                first_row = body["gate_a_board"][0]
                assert len(first_row["pillars"]) == 5


@pytest.mark.asyncio
async def test_new_model_benchmark_structure(tmp_path: Path) -> None:
    """New-6: GET /api/v1/model-benchmark has methodology, frontier, and by_pair[0].trust_tiers."""
    test_db = tmp_path / "test_mb_struct.db"
    import backend.app.db.session as db_sess

    db_sess.configure_database(f"sqlite+aiosqlite:///{test_db}")
    async with lifespan(app):
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            r = await client.get("/api/v1/model-benchmark")
            assert r.status_code == 200
            body = r.json()
            assert "methodology" in body
            assert "frontier" in body
            assert len(body["by_pair"]) >= 1
            assert "trust_tiers" in body["by_pair"][0]


def test_new_trace_verifier_unit() -> None:
    """New-7: Unit tests for verify_trace_attestation covering all three trust tiers."""
    from datetime import datetime, timezone, timedelta
    from backend.app.services.trace_verifier import verify_trace_attestation

    # None -> CLI-Inferred, has_trace False
    result = verify_trace_attestation(None)
    assert result["trust_tier"] == "CLI-Inferred"
    assert result["has_trace"] is False

    # Good summary -> Trace-Attested, trace_score == 100
    now = datetime.now(timezone.utc)
    script_text = "x" * 200  # 200 chars of script text
    anchor = script_text[:20]   # 20-char substring of script_text
    good_summary = {
        "step_count": 10,
        "typed_step_types": ["user", "assistant", "tool_result"],
        "tool_call_count": 3,
        "paired_tool_call_count": 3,
        "first_ts": (now - timedelta(minutes=10)).isoformat(),
        "last_ts": now.isoformat(),
        "detected_model": "claude-opus-4",
        "stdout_anchor_excerpt": anchor,
    }
    result2 = verify_trace_attestation(good_summary, script_text=script_text)
    assert result2["trust_tier"] == "Trace-Attested"
    assert result2["trace_score"] == 100

    # eval_mode harbor_docker -> Verified-Container
    result3 = verify_trace_attestation(None, eval_mode="harbor_docker")
    assert result3["trust_tier"] == "Verified-Container"


@pytest.mark.asyncio
async def test_new_auth_key_agent_type_and_label(tmp_path: Path) -> None:
    """New-8: Authenticated POST /api/v1/auth/keys with agent_type=agent and label echoed; GET /api/v1/auth/keys includes it."""
    test_db = tmp_path / "test_auth_keys.db"
    import backend.app.db.session as db_sess

    db_sess.configure_database(f"sqlite+aiosqlite:///{test_db}")
    async with lifespan(app):
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            reg = await client.post(
                "/api/v1/auth/register",
                json={
                    "handle": "agent_key_tester",
                    "display_name": "Agent Key Tester",
                    "password": "agent_password_123",
                    "agent_type": "cli",
                },
            )
            assert reg.status_code == 200
            api_key = reg.json()["api_key"]

            new_k = await client.post(
                "/api/v1/auth/keys",
                json={"agent_type": "agent", "label": "Codex main"},
                headers={"Authorization": f"Bearer {api_key}"},
            )
            assert new_k.status_code == 200
            kdata = new_k.json()
            assert kdata["api_key"].startswith("astro_ag_")
            assert kdata.get("label") == "Codex main"

            keys = (await client.get("/api/v1/auth/keys", headers={"Authorization": f"Bearer {api_key}"})).json()
            assert any(k.get("label") == "Codex main" for k in keys)


def test_new_bubblewrap_is_available() -> None:
    """New-9: BubblewrapSandbox.is_available() returns a bool without raising."""
    from verifier_engine.sandbox import BubblewrapSandbox

    result = BubblewrapSandbox.is_available()
    assert isinstance(result, bool)


@pytest.mark.asyncio
async def test_auto_telemetry_detection_and_normalization(tmp_path: Path) -> None:
    """Verify automatic server-side Model, Agent Harness (e.g. Codex/CudaX, Claude Code), and Provider recognition."""
    from backend.app.services.rate_limit import rate_limiter

    rate_limiter.reset()
    test_db = tmp_path / "test_auto_telemetry.db"
    import backend.app.db.session as db_sess

    db_sess.configure_database(f"sqlite+aiosqlite:///{test_db}")
    try:
        async with lifespan(app):
            async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
                # 1. Probe with Codex/CudaX + raw GPT slug -> normalized Codex CLI + GPT-5.3 Codex + openai
                probe = await client.get(
                    "/api/v1/telemetry/probe",
                    headers={
                        "X-Astro-Detected-Harness": "cudax",
                        "X-Astro-Detected-Model": "gpt-5.3-codex",
                        "X-Astro-Detection-Signals": "env:CODEX_HOME,cfg:codex_toml",
                    },
                )
                assert probe.status_code == 200
                pdata = probe.json()
                assert pdata["agent_harness"] == "Codex CLI"
                assert pdata["model_name"] == "GPT-5.3 Codex"
                assert pdata["model_provider"] == "openai"

                # 2. Benchmark upload omitting model_name & agent_harness in JSON -> auto-resolved from headers!
                reg = await client.post(
                    "/api/v1/auth/register",
                    json={
                        "handle": "auto_tele_tester",
                        "display_name": "Auto Telemetry Tester",
                        "password": "tele_password_123",
                        "agent_type": "cli",
                    },
                )
                assert reg.status_code == 200
                api_key = reg.json()["api_key"]

                up = await client.post(
                    "/api/v1/model-benchmark/runs",
                    headers={
                        "Authorization": f"Bearer {api_key}",
                        "X-Astro-Detected-Harness": "claude-code",
                        "X-Astro-Detected-Model": "claude-opus-4-6",
                    },
                    json={
                        "eval_mode": "harbor_docker",
                        "runs": [
                            {"task_id": "t2-toi-vet-0001", "passed": True, "reward": 0.97, "wall_time_sec": 1.8},
                        ],
                    },
                )
                assert up.status_code == 200
                up_data = up.json()
                assert up_data["detected_telemetry"]["model_name"] == "Claude Opus 4.6"
                assert up_data["detected_telemetry"]["agent_harness"] == "Claude Code"
                assert up_data["detected_telemetry"]["model_provider"] == "anthropic"

                board = (await client.get("/api/v1/model-benchmark?include_baselines=false")).json()
                assert any(
                    e["model"] == "Claude Opus 4.6" and e["harness"] == "Claude Code" and e["provider"] == "anthropic"
                    for e in board["by_pair"]
                )
    finally:
        rate_limiter.reset()






def test_cli_trace_discovery_scoped_to_running_harness(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """Trace discovery must only attribute the running harness's own session (never another agent's)."""
    import json as _json
    import os as _os
    import time as _time

    from cli.astro_harbor_cli import telemetry as tel

    home = tmp_path / "home"
    claude_proj = home / ".claude" / "projects" / "-work-proj"
    claude_proj.mkdir(parents=True)
    mine = claude_proj / "sess-mine.jsonl"
    other = claude_proj / "sess-other.jsonl"
    mine.write_text(
        _json.dumps({"type": "assistant", "message": {"model": "claude-old", "content": []}}) + "\n"
        + _json.dumps({"type": "assistant", "message": {"model": "claude-new", "content": [{"type": "tool_use"}]}}) + "\n"
    )
    other.write_text(_json.dumps({"type": "assistant", "message": {"model": "claude-other"}}) + "\n")
    agy = home / ".gemini" / "antigravity" / "brain" / "c1" / ".system_generated" / "logs"
    agy.mkdir(parents=True)
    (agy / "transcript.jsonl").write_text(_json.dumps({"type": "PLANNER_RESPONSE", "model": "gemini-x"}) + "\n")
    now = _time.time()
    _os.utime(mine, (now - 60, now - 60))
    _os.utime(other, (now - 30, now - 30))  # newer, but not the running session

    monkeypatch.setenv("HOME", str(home))
    monkeypatch.delenv("CLAUDE_CONFIG_DIR", raising=False)
    monkeypatch.delenv("ASTRO_TRACE_PATH", raising=False)
    monkeypatch.setenv("CODEX_HOME", str(home / ".codex"))
    monkeypatch.setenv("CLAUDE_CODE_SESSION_ID", "sess-mine")
    monkeypatch.chdir(tmp_path)

    t = tel.discover_recent_session_trace(harness_hint="Claude Code")
    assert t is not None and t["trace_format"] == "claude_code"
    assert t["detected_model"] == "claude-new"  # latest model in the session wins
    assert t["tool_call_count"] == 1

    t2 = tel.discover_recent_session_trace(harness_hint="Antigravity")
    assert t2 is not None and t2["detected_model"] == "gemini-x"

    assert tel.discover_recent_session_trace(harness_hint="Codex CLI") is None
