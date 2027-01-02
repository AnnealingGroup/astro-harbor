"""Stage 2/3/4 Review Governance, Deduplication, Checklist Feedback, RSI Loop & Daily 18:00 Refresh."""

from __future__ import annotations

import asyncio
import copy
import hashlib
import logging
import re
from datetime import datetime, timedelta, timezone
from backend.app.services.authoring_outcome import outcome
from backend.app.utils.time import iso_beijing, now_beijing_iso
from pathlib import Path
from typing import Any

from sqlalchemy import desc, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from backend.app.db.models import (
    AdminPipelineConfig,
    LeaderboardRefreshRun,
    PipelinePatchRule,
    Submission,
    TaskCommunityReview,
    TaskPackageSubmission,
    utcnow,
)
from backend.app.services.task_authoring import detect_paper_asset, extract_package_files

_logger = logging.getLogger(__name__)

GOVERNANCE_CONFIG_KEY = "review_governance"
SHANGHAI_TZ = timezone(timedelta(hours=8))

DEFAULT_GOVERNANCE_CONFIG: dict[str, Any] = {
    "submission_frozen": False,
    "freeze_reason": "",
    "review_window_active": True,
    "review_window_label": "常规开放 Review 期（支持公开评论与改进版提交）",
    "review_window_start": "",
    "review_window_end": "",
    "dedup_threshold": 0.80,
    "max_effective_submissions": 3,
    "enforce_effective_cap": False,
    "default_reviewer_points": 10.0,
    "default_penalty_points": 10.0,
    "daily_refresh_hour": 18,
    "daily_refresh_minute": 0,
    "daily_refresh_tz": "Asia/Shanghai",
}

DEFAULT_RSI_PATCH_RULES: list[dict[str, Any]] = [
    {
        "code": "D1",
        "category": "deduction",
        "title": "题目过于简单",
        "description": "社区 Review 或 Editor 仲裁认定题面难度偏低、缺少实质科学推导或存在平凡解法。",
        "default_delta": -5.0,
    },
    {
        "code": "D2",
        "category": "deduction",
        "title": "Evaluator 判分漏洞（弱解可通过）",
        "description": "社区反例证明极简/作弊解法可通过 tests/test.sh，需收紧评测脚本。",
        "default_delta": -15.0,
    },
    {
        "code": "D3",
        "category": "deduction",
        "title": "科学增量或边界论证不足",
        "description": "论文或题面缺少相对前人方法的定量增量或边界条件检验。",
        "default_delta": -10.0,
    },
]

_Q_LABELS = {
    "A1": "前人结果与可比条件不足",
    "A2": "局限诊断与检验不足",
    "B1": "观测量与目标量匹配不足",
    "B2": "样本构造与选择效应不足",
    "C1": "高误差/仪器污染排查不足",
    "C2": "不可靠数据影响分析不足",
    "D1": "方法正确性与前提不足",
    "D2": "统计推断与误差传播不足",
    "D3": "稳健性与反例检验不足",
    "E1": "主结论直接证据不足",
    "E2": "物理解释与边界不足",
    "F1": "可复核性不足",
    "F2": "写作与图表规范不足",
}

_T_LABELS = {
    "T1": "科学问题重要性不足",
    "T2": "核心瓶颈识别不足",
    "T3": "科学增量不足",
    "T4": "研究深度不足",
    "T5": "科学认识提炼延伸不足",
}

_T_MAX = {"T1": 25, "T2": 20, "T3": 20, "T4": 20, "T5": 15}


