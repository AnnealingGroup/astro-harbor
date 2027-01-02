"""Stage 3 & 4 APIs: Public Task Bank, Community Peer Review, Reviewer Leaderboard,
Editor Arbitration, RSI Loop Patch Rules, Science Team Notes, Contestant Appeals & Daily 18:00 Refresh."""

from __future__ import annotations

import asyncio
import hashlib
import io
import logging
import re
import secrets
import zipfile
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Request
from fastapi.responses import FileResponse, JSONResponse
from pydantic import BaseModel, Field
from sqlalchemy import desc, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from backend.app.services.authoring_outcome import bank_eligible, outcome
from backend.app.api.v1.admin_routes import AdminPrincipal, require_admin_permission
from backend.app.api.v1.authoring_routes import _serialize_package, run_task_package_review
from backend.app.api.v1.deps import get_current_user, get_optional_user
from backend.app.config import settings
from backend.app.utils.time import iso_beijing
from backend.app.db import session as db_session
from backend.app.db.models import (
    AdminAuditLog,
    LeaderboardRefreshRun,
    PipelinePatchRule,
    ScientificTeamNote,
    Submission,
    SubmissionAppeal,
    TaskCommunityReview,
    TaskPackageSubmission,
    TaskSolutionSubmission,
    User,
    utcnow,
)
from backend.app.db.session import get_session
from backend.app.services.agreements import require_user_agreement_confirmed
from backend.app.services.rate_limit import client_ip, enforce_rate_limit
from backend.app.services.review_governance import (
    build_checklist_feedback,
    compute_next_refresh_iso,
    compute_task_dedup,
    execute_leaderboard_refresh,
    extract_dedup_corpus,
    get_governance_config,
    save_governance_config,
)
from backend.app.services.storage import LocalArtifactStore
from backend.app.services.task_authoring import _shell_syntax, extract_package_files
from backend.app.services.task_ci_intake import push_solution_eval_to_ci
from backend.app.services.teams import get_team_map_for_users

review_router = APIRouter(prefix="/api/v1", tags=["review-governance"])
_store = LocalArtifactStore(settings.artifacts_dir)
_logger = logging.getLogger(__name__)
_SOL_NET_RE = re.compile(r"\b(curl|wget|nc|ncat|ssh|scp|rsync|ftp|telnet)\b")


def _iso(dt: Any) -> str | None:
    return iso_beijing(dt)


async def _write_audit(
    session: AsyncSession,
    *,
    actor: str,
    action: str,
    target_type: str,
    target_id: str,
    reason: str,
    before: dict[str, Any],
    after: dict[str, Any],
) -> None:
    session.add(
        AdminAuditLog(
            actor=actor[:64],
            action=action[:64],
            target_type=target_type[:64],
            target_id=str(target_id)[:64],
            reason=(reason or "")[:1000],
            before_json=before,
            after_json=after,
        )
    )


def _serialize_review(r: TaskCommunityReview, task_title: str | None = None) -> dict[str, Any]:
    return {
        "id": r.id,
        "task_submission_id": r.task_submission_id,
        "task_title": task_title,
        "reviewer_user_id": r.reviewer_user_id,
        "reviewer_handle": r.reviewer_handle,
        "reviewer_display_name": r.reviewer_display_name or r.reviewer_handle,
        "review_type": r.review_type,
        "title": r.title,
        "summary": r.summary,
        "details": r.details,
        "counterexample_code": r.counterexample_code,
        "evidence_bundle_filename": r.evidence_bundle_filename,
        "evidence_bundle_sha256": r.evidence_bundle_sha256,
        "has_evidence_bundle": bool(r.evidence_bundle_uri),
        "forked_submission_id": r.forked_submission_id,
        "tags": r.tags_json if isinstance(r.tags_json, list) else [],
        "status": r.status,
        "verdict_note": r.verdict_note or "",
        "score_penalty": round(float(r.score_penalty or 0.0), 2),
        "reviewer_points": round(float(r.reviewer_points or 0.0), 2),
        "triggered_patch_code": r.triggered_patch_code,
        "adjudicated_by": r.adjudicated_by,
        "adjudicated_at": _iso(r.adjudicated_at),
        "created_at": _iso(r.created_at),
        "updated_at": _iso(r.updated_at),
    }


def _serialize_patch_rule(rule: PipelinePatchRule) -> dict[str, Any]:
    return {
        "id": rule.id,
        "code": rule.code,
        "category": rule.category,
        "title": rule.title,
        "description": rule.description,
        "default_delta": round(float(rule.default_delta or 0.0), 2),
        "enabled": bool(rule.enabled),
        "source_review_id": rule.source_review_id,
        "created_by": rule.created_by,
        "created_at": _iso(rule.created_at),
        "updated_at": _iso(rule.updated_at),
    }


def _serialize_science_note(n: ScientificTeamNote) -> dict[str, Any]:
    return {
        "id": n.id,
        "task_submission_id": n.task_submission_id,
        "author_name": n.author_name,
        "role": n.role,
        "note_type": n.note_type,
        "assignee": n.assignee,
        "status": n.status,
        "content": n.content,
        "created_at": _iso(n.created_at),
        "updated_at": _iso(n.updated_at),
    }


def _serialize_appeal(a: SubmissionAppeal) -> dict[str, Any]:
    return {
        "id": a.id,
        "submission_type": a.submission_type,
        "submission_id": a.submission_id,
        "user_id": a.user_id,
        "user_handle": a.user_handle,
        "user_display_name": a.user_display_name or a.user_handle,
        "reason": a.reason,
        "checklist_codes": a.checklist_codes_json if isinstance(a.checklist_codes_json, list) else [],
        "evidence": a.evidence or "",
        "status": a.status,
        "editor_response": a.editor_response or "",
        "score_adjustment": round(float(a.score_adjustment or 0.0), 2),
        "resolved_by": a.resolved_by,
        "created_at": _iso(a.created_at),
        "resolved_at": _iso(a.resolved_at),
    }


# ---------------------------------------------------------------------------
# 1. Public Governance, Refresh Status & Public Task Bank (Stage 2 -> Stage 3)
# ---------------------------------------------------------------------------

@review_router.get("/task-authoring/governance")
async def get_public_governance(session: AsyncSession = Depends(get_session)) -> dict[str, Any]:
    cfg, ver, _, updated_at = await get_governance_config(session)
    last_refresh = (
        await session.execute(select(LeaderboardRefreshRun).order_by(desc(LeaderboardRefreshRun.id)).limit(1))
    ).scalar_one_or_none()
    rules = (
        await session.execute(
            select(PipelinePatchRule)
            .where(PipelinePatchRule.enabled.is_(True))
            .order_by(PipelinePatchRule.code)
        )
    ).scalars().all()
    return {
        "version": ver,
        "updated_at": _iso(updated_at),
        "governance": cfg,
        "daily_refresh": {
            "schedule": f"{int(cfg.get('daily_refresh_hour', 18)):02d}:{int(cfg.get('daily_refresh_minute', 0)):02d} {cfg.get('daily_refresh_tz', 'Asia/Shanghai')}",
            "next_refresh_at": compute_next_refresh_iso(
                int(cfg.get("daily_refresh_hour", 18)), int(cfg.get("daily_refresh_minute", 0))
            ),
            "last_refresh": {
                "id": last_refresh.id,
                "trigger_type": last_refresh.trigger_type,
                "triggered_by": last_refresh.triggered_by,
                "refreshed_at": _iso(last_refresh.created_at),
                "solve_entries_count": last_refresh.solve_entries_count,
                "author_entries_count": last_refresh.author_entries_count,
                "reviewer_entries_count": last_refresh.reviewer_entries_count,
            }
            if last_refresh
            else None,
        },
        "active_patch_rules": [_serialize_patch_rule(r) for r in rules],
    }


