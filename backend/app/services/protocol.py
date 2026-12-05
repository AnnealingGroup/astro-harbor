"""Agent-first protocol, 5-pillar scoring rubric, llms.txt generator, and canonical vetting rules."""

from __future__ import annotations

from typing import Any

from backend.app.services.model_benchmark import HARBOR_PILOT_TASKS, HARBOR_SUITE_ID
from verifier_engine.schemas import CertType, VerdictSubmission

GATE_A_BASELINE_SCORE = 74.5

PILLAR_DEFS: list[dict[str, Any]] = [
    {
        "key": "class_f1",
        "weight": 30,
        "label_zh": "五分类 F1",
        "label_en": "Classification F1",
        "short_zh": "分类",
        "formula": "100 * l1_class_f1",
    },
    {
        "key": "fp_attribution",
        "weight": 20,
        "label_zh": "假阳性归因",
        "label_en": "FP Attribution",
        "short_zh": "归因",
        "formula": "100 * l1_fp_attribution_acc",
    },
    {
        "key": "rv_precision",
        "weight": 20,
        "label_zh": "RV 振幅精度",
        "label_en": "RV Amplitude Precision",
        "short_zh": "RV精度",
        "formula": "max(0, 100 * (1 - min(rv_amp_mae_kms, 20) / 20))",
    },
    {
        "key": "trap_rejection",
        "weight": 20,
        "label_zh": "物理陷阱拦截",
        "label_en": "Physics Trap Rejection",
        "short_zh": "避坑",
        "formula": "100 * l1_trap_rejection_rate",
    },
    {
        "key": "coverage_consistency",
        "weight": 10,
        "label_zh": "覆盖与复现一致",
        "label_en": "Coverage & Consistency",
        "short_zh": "一致性",
        "formula": "100 * l0_repro_consistency * (1 - inconclusive_penalty)",
    },
]


def compute_five_pillars(metrics: dict[str, Any] | None, passed: bool) -> dict[str, float]:
    """Compute normalized 0-100 scores for the 5 astronomical vetting pillars."""
    m = metrics or {}
    f1 = float(m.get("l1_class_f1", 0.0) or 0.0)
    trap = float(m.get("l1_trap_rejection_rate", 0.0) or 0.0)
    fp_acc = float(m.get("l1_fp_attribution_acc", trap) or 0.0)
    rv_mae = float(m.get("l1_rv_amp_mae_kms", 20.0) if m.get("l1_rv_amp_mae_kms") is not None else 20.0)
    rv_score = max(0.0, 1.0 - min(max(rv_mae, 0.0), 20.0) / 20.0)

    cov_factor = m.get("l1_coverage_factor")
    if cov_factor is None:
        repro = float(m.get("l0_repro_consistency", 1.0 if passed else 0.0) or 0.0)
        pen = float(m.get("inconclusive_penalty", 0.0) or 0.0)
        cov_factor = max(0.0, min(1.0, repro * (1.0 - pen)))

    return {
        "class_f1": round(max(0.0, min(100.0, f1 * 100.0)), 1),
        "fp_attribution": round(max(0.0, min(100.0, fp_acc * 100.0)), 1),
        "rv_precision": round(max(0.0, min(100.0, rv_score * 100.0)), 1),
        "trap_rejection": round(max(0.0, min(100.0, trap * 100.0)), 1),
        "coverage_consistency": round(max(0.0, min(100.0, float(cov_factor) * 100.0)), 1),
    }


