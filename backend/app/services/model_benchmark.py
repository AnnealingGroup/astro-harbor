"""Aggregation and provider inference for the AstroHarbor Model x Agent Harness benchmark."""

from __future__ import annotations

from collections import defaultdict
from datetime import datetime, timezone
from backend.app.utils.time import iso_beijing, now_beijing_iso
from typing import Any

from backend.app.db.models import ModelEvalRun, User

HARBOR_SUITE_ID = "astro-harbor-toi-rlvr-v1"

HARBOR_PILOT_TASKS: list[dict[str, Any]] = [
    {
        "task_id": "t1-lamost-spec-0001",
        "tier": "T1",
        "title": "LAMOST 低信噪比坏夜光谱过滤",
        "difficulty": "easy",
        "max_score": 100.0,
    },
    {
        "task_id": "t1-gaia-nss-0001",
        "tier": "T1",
        "title": "Gaia DR4 NSS 周期可公度性与双星判别",
        "difficulty": "easy",
        "max_score": 100.0,
    },
    {
        "task_id": "t2-toi-vet-0001",
        "tier": "T2",
        "title": "单星四源协同排假（干净优先候选验证）",
        "difficulty": "medium",
        "max_score": 100.0,
    },
    {
        "task_id": "t2-toi-vet-0002",
        "tier": "T2",
        "title": "邻星稀释陷阱识别（10 角秒亮伴星证伪）",
        "difficulty": "medium",
        "max_score": 100.0,
    },
    {
        "task_id": "t2-toi-vet-0003",
        "tier": "T2",
        "title": "TESS 奇偶食深与 Gaia 多历元正弦拟合",
        "difficulty": "medium",
        "max_score": 100.0,
    },
    {
        "task_id": "t3-batch-vet-0001",
        "tier": "T3",
        "title": "20 星全批次断网盲测与多探针防作弊通关",
        "difficulty": "hard",
        "max_score": 100.0,
    },
]

TASK_TIER_MAP = {t["task_id"]: t["tier"] for t in HARBOR_PILOT_TASKS}


def infer_provider(model_name: str, explicit: str | None = None) -> str:
    """Infer canonical model provider key for consistent color coding."""
    if explicit and explicit.strip():
        norm = explicit.strip().lower()
        if norm in {"google", "openai", "anthropic", "deepseek", "qwen", "zhipu", "reference", "other"}:
            return norm
    lower = model_name.lower()
    if any(k in lower for k in ("oracle", "baseline", "nop", "heuristic", "reference")):
        return "reference"
    if any(k in lower for k in ("gemini", "gemma")):
        return "google"
    if any(k in lower for k in ("gpt", "o1", "o3", "o4", "codex")):
        return "openai"
    if any(k in lower for k in ("claude", "opus", "sonnet", "haiku")):
        return "anthropic"
    if "deepseek" in lower:
        return "deepseek"
    if any(k in lower for k in ("qwen", "qwq")):
        return "qwen"
    if any(k in lower for k in ("glm", "zhipu")):
        return "zhipu"
    return "other"