@review_router.get("/leaderboard/refresh-status")
async def get_leaderboard_refresh_status(session: AsyncSession = Depends(get_session)) -> dict[str, Any]:
    cfg, _, _, _ = await get_governance_config(session)
    runs = (
        await session.execute(select(LeaderboardRefreshRun).order_by(desc(LeaderboardRefreshRun.id)).limit(10))
    ).scalars().all()
    hour = int(cfg.get("daily_refresh_hour", 18))
    minute = int(cfg.get("daily_refresh_minute", 0))
    return {
        "schedule": f"{hour:02d}:{minute:02d} {cfg.get('daily_refresh_tz', 'Asia/Shanghai')}",
        "next_refresh_at": compute_next_refresh_iso(hour, minute),
        "last_refresh": {
            "id": runs[0].id,
            "trigger_type": runs[0].trigger_type,
            "triggered_by": runs[0].triggered_by,
            "refreshed_at": _iso(runs[0].created_at),
            "solve_entries_count": runs[0].solve_entries_count,
            "author_entries_count": runs[0].author_entries_count,
            "reviewer_entries_count": runs[0].reviewer_entries_count,
        }
        if runs
        else None,
        "recent_runs": [
            {
                "id": r.id,
                "trigger_type": r.trigger_type,
                "triggered_by": r.triggered_by,
                "schedule_time": r.schedule_time,
                "solve_entries_count": r.solve_entries_count,
                "author_entries_count": r.author_entries_count,
                "reviewer_entries_count": r.reviewer_entries_count,
                "refreshed_at": _iso(r.created_at),
            }
            for r in runs
        ],
    }


