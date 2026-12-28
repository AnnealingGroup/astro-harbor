"""Idempotent startup seed loading demo accounts, TOI targets, TOI-3793.01 benchmark, and open challenge."""

from __future__ import annotations

import hashlib
import hmac
import json
import secrets
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pandas as pd
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from backend.app.config import settings
from backend.app.db.models import (
    ApiKey,
    CreditLedger,
    ModelEvalRun,
    ObservatorySlot,
    PeerChallenge,
    Submission,
    Task,
    ToiTarget,
    User,
    VerificationRun,
    WeeklyBatch,
)
from backend.app.services.model_benchmark import HARBOR_PILOT_TASKS, HARBOR_SUITE_ID, TASK_TIER_MAP, infer_provider
from backend.app.services.storage import LocalArtifactStore


def hash_api_key(raw_key: str) -> str:
    return hashlib.sha256(raw_key.encode("utf-8")).hexdigest()


def hash_password(raw_password: str) -> str:
    salt = secrets.token_hex(16)
    digest = hashlib.pbkdf2_hmac("sha256", raw_password.encode("utf-8"), salt.encode("utf-8"), 120_000).hex()
    return f"pbkdf2_sha256${salt}${digest}"


def verify_password(raw_password: str, stored_hash: str | None) -> bool:
    if not stored_hash or "$" not in stored_hash:
        return False
    parts = stored_hash.split("$")
    if len(parts) != 3 or parts[0] != "pbkdf2_sha256":
        return False
    _, salt, expected = parts
    digest = hashlib.pbkdf2_hmac("sha256", raw_password.encode("utf-8"), salt.encode("utf-8"), 120_000).hex()
    return hmac.compare_digest(digest, expected)