def normalize_governance_config(raw: dict[str, Any] | None) -> dict[str, Any]:
    cfg = copy.deepcopy(DEFAULT_GOVERNANCE_CONFIG)
    if not isinstance(raw, dict):
        return cfg
    if raw.get("submission_frozen") is not None:
        cfg["submission_frozen"] = bool(raw["submission_frozen"])
    if isinstance(raw.get("freeze_reason"), str):
        cfg["freeze_reason"] = raw["freeze_reason"].strip()[:300]
    if raw.get("review_window_active") is not None:
        cfg["review_window_active"] = bool(raw["review_window_active"])
    if isinstance(raw.get("review_window_label"), str):
        cfg["review_window_label"] = raw["review_window_label"].strip()[:200]
    if isinstance(raw.get("review_window_start"), str):
        cfg["review_window_start"] = raw["review_window_start"].strip()[:64]
    if isinstance(raw.get("review_window_end"), str):
        cfg["review_window_end"] = raw["review_window_end"].strip()[:64]
    if raw.get("dedup_threshold") is not None:
        cfg["dedup_threshold"] = round(max(0.3, min(0.99, float(raw["dedup_threshold"]))), 3)
    if raw.get("max_effective_submissions") is not None:
        cfg["max_effective_submissions"] = max(0, min(100, int(raw["max_effective_submissions"])))
    if raw.get("enforce_effective_cap") is not None:
        cfg["enforce_effective_cap"] = bool(raw["enforce_effective_cap"])
    if raw.get("default_reviewer_points") is not None:
        cfg["default_reviewer_points"] = round(max(0.0, min(100.0, float(raw["default_reviewer_points"]))), 2)
    if raw.get("default_penalty_points") is not None:
        cfg["default_penalty_points"] = round(max(0.0, min(100.0, float(raw["default_penalty_points"]))), 2)
    if raw.get("daily_refresh_hour") is not None:
        cfg["daily_refresh_hour"] = max(0, min(23, int(raw["daily_refresh_hour"])))
    if raw.get("daily_refresh_minute") is not None:
        cfg["daily_refresh_minute"] = max(0, min(59, int(raw["daily_refresh_minute"])))
    return cfg


async def get_governance_config(
    session: AsyncSession,
) -> tuple[dict[str, Any], int, str, datetime | None]:
    row = await session.get(AdminPipelineConfig, GOVERNANCE_CONFIG_KEY)
    if row is None:
        return copy.deepcopy(DEFAULT_GOVERNANCE_CONFIG), 0, "default", None
    return normalize_governance_config(row.config_json), int(row.version), row.updated_by, row.updated_at


async def save_governance_config(
    session: AsyncSession,
    new_config: dict[str, Any],
    *,
    actor: str,
) -> tuple[dict[str, Any], dict[str, Any], int, datetime]:
    normalized = normalize_governance_config(new_config)
    row = await session.get(AdminPipelineConfig, GOVERNANCE_CONFIG_KEY)
    now = utcnow()
    if row is None:
        before = copy.deepcopy(DEFAULT_GOVERNANCE_CONFIG)
        row = AdminPipelineConfig(
            key=GOVERNANCE_CONFIG_KEY,
            config_json=normalized,
            version=1,
            updated_by=actor[:64],
            updated_at=now,
        )
        session.add(row)
    else:
        before = normalize_governance_config(row.config_json)
        row.config_json = normalized
        row.version = int(row.version) + 1
        row.updated_by = actor[:64]
        row.updated_at = now
    await session.flush()
    return before, normalized, int(row.version), row.updated_at


async def ensure_default_rsi_rules(session: AsyncSession) -> None:
    existing = (await session.execute(select(PipelinePatchRule.code))).scalars().all()
    existing_set = set(existing)
    added = False
    for rule in DEFAULT_RSI_PATCH_RULES:
        if rule["code"] not in existing_set:
            session.add(
                PipelinePatchRule(
                    code=rule["code"],
                    category=rule["category"],
                    title=rule["title"],
                    description=rule["description"],
                    default_delta=rule["default_delta"],
                    enabled=True,
                    created_by="system",
                )
            )
            added = True
    if added:
        await session.flush()


def _text_shingles(text: str) -> set[str]:
    clean = re.sub(r"\s+", " ", (text or "").lower()).strip()
    if not clean:
        return set()
    tokens = re.findall(r"[a-z0-9_]{2,}|[\u4e00-\u9fff]{2,}", clean)
    shingles: set[str] = set(tokens)
    for i in range(max(0, len(tokens) - 2)):
        shingles.add(f"{tokens[i]} {tokens[i+1]} {tokens[i+2]}")
    # Also character 3-grams for short Chinese titles
    compact = re.sub(r"\s+", "", clean)
    for i in range(max(0, len(compact) - 2)):
        shingles.add(compact[i : i + 3])
    return shingles