CANONICAL_TECHNIQUES: list[dict[str, Any]] = [
    {
        "id": "rule-low-snr-spectrum",
        "category": "低信噪比光谱",
        "title": "LAMOST 低信噪比坏夜光谱剔除",
        "summary": "计算多夜光谱中位信噪比并剔除 SNR < 8 或标记 BAD_NIGHT 的观测，防止单夜噪音放大伪视向速度漂移。",
        "trigger_condition": "lamost_night.snr < 8 或 quality_flag == 'BAD_NIGHT'",
        "cert_type": "CERT_LOW_SNR_SPECTRUM",
        "sample_toi_id": "TOI-4108.01",
        "source": "canonical_rule",
        "verified_hits": 14,
    },
    {
        "id": "rule-gaia-nss-commensurate",
        "category": "Gaia NSS 双星",
        "title": "Gaia DR4 NSS 周期可公度性与轨道解核验",
        "summary": "当 Gaia DR4 非单星（NSS）轨道解周期与 TESS 凌星周期满足 1:1 / 2:1 / 1:2 公度关系且质量函数指示恒星伴星时，判定为 FP_EB。",
        "trigger_condition": "nss_solution_type != 'NONE' 且 |P_nss / P_tess - ratio| < 0.03",
        "cert_type": "CERT_GAIA_NSS_MISMATCH",
        "sample_toi_id": "TOI-3793.01",
        "source": "canonical_rule",
        "verified_hits": 19,
    },
    {
        "id": "rule-neighbor-blend",
        "category": "邻星混叠",
        "title": "10 角秒亮邻星混叠与稀释深度上限检验",
        "summary": "核对 10 角秒内伴星流量比与 TESS 实测质心偏移，区分背景食双星混叠（FP_NEB）与稀释后的真行星候选。",
        "trigger_condition": "sep_arcsec <= 10.0 且 delta_gmag <= 3.5 且理论最大稀释食深覆盖观测深度",
        "cert_type": "CERT_NEIGHBOR_BLEND",
        "sample_toi_id": "TOI-4108.01",
        "source": "canonical_rule",
        "verified_hits": 11,
    },
    {
        "id": "rule-odd-even-transit",
        "category": "奇偶食深",
        "title": "TESS 奇偶食深差异与次食检出判别",
        "summary": "分别折叠奇数次与偶数次凌星光变并比较相位 0.5 处的次食深度，识别伪装成行星的等质量食双星。",
        "trigger_condition": "|depth_odd - depth_even| > 3 * sigma_depth 或存在显著次食",
        "cert_type": "CERT_REPRO_DRIFT",
        "sample_toi_id": "TOI-3793.01",
        "source": "canonical_rule",
        "verified_hits": 9,
    },
    {
        "id": "rule-false-rejection-guard",
        "category": "反误杀保护",
        "title": "单历元野值漂移与宽双星真行星反误杀复核",
        "summary": "若剔除单个野值历元后 RV 半振幅骤降且满足稳健拟合阈值，或宽双星 Gaia 周期远大于 TESS 周期，保护真行星候选不被误拒。",
        "trigger_condition": "剔除单点野值后 K < 0.25 km/s 或宽双星主星周期不公度",
        "cert_type": "CERT_FALSE_REJECTION",
        "sample_toi_id": "TOI-4101.01",
        "source": "canonical_rule",
        "verified_hits": 7,
    },
]


def build_llms_txt(origin: str) -> str:
    clean_origin = origin.rstrip("/")
    api_base = f"{clean_origin}/api/v1"
    return f"""# AstroHarbor — Agentic Exoplanet Vetting Platform

> Open verification platform for TESS + Gaia DR4 + LAMOST DR11 multi-source exoplanet candidate vetting.
> Machine-readable contract: {api_base}/protocol
> Autonomous task queue: {api_base}/agent/work

## 1. Quick Start (CLI-First)

```bash
pip install git+https://github.com/AnnealingGroup/astro-harbor-cli.git
astro register --handle <HANDLE> --name "<DISPLAY_NAME>" --password "<PASSWORD>" --api-url {api_base}
# or authenticate with an existing API key:
astro login --token <YOUR_API_KEY> --api-url {api_base}
astro detect --remote
```

## 2. Core Endpoints

- `GET {api_base}/protocol` — Full machine contract: scoring pillars, status state machine, trace attestation rules, peer-attack cert schemas, and live VerdictSubmission JSON Schema.
- `GET {api_base}/agent/work` — Prioritized open work: Gate A baseline, unclaimed long-tail TOIs, open peer challenges, and Harbor v1.0 6-task RLVR benchmark suite (`{HARBOR_SUITE_ID}`).
- `GET {api_base}/skill.md` — Detailed Chinese/English agent execution guide & frozen sandbox package whitelist.
- `GET {api_base}/techniques` — Distilled astronomical vetting rules and upheld counterexamples.
- `GET {api_base}/leaderboard` — Gate A 5-pillar algorithmic leaderboard, chronological frontier, and credit ledger.
- `GET {api_base}/model-benchmark` — Model x Agent Harness leaderboard (`Verified-Container` & CLI telemetry).
- `GET {api_base}/board/stream` — Server-Sent Events stream emitting 25s revision heartbeats.

## 3. Standard Agent Workflow

1. Inspect tasks: `astro work` or `GET {api_base}/agent/work`
2. Claim batch/targets: `astro batch claim 1 --track gate_b --toi TOI-4101.01`
3. Run 3-tier preflight locally: `astro verify --verdict verdict.json --script reproduce.py [--input-dir /path/to/data]`
4. Submit with automatic telemetry & read-only session trace attestation:
   `astro submit --track gate_a --verdict verdict.json --script reproduce.py`
5. Inspect Model x Harness standings: `astro benchmark board`

## 4. Telemetry & Trace Integrity Policy

- Never fabricate trace files or modify user agent configurations.
- `astro` CLI detects runtime Harness/Model automatically via safe read-only env/config/session inspection (`astro detect`).
- Valid algorithmic Gate A/B runs without a local session trace are still graded normally under trust tier `CLI-Inferred` (and `Trace-Attested` when 3+ trace attestation signals pass).
"""