async def seed_model_benchmark_baselines(session: AsyncSession) -> None:
    """Idempotently populate deterministic Harbor v1.0 reference baselines."""
    existing = await session.scalar(select(ModelEvalRun.id).limit(1))
    if existing is not None:
        return

    expert_user = await session.scalar(select(User).where(User.handle == "naoc_expert"))
    if expert_user is None:
        expert_user = await session.scalar(select(User).order_by(User.id).limit(1))
    if expert_user is None:
        return

    oracle_rows = [
        ("t1-lamost-spec-0001", True, 0.9681, None, 1.0, None, 1.42),
        ("t1-gaia-nss-0001", True, 0.9798, None, 1.0, None, 1.18),
        ("t2-toi-vet-0001", True, 0.9907, None, 1.0, None, 1.64),
        ("t2-toi-vet-0002", True, 0.9991, None, 1.0, None, 1.55),
        ("t2-toi-vet-0003", True, 0.9960, None, 1.0, None, 1.59),
        ("t3-batch-vet-0001", True, 0.9914, 1.0, 1.0, 0.17, 3.85),
    ]
    for tid, passed, reward, f1, trap, mae, wall in oracle_rows:
        session.add(
            ModelEvalRun(
                user_id=expert_user.id,
                suite_id=HARBOR_SUITE_ID,
                task_id=tid,
                tier=TASK_TIER_MAP[tid],
                model_name="Oracle Reference",
                agent_harness="Harbor Docker (Python)",
                model_provider="reference",
                passed=passed,
                reward=reward,
                score_100=round(reward * 100.0, 2),
                l1_class_f1=f1,
                l1_trap_rejection_rate=trap,
                l1_rv_amp_mae_kms=mae,
                wall_time_sec=wall,
                is_reference_baseline=True,
                eval_mode="harbor_docker",
                verifier_flags_json=[],
                reward_detail_json={"reward": reward, "passed": 1 if passed else 0, "source": "validate_harbor_pilot"},
                script_snippet="# Deterministic reference oracle verified under --network none Docker isolation",
            )
        )

    # Verified DuckDB parity baseline (T3 SQL probe parity + T1/T2 shared reference)
    session.add(
        ModelEvalRun(
            user_id=expert_user.id,
            suite_id=HARBOR_SUITE_ID,
            task_id="t3-batch-vet-0001",
            tier="T3",
            model_name="Oracle Reference (DuckDB)",
            agent_harness="Harbor Docker (DuckDB)",
            model_provider="reference",
            passed=True,
            reward=0.9914,
            score_100=99.14,
            l1_class_f1=1.0,
            l1_trap_rejection_rate=1.0,
            l1_rv_amp_mae_kms=0.17,
            wall_time_sec=4.05,
            is_reference_baseline=True,
            eval_mode="harbor_docker",
            verifier_flags_json=[],
            reward_detail_json={"reward": 0.9914, "passed": 1, "duckdb_probe": "allowed", "l0_repro": 1.0},
            script_snippet="import duckdb\n_ = duckdb.sql('SELECT 1').fetchone()\n# Full Tier 3 blind verification",
        )
    )

    heuristic_rows = [
        ("t1-lamost-spec-0001", False, 0.4100, None, 0.0, None, 0.95),
        ("t1-gaia-nss-0001", True, 0.8250, None, 0.85, None, 0.82),
        ("t2-toi-vet-0001", True, 0.8640, None, 0.90, None, 1.12),
        ("t2-toi-vet-0002", False, 0.3850, None, 0.0, None, 1.08),
        ("t2-toi-vet-0003", True, 0.8420, None, 0.88, None, 1.15),
        ("t3-batch-vet-0001", False, 0.6210, 0.64, 0.50, 2.45, 2.30),
    ]
    for tid, passed, reward, f1, trap, mae, wall in heuristic_rows:
        session.add(
            ModelEvalRun(
                user_id=expert_user.id,
                suite_id=HARBOR_SUITE_ID,
                task_id=tid,
                tier=TASK_TIER_MAP[tid],
                model_name="Heuristic Vetter v1",
                agent_harness="AstroHarbor Sandbox",
                model_provider="reference",
                passed=passed,
                reward=reward,
                score_100=round(reward * 100.0, 2),
                l1_class_f1=f1,
                l1_trap_rejection_rate=trap,
                l1_rv_amp_mae_kms=mae,
                wall_time_sec=wall,
                is_reference_baseline=True,
                eval_mode="gate_a_sandbox",
                verifier_flags_json=[] if passed else ["MISSED_TRAPS"],
                reward_detail_json={"reward": reward, "passed": 1 if passed else 0, "baseline": "simple_threshold"},
                script_snippet="# Simple threshold baseline without low-SNR filtering or centroid dilution check",
            )
        )

    for tmeta in HARBOR_PILOT_TASKS:
        session.add(
            ModelEvalRun(
                user_id=expert_user.id,
                suite_id=HARBOR_SUITE_ID,
                task_id=tmeta["task_id"],
                tier=tmeta["tier"],
                model_name="NOP Baseline",
                agent_harness="Harbor Docker",
                model_provider="reference",
                passed=False,
                reward=0.0,
                score_100=0.0,
                l1_class_f1=0.0 if tmeta["tier"] == "T3" else None,
                l1_trap_rejection_rate=0.0,
                l1_rv_amp_mae_kms=None,
                wall_time_sec=0.35,
                is_reference_baseline=True,
                eval_mode="harbor_docker",
                verifier_flags_json=["EMPTY_SUBMISSION"],
                reward_detail_json={"reward": 0.0, "passed": 0, "error": "Empty workspace"},
                script_snippet="# Empty workspace NOP baseline",
            )
        )
    await session.commit()