def _aggregate_group(
    group_id: str,
    label: str,
    model_primary: str,
    harness_primary: str,
    group_runs: list[ModelEvalRun],
    user_map: dict[int, User],
) -> dict[str, Any]:
    tasks_total = len(HARBOR_PILOT_TASKS)
    runs_by_task: dict[str, list[ModelEvalRun]] = defaultdict(list)
    for r in group_runs:
        runs_by_task[r.task_id].append(r)

    task_breakdown: list[dict[str, Any]] = []
    sum_best = 0.0
    tasks_solved = 0
    best_overall_run: ModelEvalRun | None = None
    tier_best_scores: dict[str, list[float]] = {"T1": [], "T2": [], "T3": []}

    for tmeta in HARBOR_PILOT_TASKS:
        tid = tmeta["task_id"]
        tier = tmeta["tier"]
        truns = runs_by_task.get(tid, [])
        if truns:
            best_run = max(truns, key=lambda r: (1 if r.passed else 0, float(r.score_100), -float(r.wall_time_sec)))
            best_score = round(float(best_run.score_100), 2)
            task_passed = any(r.passed for r in truns)
            avg_wall = round(sum(float(r.wall_time_sec) for r in truns) / len(truns), 2)
            best_run_id = best_run.id
            if task_passed:
                tasks_solved += 1
            sum_best += best_score
            tier_best_scores[tier].append(best_score)
            if best_overall_run is None or (
                (1 if best_run.passed else 0, float(best_run.score_100))
                > (1 if best_overall_run.passed else 0, float(best_overall_run.score_100))
            ):
                best_overall_run = best_run
        else:
            best_score = 0.0
            task_passed = False
            avg_wall = 0.0
            best_run_id = None
            tier_best_scores[tier].append(0.0)

        task_breakdown.append(
            {
                "task_id": tid,
                "tier": tier,
                "title": tmeta["title"],
                "best_score": best_score,
                "passed": task_passed,
                "attempts": len(truns),
                "best_run_id": best_run_id,
                "avg_wall_sec": avg_wall,
            }
        )

    passed_runs_list = [r for r in group_runs if r.passed]
    passed_runs = len(passed_runs_list)
    total_runs = len(group_runs)
    index_score = round(sum_best / max(tasks_total, 1), 2)
    mean_score = round(sum(float(r.score_100) for r in passed_runs_list) / passed_runs, 2) if passed_runs else 0.0
    pass_rate_pct = round(100.0 * passed_runs / max(total_runs, 1), 1)
    avg_wall_sec = round(sum(float(r.wall_time_sec) for r in group_runs) / max(total_runs, 1), 2)

    trap_vals: list[float] = []
    for r in group_runs:
        if r.l1_trap_rejection_rate is not None:
            trap_vals.append(float(r.l1_trap_rejection_rate) * 100.0)
        elif TASK_TIER_MAP.get(r.task_id) in {"T1", "T2"}:
            trap_vals.append(float(r.score_100))
    trap_rejection_pct = round(sum(trap_vals) / len(trap_vals), 1) if trap_vals else 0.0

    models = sorted({r.model_name for r in group_runs})
    harnesses = sorted({r.agent_harness for r in group_runs})
    distinct_authors = len({r.user_id for r in group_runs})
    passing_authors = len({r.user_id for r in passed_runs_list})
    is_reference_baseline = all(r.is_reference_baseline for r in group_runs)
    eval_modes = sorted({r.eval_mode for r in group_runs})
    trust_tiers = sorted({getattr(r, "trust_tier", None) or ("Verified-Container" if r.eval_mode in {"harbor_docker", "harbor_container"} else "CLI-Inferred") for r in group_runs})

    provider_counts: dict[str, int] = defaultdict(int)
    for r in group_runs:
        provider_counts[infer_provider(r.model_name, r.model_provider)] += 1
    primary_provider = max(provider_counts.items(), key=lambda kv: kv[1])[0] if provider_counts else "other"

    tier_scores = {
        tier_key: round(sum(vals) / len(vals), 1) if vals else 0.0
        for tier_key, vals in tier_best_scores.items()
    }

    return {
        "id": group_id,
        "label": label,
        "model": model_primary,
        "harness": harness_primary,
        "provider": primary_provider,
        "models": models,
        "harnesses": harnesses,
        "rank": 0,
        "index_score": index_score,
        "sum_best": round(sum_best, 2),
        "tasks_solved": tasks_solved,
        "tasks_total": tasks_total,
        "mean_score": mean_score,
        "trap_rejection_pct": trap_rejection_pct,
        "pass_rate_pct": pass_rate_pct,
        "avg_wall_sec": avg_wall_sec,
        "passed_runs": passed_runs,
        "total_runs": total_runs,
        "distinct_authors": distinct_authors,
        "passing_authors": passing_authors,
        "is_reference_baseline": is_reference_baseline,
        "eval_modes": eval_modes,
        "trust_tiers": trust_tiers,
        "tier_scores": tier_scores,
        "task_breakdown": task_breakdown,
        "best_run_id": best_overall_run.id if best_overall_run else None,
        "best_task_id": best_overall_run.task_id if best_overall_run else None,
        "best_task_score": round(float(best_overall_run.score_100), 2) if best_overall_run else 0.0,
        "authors": [
            user_map[uid].display_name if uid in user_map else f"User#{uid}"
            for uid in sorted({r.user_id for r in group_runs})
        ],
    }


def _rank_entries(entries: list[dict[str, Any]]) -> list[dict[str, Any]]:
    ordered = sorted(
        entries,
        key=lambda e: (float(e["index_score"]), float(e["mean_score"]), float(e["pass_rate_pct"])),
        reverse=True,
    )
    for idx, item in enumerate(ordered, start=1):
        item["rank"] = idx
    return ordered