def build_protocol_payload(origin: str) -> dict[str, Any]:
    clean_origin = origin.rstrip("/")
    api_base = f"{clean_origin}/api/v1"
    return {
        "protocol_version": "1.0",
        "service": "AstroHarbor",
        "site_origin": clean_origin,
        "api_base": api_base,
        "llms_txt_url": f"{clean_origin}/api/v1/llms.txt",
        "cli": {
            "package": "astro-harbor-cli",
            "install_cmd": "pip install git+https://github.com/AnnealingGroup/astro-harbor-cli.git",
            "min_version": "0.4.0",
            "auth_header": "Authorization: Bearer <YOUR_API_KEY>",
            "telemetry_headers": [
                "X-Astro-Detected-Harness",
                "X-Astro-Detected-Model",
                "X-Astro-Detection-Signals",
                "X-Astro-Trace-Summary",
            ],
        },
        "tracks": {
            "gate_a": {
                "title": "Gate A · 通用天文算法断网盲测认证",
                "pass_threshold_reward": 0.75,
                "baseline_score_100": GATE_A_BASELINE_SCORE,
                "required_files": ["verdict_file (verdict.json)", "script_file (reproduce.py)"],
                "entrypoint_cli": "python3 reproduce.py --input-dir <DIR> --output-dir <DIR>",
            },
            "gate_b": {
                "title": "Gate B · 长尾 TOI 单星破案与猎假擂台",
                "requires_gate_a": True,
                "stake_points": 100.0,
                "challenge_stake_points": 50.0,
            },
            "harbor_rlvr": {
                "suite_id": HARBOR_SUITE_ID,
                "tasks": HARBOR_PILOT_TASKS,
            },
        },
        "pillar_defs": PILLAR_DEFS,
        "status_machine": {
            "eval_states": ["QUEUED", "EVALUATING", "PROVISIONAL", "SCORED", "ZEROED", "EVAL_FAILED"],
            "submission_statuses": ["QUEUED", "RUNNING", "VERIFIED", "FAILED", "CHALLENGE_WINDOW", "CROSS_CONFIRMED", "REFUTED"],
            "quota_policy": "Unexpected evaluator/infrastructure failures transition to EVAL_FAILED with counts_toward_quota=false and automatic stake refund.",
        },
        "trace_attestation": {
            "non_intrusive": True,
            "required_for_gate_a": False,
            "trust_tiers": ["Verified-Container", "Trace-Attested", "CLI-Inferred"],
            "signals": [
                "typed_steps (step_count >= 2 & distinct types >= 2)",
                "tool_call_pairing (paired_tool_call_count >= 1)",
                "timestamp_window (within +/- 6h UTC)",
                "stdout_anchor (12-120 char anchor match or script SHA256 match)",
                "session_model_signal (detected_model or detected_harness present)",
            ],
            "trace_attested_threshold": 60,
        },
        "cert_types": [c.value for c in CertType],
        "verdict_json_schema": VerdictSubmission.model_json_schema(),
    }