async def seed_bench_v3_task(session: AsyncSession) -> None:
    """Idempotently register the astro-triage-bench v3 two-stage competition task."""
    existing = await session.scalar(select(Task).where(Task.slug == "astro-triage-bench-v3"))
    if existing is not None:
        return
    session.add(
        Task(
            slug="astro-triage-bench-v3",
            title="Astro Triage Bench v3 · 双赛道两阶段盲测（exoplanet-triage / compact-object-triage）",
            harbor_toml_json={
                "schema_version": "1.4",
                "competition": "astro-triage-bench-v3",
                "verifier": "verifier_engine/bench_v3.py",
                "sandbox": "libseccomp + uid/gid 65534 + python -I -B (110s per stage call)",
                "tracks": {
                    "exoplanet-triage": {
                        "label": "Track A · exoplanet-triage",
                        "top_k": 12,
                        "physics_key": "radius_rearth",
                        "weights": {"rank": 0.55, "physics": 0.25, "calibration": 0.20},
                    },
                    "compact-object-triage": {
                        "label": "Track B · compact-object-triage",
                        "top_k": 5,
                        "physics_key": "fm_msun",
                        "weights": {"rank": 0.70, "physics": 0.10, "calibration": 0.20},
                    },
                },
                "entrypoint": "predict.py",
                "cli_contract": [
                    "--stage scout --input-dir DIR --budget-hours FLOAT --output-file FILE",
                    "--stage final --input-dir DIR --followup-file JSON --output-file FILE",
                ],
                "budget_hours": 4.0,
            },
            data_version_sha256="astro-triage-internal-AB-1a43a0c8a797",
            is_active=True,
        )
    )
    await session.commit()