def _jaccard(a: set[str], b: set[str]) -> float:
    if not a or not b:
        return 0.0
    inter = len(a & b)
    union = len(a | b)
    return round(inter / union, 4) if union else 0.0


def extract_dedup_corpus(data: bytes, filename: str, title: str, description: str) -> tuple[str, dict[str, Any]]:
    """Extract normalized text corpus + paper info from an uploaded task archive for deduplication."""
    parts = [title or "", description or ""]
    paper_info: dict[str, Any] = {"found": False, "path": None, "format": None}
    try:
        files, _ = extract_package_files(data, filename)
        instr = files.get("instruction.md")
        if instr:
            parts.append(instr.decode("utf-8", errors="replace")[:4000])
        paper_info = detect_paper_asset(files)
        if paper_info.get("text_preview"):
            parts.append(str(paper_info["text_preview"])[:4000])
    except Exception:
        pass
    corpus = "\n".join(p for p in parts if p).strip()
    return corpus, paper_info


async def compute_task_dedup(
    session: AsyncSession,
    *,
    package_sha256: str,
    title: str,
    description: str,
    corpus_text: str,
    paper_info: dict[str, Any],
    threshold: float = 0.80,
    exclude_submission_id: int | None = None,
    parent_submission_id: int | None = None,
) -> dict[str, Any]:
    """Compare a new submission against prior submissions using SHA256 + shingle Jaccard similarity."""
    new_shingles = _text_shingles(corpus_text)
    fingerprint = hashlib.sha256(corpus_text.encode("utf-8", errors="ignore")).hexdigest()[:16]

    stmt = (
        select(TaskPackageSubmission)
        .where(TaskPackageSubmission.status != "FAILED")
        .order_by(desc(TaskPackageSubmission.id))
        .limit(120)
    )
    rows = (await session.execute(stmt)).scalars().all()

    best_sim = 0.0
    matched_id: int | None = None
    matched_title: str | None = None
    exact_match = False

    for prior in rows:
        if exclude_submission_id is not None and prior.id == exclude_submission_id:
            continue
        # Fork improvements explicitly evolve parent_submission_id and are NOT duplicates of their parent
        if parent_submission_id is not None and prior.id == parent_submission_id:
            continue
        if prior.package_sha256 == package_sha256:
            best_sim = 1.0
            matched_id = prior.id
            matched_title = prior.title
            exact_match = True
            break
        prior_text = f"{prior.title}\n{prior.description or ''}"
        try:
            p_path = Path(prior.package_uri)
            if p_path.is_file() and p_path.stat().st_size <= 10 * 1024 * 1024:
                prior_corpus, _ = extract_dedup_corpus(
                    p_path.read_bytes(), prior.package_filename, prior.title, prior.description or ""
                )
                if prior_corpus:
                    prior_text = prior_corpus
        except Exception:
            pass
        sim = _jaccard(new_shingles, _text_shingles(prior_text))
        if sim > best_sim:
            best_sim = sim
            matched_id = prior.id
            matched_title = prior.title

    is_dup = bool(exact_match or best_sim >= threshold)
    return {
        "checked_at": now_beijing_iso(),
        "is_duplicate": is_dup,
        "exact_hash_match": exact_match,
        "max_similarity": round(best_sim, 4),
        "threshold": round(threshold, 3),
        "matched_submission_id": matched_id if best_sim >= 0.35 else None,
        "matched_title": matched_title if best_sim >= 0.35 else None,
        "fingerprint": fingerprint,
        "paper_format": paper_info.get("format"),
        "paper_path": paper_info.get("path"),
    }