@review_router.get("/task-authoring/bank")
async def list_public_task_bank(
    limit: int = Query(default=50, ge=1, le=200),
    viewer: User | None = Depends(get_optional_user),
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    """Public Task Bank: all tasks that passed Stage 2 (L5 scientific review), open for community peer review."""
    rows = (
        await session.execute(
            select(TaskPackageSubmission, User)
            .join(User, User.id == TaskPackageSubmission.user_id, isouter=True)
            .where(
                TaskPackageSubmission.status == "COMPLETED",
                (TaskPackageSubmission.in_public_bank.is_(True)) | (TaskPackageSubmission.passed.is_(True)),
            )
            .order_by(desc(TaskPackageSubmission.score), desc(TaskPackageSubmission.id))
            .limit(limit)
        )
    ).all()

    pkg_ids = [pkg.id for pkg, _ in rows]
    review_stats: dict[int, dict[str, int]] = {}
    if pkg_ids:
        rev_rows = (
            await session.execute(
                select(
                    TaskCommunityReview.task_submission_id,
                    TaskCommunityReview.status,
                    func.count(TaskCommunityReview.id),
                )
                .where(TaskCommunityReview.task_submission_id.in_(pkg_ids))
                .group_by(TaskCommunityReview.task_submission_id, TaskCommunityReview.status)
            )
        ).all()
        for tid, st, cnt in rev_rows:
            bucket = review_stats.setdefault(int(tid), {"total": 0, "open": 0, "accepted": 0, "rejected": 0})
            bucket["total"] += int(cnt)
            if st in bucket:
                bucket[st] += int(cnt)

    team_map = await get_team_map_for_users(session)
    items = []
    for pkg, author in rows:
        if not bank_eligible(pkg):
            continue
        item = _serialize_package(pkg, author, viewer, include_review=False, team_info=team_map.get(pkg.user_id))
        item["review_stats"] = review_stats.get(pkg.id, {"total": 0, "open": 0, "accepted": 0, "rejected": 0})
        item["bundle_url"] = f"/api/v1/task-authoring/bank/{pkg.id}/bundle"
        items.append(item)
    return {"count": len(items), "tasks": items}


@review_router.get("/task-authoring/bank/{package_id}/bundle")
async def download_public_bank_bundle(
    package_id: int,
    session: AsyncSession = Depends(get_session),
) -> FileResponse:
    """Public download of a Stage-2-passed task bundle (solution + evaluator + paper) for community peer review."""
    pkg = await session.get(TaskPackageSubmission, package_id)
    if pkg is None or not bank_eligible(pkg):
        raise HTTPException(status_code=404, detail="Task not found in public task bank")
    path = Path(pkg.package_uri)
    if not path.is_file():
        raise HTTPException(status_code=404, detail="Task package file not found")
    return FileResponse(
        path=str(path),
        media_type="application/octet-stream",
        filename=pkg.package_filename,
        headers={"Cache-Control": "public, max-age=120"},
    )


# ---------------------------------------------------------------------------
# 1b. Path A: Standalone Solution Submission & Per-Task Solution Leaderboard
# ---------------------------------------------------------------------------

def _baseline_oracle_reward(pkg: TaskPackageSubmission) -> float | None:
    rev = pkg.review_json if isinstance(pkg.review_json, dict) else {}
    dyn = rev.get("dynamic_eval") if isinstance(rev.get("dynamic_eval"), dict) else {}
    val = dyn.get("oracle_reward")
    if isinstance(val, (int, float)) and not isinstance(val, bool):
        return round(float(val), 6)
    return None


def _compute_solution_improvement_points(reward: float, baseline: float | None) -> tuple[float | None, float]:
    """Compute reward delta vs baseline oracle and automatic Solution Improvers points."""
    if baseline is None:
        return None, (10.0 if reward > 0.0 else 0.0)
    delta = round(reward - baseline, 6)
    if delta > 1e-4:
        pts = round(10.0 + min(delta, 1.0) * 50.0, 2)
        return delta, pts
    return delta, 0.0


def _serialize_solution(
    sol: TaskSolutionSubmission,
    user: User | None = None,
    team_info: dict[str, Any] | None = None,
) -> dict[str, Any]:
    return {
        "id": sol.id,
        "task_submission_id": sol.task_submission_id,
        "user_id": sol.user_id,
        "author": {
            "handle": user.handle if user else None,
            "display_name": (user.display_name or user.handle) if user else None,
        }
        if user
        else None,
        "team_id": team_info["team_id"] if team_info and team_info["team_id"] > 0 else None,
        "team_name": team_info["team_name"] if team_info else None,
        "summary": sol.summary or "",
        "solution_filename": sol.solution_filename,
        "solution_bytes": sol.solution_bytes,
        "solution_sha256": sol.solution_sha256,
        "status": sol.status,
        "reward": round(float(sol.reward), 6) if sol.reward is not None else None,
        "baseline_reward": round(float(sol.baseline_reward), 6) if sol.baseline_reward is not None else None,
        "reward_delta": round(float(sol.reward_delta), 6) if sol.reward_delta is not None else None,
        "improvement_points": round(float(sol.improvement_points or 0.0), 2),
        "metrics": sol.metrics_json if isinstance(sol.metrics_json, dict) else None,
        "error_message": sol.error_message,
        "created_at": _iso(sol.created_at),
        "evaluated_at": _iso(sol.evaluated_at),
    }


def _extract_solution_files(raw: bytes, filename: str) -> dict[str, bytes]:
    """Accept either a single solve.sh script or a zip containing solve.sh / solution/*."""
    lower = (filename or "").lower()
    if lower.endswith(".zip") or zipfile.is_zipfile(io.BytesIO(raw)):
        out: dict[str, bytes] = {}
        with zipfile.ZipFile(io.BytesIO(raw)) as zf:
            for info in zf.infolist():
                if info.is_dir():
                    continue
                norm = info.filename.replace("\\", "/").lstrip("./")
                if not norm or ".." in norm.split("/") or norm.startswith("/"):
                    raise ValueError(f"Unsafe path in solution archive: {info.filename}")
                data = zf.read(info)
                if norm == "solve.sh" or norm.endswith("/solve.sh"):
                    out["solution/solve.sh"] = data
                elif norm.startswith("solution/"):
                    out[norm] = data
                else:
                    out[f"solution/{norm}"] = data
        if "solution/solve.sh" not in out:
            raise ValueError("Solution zip must contain solve.sh or solution/solve.sh")
        return out
    return {"solution/solve.sh": raw}


async def run_solution_evaluation(solution_id: int) -> None:
    """Background job: splice replacement solution into original task package and dispatch to CI."""
    async with db_session.AsyncSessionLocal() as session:
        sol = await session.get(TaskSolutionSubmission, solution_id)
        if sol is None:
            return
        pkg = await session.get(TaskPackageSubmission, sol.task_submission_id)
        if pkg is None:
            sol.status = "FAILED"
            sol.error_message = "原题包不存在"
            sol.evaluated_at = utcnow()
            await session.commit()
            return

        sol.status = "RUNNING"
        sol.error_message = None
        await session.commit()
        try:
            orig_bytes = Path(pkg.package_uri).read_bytes()
            base_files, _ = extract_package_files(orig_bytes, pkg.package_filename)
            sol_bytes = Path(sol.solution_uri).read_bytes()
            new_sol_files = _extract_solution_files(sol_bytes, sol.solution_filename)

            merged = {k: v for k, v in base_files.items() if not k.startswith("solution/")}
            merged.update(new_sol_files)

            if settings.task_ci_enabled:
                callback_url = f"{settings.public_base_url.rstrip('/')}/api/v1/internal/task-authoring/solution-ci-callback"
                await asyncio.to_thread(
                    push_solution_eval_to_ci,
                    repo_url=settings.task_ci_repo_url,
                    git_user=settings.task_ci_git_user,
                    git_token=settings.task_ci_git_token,
                    callback_url=callback_url,
                    solution_submission_id=sol.id,
                    task_submission_id=pkg.id,
                    task_slug=pkg.task_slug,
                    solution_sha256=sol.solution_sha256,
                    files=merged,
                )
            else:
                sol.status = "FAILED"
                sol.error_message = "远程沙箱评测未启用，暂无法自动运行解法"
                sol.evaluated_at = utcnow()
        except Exception as exc:
            _logger.exception("Solution #%s evaluation dispatch failed", solution_id)
            sol.status = "FAILED"
            sol.error_message = "解法评测调度失败，请稍后重试" if settings.task_ci_enabled else str(exc)[:400]
            sol.evaluated_at = utcnow()
        await session.commit()


@review_router.get("/task-authoring/bank/{package_id}/solutions")
async def list_task_solutions(
    package_id: int,
    limit: int = Query(default=50, ge=1, le=200),
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    """Per-task solution leaderboard & recent standalone solution submissions."""
    pkg = await session.get(TaskPackageSubmission, package_id)
    if pkg is None or not bank_eligible(pkg):
        raise HTTPException(status_code=404, detail="Task not found in public task bank")

    rows = (
        await session.execute(
            select(TaskSolutionSubmission, User)
            .join(User, User.id == TaskSolutionSubmission.user_id, isouter=True)
            .where(TaskSolutionSubmission.task_submission_id == package_id)
            .order_by(desc(TaskSolutionSubmission.created_at))
            .limit(limit)
        )
    ).all()
    team_map = await get_team_map_for_users(session)

    best_by_user: dict[int, tuple[TaskSolutionSubmission, User | None]] = {}
    for sol, user in rows:
        if sol.status != "COMPLETED" or sol.reward is None:
            continue
        prev = best_by_user.get(sol.user_id)
        if prev is None or float(sol.reward) > float(prev[0].reward or -1.0):
            best_by_user[sol.user_id] = (sol, user)

    ranked_pairs = sorted(
        best_by_user.values(),
        key=lambda pair: (-(float(pair[0].reward or 0.0)), pair[0].id),
    )
    leaderboard = []
    for idx, (sol, user) in enumerate(ranked_pairs, 1):
        item = _serialize_solution(sol, user, team_map.get(sol.user_id))
        item["rank"] = idx
        leaderboard.append(item)

    return {
        "task_submission_id": pkg.id,
        "task_title": pkg.title,
        "baseline_reward": _baseline_oracle_reward(pkg),
        "leaderboard_count": len(leaderboard),
        "leaderboard": leaderboard,
        "submissions": [_serialize_solution(sol, user, team_map.get(sol.user_id)) for sol, user in rows],
    }


@review_router.post("/task-authoring/bank/{package_id}/solutions")
async def create_task_solution_submission(
    package_id: int,
    request: Request,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> Any:
    """Path A: Submit a standalone solve.sh (or solution.zip) to be scored on the original task's verifier."""
    await require_user_agreement_confirmed(session, user)
    enforce_rate_limit(f"task_solution:{user.id}", limit=25, window_sec=3600)
    enforce_rate_limit(f"task_solution_ip:{client_ip(request)}", limit=80, window_sec=3600)

    pkg = await session.get(TaskPackageSubmission, package_id)
    if pkg is None or not bank_eligible(pkg):
        raise HTTPException(status_code=404, detail="Task not found in public task bank")

    gov_cfg, _, _, _ = await get_governance_config(session)
    if not gov_cfg.get("review_window_active", True):
        raise HTTPException(status_code=423, detail="当前未处于开放评审与解法改进窗口")

    ctype = (request.headers.get("content-type") or "").lower()
    summary = ""
    raw_bytes = b""
    filename = "solve.sh"

    if "multipart/form-data" in ctype:
        form = await request.form()
        summary = str(form.get("summary") or "").strip()[:500]
        sol_file = form.get("solution_file") or form.get("file")
        if sol_file is None or not hasattr(sol_file, "read"):
            raise HTTPException(status_code=400, detail="Missing solution_file (.sh or .zip)")
        filename = Path(str(getattr(sol_file, "filename", "solve.sh") or "solve.sh").replace("\\", "/")).name
        if not filename.lower().endswith((".sh", ".zip")):
            raise HTTPException(status_code=400, detail="solution_file must be .sh or .zip")
        raw_bytes = await sol_file.read(2 * 1024 * 1024 + 1)
    else:
        body = await request.json()
        if not isinstance(body, dict):
            raise HTTPException(status_code=400, detail="Invalid JSON body")
        summary = str(body.get("summary") or "").strip()[:500]
        solve_sh_text = str(body.get("solve_sh") or "")
        if not solve_sh_text.strip():
            raise HTTPException(status_code=400, detail="solve_sh is required")
        raw_bytes = solve_sh_text.encode("utf-8")
        filename = "solve.sh"

    if not raw_bytes:
        raise HTTPException(status_code=400, detail="Solution file is empty")
    if len(raw_bytes) > 2 * 1024 * 1024:
        raise HTTPException(status_code=413, detail="Solution file exceeds 2 MiB limit")

    try:
        sol_files = _extract_solution_files(raw_bytes, filename)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    solve_txt = sol_files["solution/solve.sh"].decode("utf-8", errors="replace")
    syn_ok, syn_msg = _shell_syntax(solve_txt)
    if not syn_ok:
        raise HTTPException(status_code=400, detail=f"solve.sh shell 语法错误: {syn_msg}")
    if _SOL_NET_RE.search(solve_txt):
        raise HTTPException(status_code=400, detail="solve.sh 禁止包含联网命令（curl/wget/ssh 等）")

    safe_name = re.sub(r"[^A-Za-z0-9._-]+", "_", filename)[:100] or "solve.sh"
    saved_path = _store.save_bytes(f"task_solutions/{pkg.id}_{user.id}_{secrets.token_hex(6)}_{safe_name}", raw_bytes)
    sha256 = hashlib.sha256(raw_bytes).hexdigest()

    sol = TaskSolutionSubmission(
        task_submission_id=pkg.id,
        user_id=user.id,
        summary=summary,
        solution_filename=filename[:200],
        solution_uri=str(saved_path),
        solution_bytes=len(raw_bytes),
        solution_sha256=sha256,
        status="QUEUED",
        baseline_reward=_baseline_oracle_reward(pkg),
    )
    session.add(sol)
    await session.commit()
    await session.refresh(sol)

    if hasattr(request.app.state, "task_queue"):
        await request.app.state.task_queue.enqueue(lambda sid=sol.id: run_solution_evaluation(sid))

    team_map = await get_team_map_for_users(session)
    return JSONResponse(status_code=202, content=_serialize_solution(sol, user, team_map.get(user.id)))


class InternalSolutionCallbackPayload(BaseModel):
    solution_submission_id: int
    task_submission_id: int
    status: str = Field(..., pattern="^(RUNNING|COMPLETED|FAILED)$")
    reward: float | None = None
    message: str | None = None
    error_message: str | None = None
    metrics: dict[str, Any] | None = None


@review_router.post("/internal/task-authoring/solution-ci-callback", include_in_schema=False)
async def internal_solution_ci_callback(
    payload: InternalSolutionCallbackPayload,
    authorization: str | None = Header(default=None),
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    expected = (settings.internal_ci_token or "").strip()
    if not expected:
        raise HTTPException(status_code=503, detail="Internal CI callback token not configured")
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Missing bearer token")
    provided = authorization.removeprefix("Bearer ").strip()
    if not secrets.compare_digest(provided, expected):
        raise HTTPException(status_code=403, detail="Invalid bearer token")

    sol = await session.get(TaskSolutionSubmission, payload.solution_submission_id)
    if sol is None or sol.task_submission_id != payload.task_submission_id:
        raise HTTPException(status_code=404, detail="Solution submission not found")

    if payload.status == "RUNNING":
        if sol.status in {"QUEUED", "RUNNING"}:
            sol.status = "RUNNING"
    elif payload.status == "COMPLETED":
        if payload.reward is None or not (0.0 <= float(payload.reward) <= 1.0001):
            raise HTTPException(status_code=422, detail="Valid reward in [0, 1] is required")
        reward_val = round(min(max(float(payload.reward), 0.0), 1.0), 6)
        delta, pts = _compute_solution_improvement_points(reward_val, sol.baseline_reward)
        sol.reward = reward_val
        sol.reward_delta = delta
        sol.improvement_points = pts
        sol.metrics_json = payload.metrics if isinstance(payload.metrics, dict) else {}
        sol.status = "COMPLETED"
        sol.error_message = None
        sol.evaluated_at = utcnow()
    else:
        sol.status = "FAILED"
        sol.error_message = (payload.error_message or "解法沙箱评测失败")[:500]
        if isinstance(payload.metrics, dict):
            sol.metrics_json = payload.metrics
        sol.evaluated_at = utcnow()

    await session.commit()
    return {
        "ok": True,
        "solution_submission_id": sol.id,
        "status": sol.status,
        "reward": sol.reward,
        "reward_delta": sol.reward_delta,
        "improvement_points": sol.improvement_points,
    }


# ---------------------------------------------------------------------------
# 2. Stage 3: Public Community Reviews & Reviewer Contribution Leaderboard
# ---------------------------------------------------------------------------

@review_router.get("/task-authoring/submissions/{package_id}/reviews")
async def list_task_community_reviews(
    package_id: int,
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    pkg = await session.get(TaskPackageSubmission, package_id)
    if pkg is None:
        raise HTTPException(status_code=404, detail="Task submission not found")
    rows = (
        await session.execute(
            select(TaskCommunityReview)
            .where(TaskCommunityReview.task_submission_id == package_id)
            .order_by(desc(TaskCommunityReview.created_at))
        )
    ).scalars().all()
    return {
        "task_submission_id": package_id,
        "task_title": pkg.title,
        "count": len(rows),
        "reviews": [_serialize_review(r, pkg.title) for r in rows],
    }


@review_router.post("/task-authoring/submissions/{package_id}/reviews")
async def create_task_community_review(
    package_id: int,
    request: Request,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> Any:
    """Initiate a public community peer review (Path A: critique/counterexample; Path B: fork_improvement v2)."""
    await require_user_agreement_confirmed(session, user)
    enforce_rate_limit(f"community_review:{user.id}", limit=30, window_sec=3600)
    enforce_rate_limit(f"community_review_ip:{client_ip(request)}", limit=90, window_sec=3600)

    pkg = await session.get(TaskPackageSubmission, package_id)
    if pkg is None:
        raise HTTPException(status_code=404, detail="Target task submission not found")
    if not bank_eligible(pkg):
        raise HTTPException(status_code=400, detail="Only tasks that passed Stage 2 (public task bank) accept community review")

    gov_cfg, _, _, _ = await get_governance_config(session)
    if not gov_cfg.get("review_window_active", True):
        raise HTTPException(status_code=423, detail="当前未处于社区 Review 开放窗口")

    ctype = (request.headers.get("content-type") or "").lower()
    review_type = "critique"
    title = ""
    summary = ""
    details = ""
    counterexample_code: str | None = None
    tags: list[str] = []
    evidence_uri: str | None = None
    evidence_filename: str | None = None
    evidence_sha256: str | None = None
    forked_submission_id: int | None = None

    if "multipart/form-data" in ctype:
        form = await request.form()
        review_type = str(form.get("review_type") or "critique").strip()
        title = str(form.get("title") or "").strip()[:200]
        summary = str(form.get("summary") or "").strip()[:500]
        details = str(form.get("details") or "").strip()[:8000]
        raw_code = form.get("counterexample_code")
        if raw_code:
            counterexample_code = str(raw_code)[:20000]
        raw_tags = str(form.get("tags") or "").strip()
        if raw_tags:
            tags = [t.strip()[:32] for t in raw_tags.split(",") if t.strip()][:8]

        evidence_file = form.get("evidence_bundle")
        if evidence_file is not None and hasattr(evidence_file, "read"):
            ev_bytes = await evidence_file.read(settings.max_upload_bytes + 1)
            if len(ev_bytes) > settings.max_upload_bytes:
                raise HTTPException(status_code=413, detail="evidence_bundle exceeds 10 MB limit")
            if ev_bytes:
                ev_name = Path(str(getattr(evidence_file, "filename", "evidence.zip")).replace("\\", "/")).name
                safe_ev = re.sub(r"[^A-Za-z0-9._-]+", "_", ev_name)[:100] or "evidence.zip"
                saved = _store.save_bytes(f"community_reviews/{user.id}_{secrets.token_hex(6)}_{safe_ev}", ev_bytes)
                evidence_uri = str(saved)
                evidence_filename = ev_name[:200]
                evidence_sha256 = hashlib.sha256(ev_bytes).hexdigest()

        fork_file = form.get("fork_package_file") or form.get("package_file")
        if fork_file is not None and hasattr(fork_file, "read"):
            fk_bytes = await fork_file.read(settings.max_upload_bytes + 1)
            if len(fk_bytes) > settings.max_upload_bytes:
                raise HTTPException(status_code=413, detail="fork_package_file exceeds 10 MB limit")
            if fk_bytes:
                review_type = "fork_improvement"
                fk_name = Path(str(getattr(fork_file, "filename", "improved.zip")).replace("\\", "/")).name
                safe_fk = re.sub(r"[^A-Za-z0-9._-]+", "_", fk_name)[:100] or "improved.zip"
                saved_fk = _store.save_bytes(f"task_authoring/{user.id}_{secrets.token_hex(6)}_{safe_fk}", fk_bytes)
                fk_sha = hashlib.sha256(fk_bytes).hexdigest()
                fk_title = str(form.get("fork_title") or title or f"{pkg.title} (Review Improved)").strip()[:200]
                siblings = (
                    await session.execute(
                        select(TaskPackageSubmission.id).where(
                            TaskPackageSubmission.parent_submission_id == pkg.id
                        )
                    )
                ).scalars().all()
                ver_tag = f"v{len(siblings) + 2}"
                corpus, paper_info = extract_dedup_corpus(fk_bytes, fk_name, fk_title, details or summary)
                dedup = await compute_task_dedup(
                    session,
                    package_sha256=fk_sha,
                    title=fk_title,
                    description=details or summary,
                    corpus_text=corpus,
                    paper_info=paper_info,
                    threshold=float(gov_cfg.get("dedup_threshold", 0.80)),
                    parent_submission_id=pkg.id,
                )
                fk_pkg = TaskPackageSubmission(
                    user_id=user.id,
                    title=fk_title,
                    task_slug=f"{pkg.task_slug}-{ver_tag}"[:64],
                    target_track=pkg.target_track,
                    description=details or summary,
                    package_filename=fk_name[:200],
                    package_uri=str(saved_fk),
                    package_bytes=len(fk_bytes),
                    package_sha256=fk_sha,
                    status="QUEUED",
                    score=0.0,
                    grade="D",
                    passed=False,
                    parent_submission_id=pkg.id,
                    version_tag=ver_tag,
                    tags_json=list(dict.fromkeys(["review-fork", *tags])),
                    dedup_json=dedup,
                    effective_submission=not bool(dedup.get("is_duplicate")),
                    in_public_bank=False,
                )
                session.add(fk_pkg)
                await session.flush()
                forked_submission_id = fk_pkg.id
    else:
        body = await request.json()
        if not isinstance(body, dict):
            raise HTTPException(status_code=400, detail="Invalid JSON body")
        review_type = str(body.get("review_type") or "critique").strip()
        title = str(body.get("title") or "").strip()[:200]
        summary = str(body.get("summary") or "").strip()[:500]
        details = str(body.get("details") or "").strip()[:8000]
        if body.get("counterexample_code"):
            counterexample_code = str(body["counterexample_code"])[:20000]
        if isinstance(body.get("tags"), list):
            tags = [str(t).strip()[:32] for t in body["tags"] if str(t).strip()][:8]
        if body.get("forked_submission_id") is not None:
            forked_submission_id = int(body["forked_submission_id"])
            review_type = "fork_improvement"

    if review_type not in {"critique", "counterexample", "fork_improvement"}:
        raise HTTPException(status_code=400, detail="review_type must be critique, counterexample, or fork_improvement")
    if len(summary) < 4:
        raise HTTPException(status_code=400, detail="summary must be at least 4 characters")

    rev = TaskCommunityReview(
        task_submission_id=pkg.id,
        reviewer_user_id=user.id,
        reviewer_handle=user.handle,
        reviewer_display_name=user.display_name or user.handle,
        review_type=review_type,
        title=title or summary[:80],
        summary=summary,
        details=details,
        counterexample_code=counterexample_code,
        evidence_bundle_uri=evidence_uri,
        evidence_bundle_filename=evidence_filename,
        evidence_bundle_sha256=evidence_sha256,
        forked_submission_id=forked_submission_id,
        tags_json=tags,
        status="open",
    )
    session.add(rev)
    await session.commit()
    await session.refresh(rev)

    if forked_submission_id is not None and hasattr(request.app.state, "task_queue"):
        await request.app.state.task_queue.enqueue(lambda pid=forked_submission_id: run_task_package_review(pid))

    return JSONResponse(status_code=201, content=_serialize_review(rev, pkg.title))


@review_router.get("/reviews/leaderboard")
@review_router.get("/task-authoring/reviewer-leaderboard")
async def get_reviewer_contribution_leaderboard(
    limit: int = Query(default=50, ge=1, le=200),
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    """Solution Improvers Leaderboard: combines accepted community reviews (+10) & automated solution score jumps."""
    rows = (
        await session.execute(select(TaskCommunityReview).order_by(desc(TaskCommunityReview.created_at)))
    ).scalars().all()
    sol_rows = (
        await session.execute(
            select(TaskSolutionSubmission, User)
            .join(User, User.id == TaskSolutionSubmission.user_id, isouter=True)
            .where(TaskSolutionSubmission.status == "COMPLETED", TaskSolutionSubmission.improvement_points > 0)
            .order_by(desc(TaskSolutionSubmission.evaluated_at))
        )
    ).all()
    team_map = await get_team_map_for_users(session)

    agg: dict[int, dict[str, Any]] = {}

    def _bucket(uid: int, handle: str, display_name: str, last_at: Any) -> dict[str, Any]:
        return agg.setdefault(
            uid,
            {
                "user_id": uid,
                "handle": handle,
                "display_name": display_name or handle,
                "team_name": (team_map.get(uid) or {}).get("team_name"),
                "points": 0.0,
                "accepted_reviews": 0,
                "open_reviews": 0,
                "total_reviews": 0,
                "fork_improvements": 0,
                "counterexamples": 0,
                "solution_improvements": 0,
                "best_reward_delta": None,
                "last_review_at": _iso(last_at),
            },
        )

    for r in rows:
        uid = int(r.reviewer_user_id)
        entry = _bucket(uid, r.reviewer_handle, r.reviewer_display_name or r.reviewer_handle, r.created_at)
        entry["total_reviews"] += 1
        if r.review_type == "fork_improvement":
            entry["fork_improvements"] += 1
        elif r.review_type == "counterexample":
            entry["counterexamples"] += 1
        if r.status == "accepted":
            entry["accepted_reviews"] += 1
            entry["points"] = round(entry["points"] + float(r.reviewer_points or 0.0), 2)
        elif r.status == "open":
            entry["open_reviews"] += 1

    # Best automated solution improvement per (user_id, task_submission_id) so spamming doesn't double-count
    best_sol_per_task: dict[tuple[int, int], tuple[TaskSolutionSubmission, User | None]] = {}
    for sol, user in sol_rows:
        key = (int(sol.user_id), int(sol.task_submission_id))
        prev = best_sol_per_task.get(key)
        if prev is None or float(sol.improvement_points or 0.0) > float(prev[0].improvement_points or 0.0):
            best_sol_per_task[key] = (sol, user)

    for (uid, _tid), (sol, user) in best_sol_per_task.items():
        handle = user.handle if user else f"user-{uid}"
        dname = (user.display_name or user.handle) if user else handle
        entry = _bucket(uid, handle, dname, sol.evaluated_at or sol.created_at)
        entry["solution_improvements"] += 1
        entry["points"] = round(entry["points"] + float(sol.improvement_points or 0.0), 2)
        if sol.reward_delta is not None:
            cur_best = entry["best_reward_delta"]
            if cur_best is None or float(sol.reward_delta) > float(cur_best):
                entry["best_reward_delta"] = round(float(sol.reward_delta), 4)

    ranked = sorted(
        agg.values(),
        key=lambda x: (-x["points"], -x["accepted_reviews"], -x["solution_improvements"], -x["total_reviews"]),
    )[:limit]
    for idx, item in enumerate(ranked, 1):
        item["rank"] = idx

    return {"count": len(ranked), "leaderboard": ranked}


# ---------------------------------------------------------------------------
# 3. Stage 4: Contestant Appeals / Disputes (CLI `gaia appeal` + Web)
# ---------------------------------------------------------------------------

class AppealCreatePayload(BaseModel):
    submission_type: str = Field(default="author", pattern="^(author|solve)$")
    submission_id: int = Field(..., ge=1)
    reason: str = Field(..., min_length=4, max_length=4000)
    checklist_codes: list[str] = Field(default_factory=list)
    evidence: str = Field(default="", max_length=8000)


@review_router.post("/appeals")
async def create_submission_appeal(
    payload: AppealCreatePayload,
    request: Request,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> Any:
    await require_user_agreement_confirmed(session, user)
    enforce_rate_limit(f"appeal:{user.id}", limit=15, window_sec=3600)
    if payload.submission_type == "author":
        target = await session.get(TaskPackageSubmission, payload.submission_id)
    else:
        target = await session.get(Submission, payload.submission_id)
    if target is None:
        raise HTTPException(status_code=404, detail="Submission not found")

    appeal = SubmissionAppeal(
        submission_type=payload.submission_type,
        submission_id=payload.submission_id,
        user_id=user.id,
        user_handle=user.handle,
        user_display_name=user.display_name or user.handle,
        reason=payload.reason.strip(),
        checklist_codes_json=[str(c).strip()[:32] for c in payload.checklist_codes if str(c).strip()][:12],
        evidence=payload.evidence.strip(),
        status="pending",
    )
    session.add(appeal)
    await session.commit()
    await session.refresh(appeal)
    return JSONResponse(status_code=201, content=_serialize_appeal(appeal))


@review_router.get("/appeals/mine")
async def list_my_appeals(
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    rows = (
        await session.execute(
            select(SubmissionAppeal)
            .where(SubmissionAppeal.user_id == user.id)
            .order_by(desc(SubmissionAppeal.created_at))
            .limit(50)
        )
    ).scalars().all()
    return {"count": len(rows), "appeals": [_serialize_appeal(a) for a in rows]}


# ---------------------------------------------------------------------------
# 4. Admin / Editor Endpoints (Stage 3/4 Arbitration, RSI Loop, Science Notes, Appeals, Refresh)
# ---------------------------------------------------------------------------

@review_router.get("/admin/reviews")
async def admin_list_reviews(
    status: str | None = Query(default=None),
    task_submission_id: int | None = Query(default=None),
    limit: int = Query(default=100, ge=1, le=300),
    principal: AdminPrincipal = Depends(require_admin_permission("admin:read")),
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    stmt = select(TaskCommunityReview, TaskPackageSubmission.title).join(
        TaskPackageSubmission, TaskPackageSubmission.id == TaskCommunityReview.task_submission_id, isouter=True
    )
    if status:
        stmt = stmt.where(TaskCommunityReview.status == status)
    if task_submission_id is not None:
        stmt = stmt.where(TaskCommunityReview.task_submission_id == task_submission_id)
    rows = (await session.execute(stmt.order_by(desc(TaskCommunityReview.created_at)).limit(limit))).all()
    return {
        "count": len(rows),
        "reviews": [_serialize_review(r, t) for r, t in rows],
    }


class AdjudicateReviewPayload(BaseModel):
    decision: str = Field(..., pattern="^(accepted|rejected|superseded)$")
    verdict_note: str = Field(default="", max_length=2000)
    score_penalty: float | None = Field(default=None, ge=0.0, le=100.0)
    reviewer_points: float | None = Field(default=None, ge=0.0, le=100.0)
    patch_code: str | None = Field(default=None, max_length=32)
    create_patch_rule: bool = False
    patch_title: str | None = Field(default=None, max_length=160)
    patch_description: str | None = Field(default=None, max_length=1000)


@review_router.post("/admin/reviews/{review_id}/adjudicate")
async def admin_adjudicate_review(
    review_id: int,
    payload: AdjudicateReviewPayload,
    principal: AdminPrincipal = Depends(require_admin_permission("admin:override")),
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    rev = await session.get(TaskCommunityReview, review_id)
    if rev is None:
        raise HTTPException(status_code=404, detail="Community review not found")
    pkg = await session.get(TaskPackageSubmission, rev.task_submission_id)
    gov_cfg, _, _, _ = await get_governance_config(session)

    before = _serialize_review(rev, pkg.title if pkg else None)
    now = utcnow()
    rev.status = payload.decision
    rev.verdict_note = payload.verdict_note.strip()
    rev.adjudicated_by = principal.actor
    rev.adjudicated_at = now

    created_rule = None
    if payload.decision == "accepted":
        penalty = float(
            payload.score_penalty
            if payload.score_penalty is not None
            else gov_cfg.get("default_penalty_points", 10.0)
        )
        r_pts = float(
            payload.reviewer_points
            if payload.reviewer_points is not None
            else gov_cfg.get("default_reviewer_points", 10.0)
        )
        rev.score_penalty = penalty
        rev.reviewer_points = r_pts
        patch_code = (payload.patch_code or "").strip().upper() or None
        rev.triggered_patch_code = patch_code

        if pkg is not None and penalty > 0:
            if outcome(pkg.status, pkg.review_json) != "settled":
                raise HTTPException(status_code=409, detail="Wait for a scientific decision before penalties")
            pkg.score_penalty_total = round(float(pkg.score_penalty_total or 0.0) + penalty, 2)
            pkg.score = round(max(0.0, float(pkg.score or 0.0) - penalty), 2)
            # Legacy grade thresholds do not apply to the new scientific S scale.
            if (pkg.review_json or {}).get("schema_version") == "3.0":
                pkg.grade = ""
            elif pkg.score >= 90:
                pkg.grade = "S"
            elif pkg.score >= 80:
                pkg.grade = "A"
            elif pkg.score >= 70:
                pkg.grade = "B"
            elif pkg.score >= 60:
                pkg.grade = "C"
            else:
                pkg.grade = "D"
            fb = list(pkg.checklist_feedback_json or [])
            fb.append(
                {
                    "code": patch_code or f"REV-{rev.id}",
                    "label": payload.patch_title or f"社区 Review #{rev.id} 核实扣分",
                    "delta": -penalty,
                    "reason": payload.verdict_note.strip() or rev.summary,
                    "source": "community_review",
                    "review_id": rev.id,
                }
            )
            pkg.checklist_feedback_json = fb

        # Award reviewer user skeptic_score as well
        reviewer = await session.get(User, rev.reviewer_user_id)
        if reviewer is not None:
            reviewer.skeptic_score = round(float(reviewer.skeptic_score or 0.0) + r_pts, 2)

        # Optionally feed signal back into RSI Loop patch rule table
        if payload.create_patch_rule and patch_code:
            existing_rule = (
                await session.execute(select(PipelinePatchRule).where(PipelinePatchRule.code == patch_code))
            ).scalar_one_or_none()
            if existing_rule is None:
                new_rule = PipelinePatchRule(
                    code=patch_code,
                    category="deduction",
                    title=(payload.patch_title or rev.title or f"RSI Patch {patch_code}")[:160],
                    description=(payload.patch_description or payload.verdict_note or rev.summary)[:1000],
                    default_delta=-abs(penalty),
                    enabled=True,
                    source_review_id=rev.id,
                    created_by=principal.actor,
                )
                session.add(new_rule)
                await session.flush()
                created_rule = _serialize_patch_rule(new_rule)
    else:
        rev.score_penalty = 0.0
        rev.reviewer_points = 0.0

    after = _serialize_review(rev, pkg.title if pkg else None)
    await _write_audit(
        session,
        actor=principal.actor,
        action=f"review.adjudicate.{payload.decision}",
        target_type="task_community_review",
        target_id=str(rev.id),
        reason=payload.verdict_note or f"Adjudicate review #{rev.id} -> {payload.decision}",
        before=before,
        after=after,
    )
    await session.commit()
    return {
        "ok": True,
        "review": after,
        "task_score_after": round(float(pkg.score), 2) if pkg else None,
        "created_patch_rule": created_rule,
    }


@review_router.get("/admin/rsi/patch-rules")
async def admin_list_patch_rules(
    principal: AdminPrincipal = Depends(require_admin_permission("admin:read")),
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    rows = (await session.execute(select(PipelinePatchRule).order_by(PipelinePatchRule.code))).scalars().all()
    return {"count": len(rows), "rules": [_serialize_patch_rule(r) for r in rows]}


class PatchRuleCreatePayload(BaseModel):
    code: str = Field(..., min_length=2, max_length=32)
    category: str = Field(default="deduction", pattern="^(deduction|veto|check|quality|taste)$")
    title: str = Field(..., min_length=2, max_length=160)
    description: str = Field(default="", max_length=1000)
    default_delta: float = Field(default=-5.0, ge=-100.0, le=0.0)
    enabled: bool = True
    source_review_id: int | None = None


@review_router.post("/admin/rsi/patch-rules")
async def admin_upsert_patch_rule(
    payload: PatchRuleCreatePayload,
    principal: AdminPrincipal = Depends(require_admin_permission("admin:pipeline:manage")),
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    code = payload.code.strip().upper()
    rule = (await session.execute(select(PipelinePatchRule).where(PipelinePatchRule.code == code))).scalar_one_or_none()
    before = _serialize_patch_rule(rule) if rule else {}
    if rule is None:
        rule = PipelinePatchRule(
            code=code,
            category=payload.category,
            title=payload.title.strip(),
            description=payload.description.strip(),
            default_delta=payload.default_delta,
            enabled=payload.enabled,
            source_review_id=payload.source_review_id,
            created_by=principal.actor,
        )
        session.add(rule)
        await session.flush()
    else:
        rule.category = payload.category
        rule.title = payload.title.strip()
        rule.description = payload.description.strip()
        rule.default_delta = payload.default_delta
        rule.enabled = payload.enabled
    after = _serialize_patch_rule(rule)
    await _write_audit(
        session,
        actor=principal.actor,
        action="rsi.patch_rule.upsert",
        target_type="pipeline_patch_rule",
        target_id=code,
        reason=f"Upsert RSI patch rule {code}: {rule.title}",
        before=before,
        after=after,
    )
    await session.commit()
    return {"ok": True, "rule": after}


@review_router.delete("/admin/rsi/patch-rules/{rule_id}")
async def admin_delete_patch_rule(
    rule_id: int,
    principal: AdminPrincipal = Depends(require_admin_permission("admin:pipeline:manage")),
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    rule = await session.get(PipelinePatchRule, rule_id)
    if rule is None:
        raise HTTPException(status_code=404, detail="Patch rule not found")
    before = _serialize_patch_rule(rule)
    await session.delete(rule)
    await _write_audit(
        session,
        actor=principal.actor,
        action="rsi.patch_rule.delete",
        target_type="pipeline_patch_rule",
        target_id=str(rule_id),
        reason=f"Delete RSI patch rule {before.get('code')}",
        before=before,
        after={},
    )
    await session.commit()
    return {"ok": True, "deleted_id": rule_id}


@review_router.get("/admin/governance")
async def admin_get_governance(
    principal: AdminPrincipal = Depends(require_admin_permission("admin:read")),
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    cfg, ver, updated_by, updated_at = await get_governance_config(session)
    runs = (
        await session.execute(select(LeaderboardRefreshRun).order_by(desc(LeaderboardRefreshRun.id)).limit(10))
    ).scalars().all()
    hour = int(cfg.get("daily_refresh_hour", 18))
    minute = int(cfg.get("daily_refresh_minute", 0))
    return {
        "version": ver,
        "updated_by": updated_by,
        "updated_at": _iso(updated_at),
        "governance": cfg,
        "next_refresh_at": compute_next_refresh_iso(hour, minute),
        "recent_refresh_runs": [
            {
                "id": r.id,
                "trigger_type": r.trigger_type,
                "triggered_by": r.triggered_by,
                "schedule_time": r.schedule_time,
                "solve_entries_count": r.solve_entries_count,
                "author_entries_count": r.author_entries_count,
                "reviewer_entries_count": r.reviewer_entries_count,
                "refreshed_at": _iso(r.created_at),
            }
            for r in runs
        ],
    }


class GovernanceUpdatePayload(BaseModel):
    governance: dict[str, Any]
    reason: str = Field(default="更新 Review 窗口与治理配置", max_length=500)


@review_router.put("/admin/governance")
async def admin_update_governance(
    payload: GovernanceUpdatePayload,
    principal: AdminPrincipal = Depends(require_admin_permission("admin:pipeline:manage")),
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    before, after, ver, updated_at = await save_governance_config(
        session, payload.governance, actor=principal.actor
    )
    await _write_audit(
        session,
        actor=principal.actor,
        action="governance.update",
        target_type="review_governance",
        target_id=f"v{ver}",
        reason=payload.reason,
        before=before,
        after=after,
    )
    await session.commit()
    return {"ok": True, "version": ver, "updated_at": _iso(updated_at), "governance": after}


@review_router.post("/admin/leaderboard/refresh")
async def admin_trigger_leaderboard_refresh(
    principal: AdminPrincipal = Depends(require_admin_permission("admin:pipeline:manage")),
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    result = await execute_leaderboard_refresh(
        session, trigger_type="manual", triggered_by=principal.actor
    )
    await _write_audit(
        session,
        actor=principal.actor,
        action="leaderboard.refresh.manual",
        target_type="leaderboard",
        target_id=str(result["id"]),
        reason="管理员手动触发全榜单刷新",
        before={},
        after=result,
    )
    await session.commit()
    return {"ok": True, "refresh": result}


@review_router.get("/admin/science-notes")
async def admin_list_science_notes(
    task_submission_id: int | None = Query(default=None),
    limit: int = Query(default=100, ge=1, le=300),
    principal: AdminPrincipal = Depends(require_admin_permission("admin:read")),
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    stmt = select(ScientificTeamNote)
    if task_submission_id is not None:
        stmt = stmt.where(ScientificTeamNote.task_submission_id == task_submission_id)
    rows = (await session.execute(stmt.order_by(desc(ScientificTeamNote.created_at)).limit(limit))).scalars().all()
    return {"count": len(rows), "notes": [_serialize_science_note(n) for n in rows]}


class ScienceNoteCreatePayload(BaseModel):
    task_submission_id: int | None = None
    role: str = Field(default="scientist", pattern="^(editor|scientist|reviewer)$")
    note_type: str = Field(default="review_opinion", pattern="^(review_opinion|revision_suggestion|assignment|retrospective)$")
    assignee: str = Field(default="", max_length=64)
    status: str = Field(default="open", pattern="^(open|in_progress|resolved)$")
    content: str = Field(..., min_length=2, max_length=4000)


@review_router.post("/admin/science-notes")
async def admin_create_science_note(
    payload: ScienceNoteCreatePayload,
    principal: AdminPrincipal = Depends(require_admin_permission("admin:override")),
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    note = ScientificTeamNote(
        task_submission_id=payload.task_submission_id,
        author_name=principal.actor,
        role=payload.role,
        note_type=payload.note_type,
        assignee=payload.assignee.strip(),
        status=payload.status,
        content=payload.content.strip(),
    )
    session.add(note)
    await session.flush()
    out = _serialize_science_note(note)
    await _write_audit(
        session,
        actor=principal.actor,
        action="science_note.create",
        target_type="scientific_team_note",
        target_id=str(note.id),
        reason=f"Add {note.note_type} note",
        before={},
        after=out,
    )
    await session.commit()
    return {"ok": True, "note": out}


class ScienceNotePatchPayload(BaseModel):
    status: str | None = Field(default=None, pattern="^(open|in_progress|resolved)$")
    assignee: str | None = Field(default=None, max_length=64)
    content: str | None = Field(default=None, min_length=2, max_length=4000)


@review_router.patch("/admin/science-notes/{note_id}")
async def admin_update_science_note(
    note_id: int,
    payload: ScienceNotePatchPayload,
    principal: AdminPrincipal = Depends(require_admin_permission("admin:override")),
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    note = await session.get(ScientificTeamNote, note_id)
    if note is None:
        raise HTTPException(status_code=404, detail="Science team note not found")
    before = _serialize_science_note(note)
    if payload.status is not None:
        note.status = payload.status
    if payload.assignee is not None:
        note.assignee = payload.assignee.strip()
    if payload.content is not None:
        note.content = payload.content.strip()
    after = _serialize_science_note(note)
    await _write_audit(
        session,
        actor=principal.actor,
        action="science_note.update",
        target_type="scientific_team_note",
        target_id=str(note.id),
        reason=f"Update science note #{note.id}",
        before=before,
        after=after,
    )
    await session.commit()
    return {"ok": True, "note": after}


@review_router.get("/admin/appeals")
async def admin_list_appeals(
    status: str | None = Query(default=None),
    limit: int = Query(default=100, ge=1, le=300),
    principal: AdminPrincipal = Depends(require_admin_permission("admin:read")),
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    stmt = select(SubmissionAppeal)
    if status:
        stmt = stmt.where(SubmissionAppeal.status == status)
    rows = (await session.execute(stmt.order_by(desc(SubmissionAppeal.created_at)).limit(limit))).scalars().all()
    return {"count": len(rows), "appeals": [_serialize_appeal(a) for a in rows]}


class AppealResolvePayload(BaseModel):
    status: str = Field(..., pattern="^(under_review|upheld|dismissed)$")
    editor_response: str = Field(..., min_length=2, max_length=2000)
    score_adjustment: float = Field(default=0.0, ge=-100.0, le=100.0)


@review_router.post("/admin/appeals/{appeal_id}/resolve")
async def admin_resolve_appeal(
    appeal_id: int,
    payload: AppealResolvePayload,
    principal: AdminPrincipal = Depends(require_admin_permission("admin:override")),
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    appeal = await session.get(SubmissionAppeal, appeal_id)
    if appeal is None:
        raise HTTPException(status_code=404, detail="Appeal not found")
    before = _serialize_appeal(appeal)
    appeal.status = payload.status
    appeal.editor_response = payload.editor_response.strip()
    appeal.score_adjustment = payload.score_adjustment
    appeal.resolved_by = principal.actor
    appeal.resolved_at = utcnow()

    if payload.status == "upheld" and payload.score_adjustment != 0.0 and appeal.submission_type == "author":
        pkg = await session.get(TaskPackageSubmission, appeal.submission_id)
        if pkg is not None:
            pkg.score = round(max(0.0, min(100.0, float(pkg.score or 0.0) + payload.score_adjustment)), 2)
            fb = list(pkg.checklist_feedback_json or [])
            fb.append(
                {
                    "code": f"APPEAL-{appeal.id}",
                    "label": "异议复核调分",
                    "delta": payload.score_adjustment,
                    "reason": payload.editor_response.strip(),
                    "source": "appeal",
                }
            )
            pkg.checklist_feedback_json = fb

    after = _serialize_appeal(appeal)
    await _write_audit(
        session,
        actor=principal.actor,
        action=f"appeal.resolve.{payload.status}",
        target_type="submission_appeal",
        target_id=str(appeal.id),
        reason=payload.editor_response.strip(),
        before=before,
        after=after,
    )
    await session.commit()
    return {"ok": True, "appeal": after}