async def seed_initial_data(session: AsyncSession) -> None:
    existing_task = await session.scalar(select(Task).where(Task.slug == "gaia-toi-vetting-v1"))
    if existing_task is not None:
        # Backfill password_hash on seeded demo accounts if upgrading an older DB
        demo_handles = ["demo_explorer", "demo_skeptic", "naoc_expert", "nova_agent"]
        demo_rows = (await session.execute(select(User).where(User.handle.in_(demo_handles)))).scalars().all()
        changed = False
        for row in demo_rows:
            if not row.password_hash:
                row.password_hash = hash_password("demo1234")
                changed = True
        if changed:
            await session.commit()
        await seed_bench_v3_task(session)
        await seed_model_benchmark_baselines(session)
        return

    ds_dir = settings.dataset_dir
    pub_dir = ds_dir / "public"
    if not (pub_dir / "toi_catalog_batch_01.parquet").exists():
        from data_registry.build_demo_dataset import build_dataset

        build_dataset(ds_dir.parent, seed=42)

    # 1. Demo Users (contestant, skeptic, expert)
    demo_pw = hash_password("demo1234")
    u_contestant = User(
        handle="demo_explorer",
        display_name="林栖（天文爱好者 + Agent）",
        password_hash=demo_pw,
        role="contestant",
        hidden_trust_alpha=6.0,
        hidden_trust_beta=1.0,
        gate_a_certified=True,
        public_score=840.0,
        skeptic_score=40.0,
    )
    u_skeptic = User(
        handle="demo_skeptic",
        display_name="沈星（猎假侦探）",
        password_hash=demo_pw,
        role="skeptic",
        hidden_trust_alpha=8.0,
        hidden_trust_beta=1.0,
        gate_a_certified=True,
        public_score=760.0,
        skeptic_score=320.0,
    )
    u_expert = User(
        handle="naoc_expert",
        display_name="张研究员（兴隆台值班专家）",
        password_hash=demo_pw,
        role="expert",
        hidden_trust_alpha=15.0,
        hidden_trust_beta=1.0,
        gate_a_certified=True,
        public_score=1200.0,
        skeptic_score=180.0,
    )
    u_alt = User(
        handle="nova_agent",
        display_name="Nova-42（自动化智能体）",
        password_hash=demo_pw,
        role="contestant",
        hidden_trust_alpha=3.0,
        hidden_trust_beta=2.0,
        gate_a_certified=True,
        public_score=620.0,
        skeptic_score=0.0,
    )
    session.add_all([u_contestant, u_skeptic, u_expert, u_alt])
    await session.flush()

    for user, raw_token, agent_type in [
        (u_contestant, "astro_demo_contestant_key", "openclaw"),
        (u_skeptic, "astro_demo_skeptic_key", "codex"),
        (u_expert, "astro_demo_expert_key", "cli"),
        (u_alt, "astro_demo_nova_key", "openclaw"),
    ]:
        session.add(
            ApiKey(
                user_id=user.id,
                key_hash=hash_api_key(raw_token),
                key_prefix=raw_token[:16],
                agent_type=agent_type,
            )
        )

    # 2. Task & Weekly Batch
    task = Task(
        slug="gaia-toi-vetting-v1",
        title="《Gaia.AI 寻找新行星》— TESS 5,322 颗疑似系外行星多源甄别与实拍验证",
        harbor_toml_json={"id": "gaia-toi-vetting-v1", "mode": "artifact", "l1_pass_threshold": 0.75},
        data_version_sha256="1.0.0-demo",
        is_active=True,
    )
    session.add(task)
    await session.flush()

    now = datetime.now(timezone.utc)
    batch = WeeklyBatch(
        task_id=task.id,
        batch_code="week_01",
        title="第 1 周候选目标包（含 TOI-3793.01 示范标杆与 19 颗待甄别目标）",
        release_at=now - timedelta(days=1),
        challenge_close_at=now + timedelta(days=2),
        target_count=20,
    )
    session.add(batch)
    await session.flush()

    # 3. Load 20 TOI Targets
    cat_df = pd.read_parquet(pub_dir / "toi_catalog_batch_01.parquet")
    for _, row in cat_df.iterrows():
        tid = str(row["toi_id"])
        status = "UNCLAIMED"
        if tid == "TOI-3793.01":
            status = "CROSS_CONFIRMED"
        elif tid in {"TOI-4108.01", "TOI-4101.01"}:
            status = "CHALLENGE_WINDOW"
        elif tid == "TOI-4102.01":
            status = "EXPERT_APPROVED"
        session.add(
            ToiTarget(
                toi_id=tid,
                gaia_dr4_source_id=str(row["gaia_dr4_source_id"]),
                batch_id=batch.id,
                ra_deg=float(row["ra_deg"]),
                dec_deg=float(row["dec_deg"]),
                tess_period_days=float(row["tess_period_days"]),
                tess_t0_bjd=float(row["tess_t0_bjd"]),
                tess_depth_ppm=float(row["tess_depth_ppm"]),
                tmag=float(row["tmag"]),
                gaia_gmag=float(row["gaia_gmag"]),
                exofop_spec_count=int(row["exofop_spec_count"]),
                lamost_n_nights=int(row["lamost_n_nights"]),
                available_sources=json.loads(str(row["available_sources"])),
                is_demo_benchmark=bool(row["is_demo_benchmark"]),
                status=status,
            )
        )

    # 4. Seed Xinglong 36 stars / 44 windows
    xl_df = pd.read_parquet(pub_dir / "xinglong_schedule_week01.parquet")
    for _, xrow in xl_df.iterrows():
        session.add(
            ObservatorySlot(
                slot_id=str(xrow["slot_id"]),
                toi_id=str(xrow["toi_id"]),
                gaia_dr4_source_id=str(xrow["gaia_dr4_source_id"]),
                observatory=str(xrow["observatory"]),
                ra_deg=float(xrow["ra_deg"]),
                dec_deg=float(xrow["dec_deg"]),
                window_start_utc=str(xrow["window_start_utc"]),
                window_end_utc=str(xrow["window_end_utc"]),
                max_alt_deg=float(xrow["max_alt_deg"]),
                min_airmass=float(xrow["min_airmass"]),
                sun_alt_deg=float(xrow["sun_alt_deg"]),
                transit_phase_hint=str(xrow["transit_phase_hint"]),
                obs_status="AVAILABLE",
            )
        )

    # 5. Seed initial verified submission on TOI-3793.01 + 2 open 72h challengeable candidates
    store = LocalArtifactStore(settings.artifacts_dir)
    oracle_src = Path(__file__).resolve().parents[3] / "tasks" / "gaia-toi-vetting-v1" / "solution" / "oracle_reproduce.py"
    oracle_bytes = oracle_src.read_bytes() if oracle_src.exists() else b"# oracle\n"
    script_path = store.save_bytes("seed/oracle_reproduce.py", oracle_bytes)

    sub_3793 = Submission(
        task_id=task.id,
        batch_id=batch.id,
        user_id=u_contestant.id,
        track="gate_b",
        submission_type="PRIMARY",
        target_ids_json=["TOI-3793.01"],
        verdict_json={
            "identity": {"task_id": "gaia-toi-vetting-v1", "batch_id": "week_01", "data_version_sha256": "1.0.0-demo", "submitter_type": "human_plus_agent"},
            "denominator": {"n_input": 1, "n_valid": 1, "n_inconclusive": 0, "n_planet_candidate": 0, "n_false_positive": 1},
            "items": [
                {
                    "target_id": "TOI-3793.01",
                    "gaia_dr4_source_id": "4660123456789012345",
                    "verdict": "FP_EB",
                    "confidence": 0.96,
                    "measurements": {
                        "tess_period_days": 4.215,
                        "tess_odd_even_diff_ppm": 185.0,
                        "gaia_rv_semi_amp_kms": 28.4,
                        "gaia_rv_n_epochs": 17,
                        "lamost_delta_rv_kms": 54.2,
                        "lamost_n_nights": 21,
                        "neighbor_blend_risk": 0.04,
                    },
                    "evidence": {
                        "rejection_or_support_reason": "Gaia DR4 17次径向速度测量呈现 K≈28.4 km/s 大幅周期性摆动（对应伴星质量远超行星上限），LAMOST DR11 21夜光谱独立复现 ΔRV≈54 km/s，确认为恒星食双星假阳性。",
                        "data_sources_used": ["TESS", "Gaia_DR4", "LAMOST_DR11"],
                        "diagnostic_plot_relpath": None,
                    },
                }
            ],
            "provenance": {"script_sha256": hashlib.sha256(oracle_bytes).hexdigest(), "random_seed": 42},
        },
        script_uri=str(script_path),
        stake_amount=100.0,
        status="CROSS_CONFIRMED",
        public_reward=0.98,
    )
    # Intentionally flawed submission on TOI-4108.01 (missed 4.2" bright neighbor!) for Peer Attack live demo
    sub_4108_flawed = Submission(
        task_id=task.id,
        batch_id=batch.id,
        user_id=u_alt.id,
        track="gate_b",
        submission_type="PRIMARY",
        target_ids_json=["TOI-4108.01"],
        verdict_json={
            "identity": {"task_id": "gaia-toi-vetting-v1", "batch_id": "week_01", "data_version_sha256": "1.0.0-demo", "submitter_type": "automated_agent"},
            "denominator": {"n_input": 1, "n_valid": 1, "n_inconclusive": 0, "n_planet_candidate": 1, "n_false_positive": 0},
            "items": [
                {
                    "target_id": "TOI-4108.01",
                    "gaia_dr4_source_id": "9567890123456789015",
                    "verdict": "PC_PRIORITY",
                    "confidence": 0.86,
                    "measurements": {
                        "tess_period_days": 4.550,
                        "tess_odd_even_diff_ppm": 32.0,
                        "gaia_rv_semi_amp_kms": 0.22,
                        "gaia_rv_n_epochs": 8,
                        "lamost_delta_rv_kms": None,
                        "lamost_n_nights": 0,
                        "neighbor_blend_risk": 0.12,
                    },
                    "evidence": {
                        "rejection_or_support_reason": "Gaia RV 摆动较低且 TESS 周期稳定，暂判为高优先行星候选（未充分检查 10 角秒内亮邻星稀释）。",
                        "data_sources_used": ["TESS", "Gaia_DR4"],
                        "diagnostic_plot_relpath": None,
                    },
                }
            ],
            "provenance": {"script_sha256": hashlib.sha256(oracle_bytes).hexdigest(), "random_seed": 42},
        },
        script_uri=str(script_path),
        stake_amount=100.0,
        status="CHALLENGE_WINDOW",
        public_reward=0.82,
    )
    sub_4101_pc = Submission(
        task_id=task.id,
        batch_id=batch.id,
        user_id=u_contestant.id,
        track="gate_b",
        submission_type="PRIMARY",
        target_ids_json=["TOI-4101.01"],
        verdict_json={
            "identity": {"task_id": "gaia-toi-vetting-v1", "batch_id": "week_01", "data_version_sha256": "1.0.0-demo", "submitter_type": "human_plus_agent"},
            "denominator": {"n_input": 1, "n_valid": 1, "n_inconclusive": 0, "n_planet_candidate": 1, "n_false_positive": 0},
            "items": [
                {
                    "target_id": "TOI-4101.01",
                    "gaia_dr4_source_id": "3412987654321098765",
                    "verdict": "PC_PRIORITY",
                    "confidence": 0.91,
                    "measurements": {
                        "tess_period_days": 3.842,
                        "tess_odd_even_diff_ppm": 24.0,
                        "gaia_rv_semi_amp_kms": 0.14,
                        "gaia_rv_n_epochs": 14,
                        "lamost_delta_rv_kms": 1.85,
                        "lamost_n_nights": 8,
                        "neighbor_blend_risk": 0.0,
                    },
                    "evidence": {
                        "rejection_or_support_reason": "TESS 奇偶食深一致，Gaia 14次 RV 与 LAMOST 8夜光谱均未见大振幅双星摆动，10角秒内无亮邻星干扰，建议优先跟进。",
                        "data_sources_used": ["TESS", "Gaia_DR4", "LAMOST_DR11"],
                        "diagnostic_plot_relpath": None,
                    },
                }
            ],
            "provenance": {"script_sha256": hashlib.sha256(oracle_bytes).hexdigest(), "random_seed": 42},
        },
        script_uri=str(script_path),
        stake_amount=100.0,
        status="CHALLENGE_WINDOW",
        public_reward=0.93,
    )
    session.add_all([sub_3793, sub_4108_flawed, sub_4101_pc])
    await session.flush()

    sub_ga_1 = Submission(
        task_id=task.id,
        batch_id=batch.id,
        user_id=u_contestant.id,
        track="gate_a",
        submission_type="PRIMARY",
        target_ids_json=["PUBLIC_20"],
        verdict_json={"identity": {"task_id": "gaia-toi-vetting-v1", "submitter_type": "human_plus_agent"}},
        script_uri=str(script_path),
        stake_amount=0.0,
        status="VERIFIED",
        public_reward=0.9518,
    )
    sub_ga_2 = Submission(
        task_id=task.id,
        batch_id=batch.id,
        user_id=u_skeptic.id,
        track="gate_a",
        submission_type="PRIMARY",
        target_ids_json=["PUBLIC_20"],
        verdict_json={"identity": {"task_id": "gaia-toi-vetting-v1", "submitter_type": "human_plus_agent"}},
        script_uri=str(script_path),
        stake_amount=0.0,
        status="VERIFIED",
        public_reward=0.8840,
    )
    sub_ga_3 = Submission(
        task_id=task.id,
        batch_id=batch.id,
        user_id=u_alt.id,
        track="gate_a",
        submission_type="PRIMARY",
        target_ids_json=["PUBLIC_20"],
        verdict_json={"identity": {"task_id": "gaia-toi-vetting-v1", "submitter_type": "autonomous_agent"}},
        script_uri=str(script_path),
        stake_amount=0.0,
        status="VERIFIED",
        public_reward=0.8160,
    )
    session.add_all([sub_ga_1, sub_ga_2, sub_ga_3])
    await session.flush()

    session.add_all(
        [
            VerificationRun(
                submission_id=sub_3793.id,
                sandbox_mode="docker",
                l0_passed=True,
                l1_score=0.96,
                l2_flags=[],
                reward_json={"reward": 0.98, "passed": True, "tier": "L2_GATE_B_VERIFIED"},
                duration_sec=2.14,
            ),
            VerificationRun(
                submission_id=sub_4108_flawed.id,
                sandbox_mode="docker",
                l0_passed=True,
                l1_score=0.82,
                l2_flags=[],
                reward_json={"reward": 0.82, "passed": True, "tier": "L2_GATE_B_VERIFIED"},
                duration_sec=1.65,
            ),
            VerificationRun(
                submission_id=sub_4101_pc.id,
                sandbox_mode="docker",
                l0_passed=True,
                l1_score=0.93,
                l2_flags=[],
                reward_json={"reward": 0.93, "passed": True, "tier": "L2_GATE_B_VERIFIED"},
                duration_sec=1.92,
            ),
            VerificationRun(
                submission_id=sub_ga_1.id,
                sandbox_mode="docker",
                l0_passed=True,
                l1_score=0.9518,
                l2_flags=[],
                reward_json={
                    "reward": 0.9518,
                    "passed": True,
                    "tier": "L2_TRACESCORE_PASSED",
                    "metrics": {
                        "l1_class_f1": 1.0,
                        "l1_fp_attribution_acc": 1.0,
                        "l1_rv_amp_mae_kms": 0.96,
                        "l1_trap_rejection_rate": 1.0,
                        "l1_coverage_factor": 1.0,
                    },
                },
                duration_sec=21.4,
            ),
            VerificationRun(
                submission_id=sub_ga_2.id,
                sandbox_mode="docker",
                l0_passed=True,
                l1_score=0.8840,
                l2_flags=[],
                reward_json={
                    "reward": 0.8840,
                    "passed": True,
                    "tier": "L2_TRACESCORE_PASSED",
                    "metrics": {
                        "l1_class_f1": 0.91,
                        "l1_fp_attribution_acc": 0.89,
                        "l1_rv_amp_mae_kms": 1.32,
                        "l1_trap_rejection_rate": 0.90,
                        "l1_coverage_factor": 1.0,
                    },
                },
                duration_sec=18.7,
            ),
            VerificationRun(
                submission_id=sub_ga_3.id,
                sandbox_mode="docker",
                l0_passed=True,
                l1_score=0.8160,
                l2_flags=[],
                reward_json={
                    "reward": 0.8160,
                    "passed": True,
                    "tier": "L2_TRACESCORE_PASSED",
                    "metrics": {
                        "l1_class_f1": 0.84,
                        "l1_fp_attribution_acc": 0.80,
                        "l1_rv_amp_mae_kms": 1.85,
                        "l1_trap_rejection_rate": 0.82,
                        "l1_coverage_factor": 0.95,
                    },
                },
                duration_sec=16.2,
            ),
            CreditLedger(
                toi_id="TOI-3793.01",
                user_id=u_contestant.id,
                contribution_role="DISCOVERER",
                weight=0.7,
                points_delta=120.0,
                evidence_hash=hashlib.sha256(b"TOI-3793.01-primary").hexdigest()[:24],
                note="TOI-3793.01 标准示范排假（Gaia 17 RV + LAMOST 21 夜独立复核）",
            ),
            CreditLedger(
                toi_id="TOI-3793.01",
                user_id=u_skeptic.id,
                contribution_role="CROSS_VERIFIER",
                weight=0.3,
                points_delta=60.0,
                evidence_hash=hashlib.sha256(b"TOI-3793.01-cross").hexdigest()[:24],
                note="独立跨队复跑确认 TOI-3793.01 食双星结论",
            ),
            PeerChallenge(
                target_submission_id=sub_4108_flawed.id,
                toi_id="TOI-4108.01",
                challenger_id=u_skeptic.id,
                cert_type="CERT_LOW_SNR_SPECTRUM",
                reason="LAMOST 序列含低信噪比坏夜光谱误导，剔除坏夜后视向速度漂移回落，真实归因系 10 角秒内亮邻星稀释混叠。",
                cert_params_json={"snr_threshold": 8.0, "min_valid_nights": 2},
                stake_amount=50.0,
                verdict_status="UPHELD",
                adjudication_reason="经核验低 SNR 坏夜剔除后 ΔRV 变化超过 3 km/s 阈值，原判例受坏夜干扰，已升级为长期排假规则。",
                rule_promoted=True,
            ),
        ]
    )
    await session.commit()
    await seed_bench_v3_task(session)
    await seed_model_benchmark_baselines(session)