def aggregate_model_benchmark(
    runs: list[ModelEvalRun],
    user_map: dict[int, User],
    suite_id: str = HARBOR_SUITE_ID,
    include_baselines: bool = True,
    unlabeled_submission_count: int = 0,
) -> dict[str, Any]:
    """Build Model x Harness, Model-only, and Harness-only leaderboard views."""
    filtered = [r for r in runs if r.suite_id == suite_id and (include_baselines or not r.is_reference_baseline)]

    pair_groups: dict[tuple[str, str], list[ModelEvalRun]] = defaultdict(list)
    model_groups: dict[str, list[ModelEvalRun]] = defaultdict(list)
    harness_groups: dict[str, list[ModelEvalRun]] = defaultdict(list)

    for r in filtered:
        pair_groups[(r.model_name, r.agent_harness)].append(r)
        model_groups[r.model_name].append(r)
        harness_groups[r.agent_harness].append(r)

    by_pair = _rank_entries(
        [
            _aggregate_group(
                group_id=f"pair:{m}|{h}",
                label=f"{m} × {h}",
                model_primary=m,
                harness_primary=h,
                group_runs=grp,
                user_map=user_map,
            )
            for (m, h), grp in pair_groups.items()
        ]
    )

    by_model = _rank_entries(
        [
            _aggregate_group(
                group_id=f"model:{m}",
                label=m,
                model_primary=m,
                harness_primary=", ".join(sorted({x.agent_harness for x in grp})[:2]),
                group_runs=grp,
                user_map=user_map,
            )
            for m, grp in model_groups.items()
        ]
    )

    by_harness = _rank_entries(
        [
            _aggregate_group(
                group_id=f"harness:{h}",
                label=h,
                model_primary=", ".join(sorted({x.model_name for x in grp})[:2]),
                harness_primary=h,
                group_runs=grp,
                user_map=user_map,
            )
            for h, grp in harness_groups.items()
        ]
    )

    chronological = sorted(filtered, key=lambda r: (r.created_at, r.id))
    frontier_points: list[dict[str, Any]] = []
    running_best = 0.0
    kept_count = 0
    for r in chronological:
        sc = round(float(r.score_100), 2)
        kept = bool(r.passed) and (sc >= running_best)
        if kept:
            running_best = max(running_best, sc)
            kept_count += 1
        frontier_points.append(
            {
                "id": r.id,
                "ts": iso_beijing(r.created_at),
                "author": user_map[r.user_id].display_name if r.user_id in user_map else f"User#{r.user_id}",
                "model_name": r.model_name,
                "agent_harness": r.agent_harness,
                "task_id": r.task_id,
                "tier": r.tier,
                "trust_tier": getattr(r, "trust_tier", None) or ("Verified-Container" if r.eval_mode in {"harbor_docker", "harbor_container"} else "CLI-Inferred"),
                "score_100": sc,
                "running_best": round(running_best, 2),
                "kept": kept,
                "status": "PASSED" if r.passed else "FAILED",
                "eval_state": "SCORED" if r.passed else "ZEROED",
                "zero_reason": None if r.passed else (", ".join(r.verifier_flags_json or []) or "未通过沙箱验证"),
            }
        )

    recent = sorted(filtered, key=lambda r: (r.created_at, r.id), reverse=True)[:15]
    recent_runs = [
        {
            "id": r.id,
            "task_id": r.task_id,
            "tier": r.tier,
            "model_name": r.model_name,
            "agent_harness": r.agent_harness,
            "model_provider": infer_provider(r.model_name, r.model_provider),
            "passed": r.passed,
            "score_100": round(float(r.score_100), 2),
            "wall_time_sec": round(float(r.wall_time_sec), 2),
            "is_reference_baseline": r.is_reference_baseline,
            "eval_mode": r.eval_mode,
            "trust_tier": getattr(r, "trust_tier", None) or ("Verified-Container" if r.eval_mode in {"harbor_docker", "harbor_container"} else "CLI-Inferred"),
            "author": user_map[r.user_id].display_name if r.user_id in user_map else f"User#{r.user_id}",
            "created_at": iso_beijing(r.created_at),
        }
        for r in recent
    ]

    latest_ts = iso_beijing(max((r.created_at for r in filtered), default=datetime.now(timezone.utc)))
    revision = f"mb-{len(filtered)}-{latest_ts}"

    return {
        "suite_id": suite_id,
        "updated_at": now_beijing_iso(),
        "revision": revision,
        "tasks_total": len(HARBOR_PILOT_TASKS),
        "task_catalog": HARBOR_PILOT_TASKS,
        "labeled_runs": len(filtered),
        "unlabeled_runs": unlabeled_submission_count,
        "total_runs": len(filtered) + unlabeled_submission_count,
        "methodology": {
            "controlled_modes": ["harbor_docker", "harbor_container"],
            "telemetry_modes": ["gate_a_sandbox", "cli_upload"],
            "statement": "容器受控盲测（Verified-Container）与社区 CLI 轨迹遥测（Trace-Attested / CLI-Inferred）分列标注；所有提交均为真实沙箱或 Harbor 实跑结果。",
        },
        "frontier": {
            "total_runs": len(frontier_points),
            "kept_count": kept_count,
            "discarded_count": max(0, len(frontier_points) - kept_count),
            "baseline_score": 50.0,
            "current_best": round(running_best, 2),
            "points": frontier_points,
        },
        "by_pair": by_pair,
        "by_model": by_model,
        "by_harness": by_harness,
        "recent_runs": recent_runs,
    }