def build_checklist_feedback(
    review_json: dict[str, Any] | None,
    *,
    existing_feedback: list[dict[str, Any]] | None = None,
) -> list[dict[str, Any]]:
    """Build forward-compatible structured Checklist deductions (Q1-Q13, T1-T5, V1-V5, D1...)."""
    items: list[dict[str, Any]] = []
    seen_codes: set[str] = set()

    # Preserve editor / RSI Loop / community review manual penalties first
    for entry in existing_feedback or []:
        if isinstance(entry, dict) and entry.get("source") in {"editor", "community_review", "rsi_patch", "appeal"}:
            code = str(entry.get("code") or "").strip()
            items.append(dict(entry))
            if code:
                seen_codes.add(f"{code}:{entry.get('source')}")

    if not isinstance(review_json, dict):
        return items

    sci = review_json.get("scientific_review")
    if isinstance(sci, dict):
        # V1-V5 veto
        veto = sci.get("veto_check") if isinstance(sci.get("veto_check"), dict) else {}
        if veto.get("verified") and veto.get("item"):
            vcode = str(veto["item"])
            items.append(
                {
                    "code": vcode,
                    "label": f"触发否决项 {vcode}",
                    "delta": -100.0,
                    "reason": str(veto.get("reason") or "触发科学评审否决项"),
                    "source": "l5_veto",
                }
            )

        # T1-T5 deductions (items scoring below 75% of max)
        t_scores = sci.get("t_scores") if isinstance(sci.get("t_scores"), dict) else {}
        t_rat = sci.get("t_rationale") if isinstance(sci.get("t_rationale"), dict) else {}
        for tid, tmax in _T_MAX.items():
            raw = t_scores.get(tid)
            if raw is None or str(raw).upper() == "U":
                continue
            try:
                val = float(raw)
            except Exception:
                continue
            gap = round(tmax - val, 1)
            if gap >= 5.0:
                items.append(
                    {
                        "code": tid,
                        "label": _T_LABELS.get(tid, tid),
                        "delta": -gap,
                        "reason": str(t_rat.get(tid) or f"{tid} 得分 {val:g}/{tmax}"),
                        "source": "l5_taste",
                    }
                )

        # Q A1-F2 deductions (items with level <= 2)
        q_levels = sci.get("q_levels") if isinstance(sci.get("q_levels"), dict) else {}
        q_rat = sci.get("q_rationale") if isinstance(sci.get("q_rationale"), dict) else {}
        for qid, label in _Q_LABELS.items():
            raw = q_levels.get(qid)
            if raw is None or str(raw).upper() == "U":
                continue
            try:
                lvl = int(round(float(raw)))
            except Exception:
                continue
            if lvl <= 2:
                delta = -float((5 - lvl) * 2)
                items.append(
                    {
                        "code": f"Q-{qid}",
                        "label": label,
                        "delta": delta,
                        "reason": str(q_rat.get(qid) or f"{qid} 等级 {lvl}/5"),
                        "source": "l5_quality",
                    }
                )

    return items


def compute_next_refresh_iso(hour: int = 18, minute: int = 0) -> str:
    now_sh = datetime.now(SHANGHAI_TZ)
    target = now_sh.replace(hour=hour, minute=minute, second=0, microsecond=0)
    if target <= now_sh:
        target = target + timedelta(days=1)
    return target.isoformat()


async def execute_leaderboard_refresh(
    session: AsyncSession,
    *,
    trigger_type: str = "manual",
    triggered_by: str = "system",
) -> dict[str, Any]:
    """Recalculate & snapshot all 3 leaderboards (solve / author / reviewer) and record refresh run."""
    gov_cfg, _, _, _ = await get_governance_config(session)
    hour = int(gov_cfg.get("daily_refresh_hour", 18))
    minute = int(gov_cfg.get("daily_refresh_minute", 0))
    schedule_str = f"{hour:02d}:{minute:02d} {gov_cfg.get('daily_refresh_tz', 'Asia/Shanghai')}"

    # Ensure Stage 2 passed tasks are synced into public bank & checklist populated
    pkgs = (
        await session.execute(
            select(TaskPackageSubmission).where(TaskPackageSubmission.status == "COMPLETED")
        )
    ).scalars().all()
    for pkg in pkgs:
        if outcome(pkg.status, pkg.review_json) != "settled":
            pkg.in_public_bank = False
            continue
        if pkg.passed and not pkg.in_public_bank:
            pkg.in_public_bank = True
        if not pkg.checklist_feedback_json and isinstance(pkg.review_json, dict):
            pkg.checklist_feedback_json = build_checklist_feedback(pkg.review_json)

    solve_count = int(
        (
            await session.execute(
                select(func.count(Submission.id)).where(
                    Submission.eval_state.in_(["SCORED", "PROVISIONAL"])
                )
            )
        ).scalar()
        or 0
    )
    author_count = sum(1 for p in pkgs if p.passed and outcome(p.status, p.review_json) == "settled")
    reviewer_count = int(
        (
            await session.execute(
                select(func.count(func.distinct(TaskCommunityReview.reviewer_user_id))).where(
                    TaskCommunityReview.status == "accepted"
                )
            )
        ).scalar()
        or 0
    )

    run = LeaderboardRefreshRun(
        trigger_type=trigger_type,
        triggered_by=triggered_by[:64],
        schedule_time=schedule_str,
        solve_entries_count=solve_count,
        author_entries_count=author_count,
        reviewer_entries_count=reviewer_count,
        summary_json={
            "synced_public_bank_tasks": author_count,
            "refreshed_at_shanghai": datetime.now(SHANGHAI_TZ).isoformat(),
        },
    )
    session.add(run)
    await session.commit()
    await session.refresh(run)
    return {
        "id": run.id,
        "trigger_type": run.trigger_type,
        "triggered_by": run.triggered_by,
        "schedule_time": run.schedule_time,
        "solve_entries_count": run.solve_entries_count,
        "author_entries_count": run.author_entries_count,
        "reviewer_entries_count": run.reviewer_entries_count,
        "refreshed_at": iso_beijing(run.created_at),
        "next_refresh_at": compute_next_refresh_iso(hour, minute),
    }


async def _scheduled_refresh_exists_today(
    session: AsyncSession, target_h: int, target_m: int, gov_cfg: dict[str, Any]
) -> bool:
    """Return True if a scheduled refresh already ran today (Asia/Shanghai), including before restarts."""
    now_sh = datetime.now(SHANGHAI_TZ)
    day_start_sh = now_sh.replace(hour=0, minute=0, second=0, microsecond=0)
    day_start_utc_naive = day_start_sh.astimezone(timezone.utc).replace(tzinfo=None)
    schedule_str = f"{target_h:02d}:{target_m:02d} {gov_cfg.get('daily_refresh_tz', 'Asia/Shanghai')}"
    existing = (
        await session.execute(
            select(LeaderboardRefreshRun.id).where(
                LeaderboardRefreshRun.trigger_type == "scheduled",
                LeaderboardRefreshRun.triggered_by == "daily-18:00-scheduler",
                LeaderboardRefreshRun.schedule_time == schedule_str,
                LeaderboardRefreshRun.created_at >= day_start_utc_naive,
            ).limit(1)
        )
    ).scalar_one_or_none()
    return existing is not None


async def daily_leaderboard_refresh_loop(session_factory: Any) -> None:
    """Background asyncio task: triggers daily leaderboard refresh at configured 18:00 Asia/Shanghai."""
    last_run_date: str | None = None
    while True:
        try:
            await asyncio.sleep(45)
            async with session_factory() as session:
                gov_cfg, _, _, _ = await get_governance_config(session)
                target_h = int(gov_cfg.get("daily_refresh_hour", 18))
                target_m = int(gov_cfg.get("daily_refresh_minute", 0))
                now_sh = datetime.now(SHANGHAI_TZ)
                today_key = now_sh.strftime("%Y-%m-%d")
                if now_sh.hour == target_h and now_sh.minute >= target_m and last_run_date != today_key:
                    if await _scheduled_refresh_exists_today(session, target_h, target_m, gov_cfg):
                        last_run_date = today_key
                        _logger.info("Scheduled daily leaderboard refresh already ran today (%s); skipping duplicate after restart", today_key)
                    else:
                        last_run_date = today_key
                        res = await execute_leaderboard_refresh(
                            session, trigger_type="scheduled", triggered_by="daily-18:00-scheduler"
                        )
                        _logger.info("Scheduled daily leaderboard refresh completed: %s", res)
        except asyncio.CancelledError:
            break
        except Exception:
            _logger.exception("Error in daily leaderboard refresh loop")
