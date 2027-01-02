"""Task-authoring track API: minimal package, upload, async review pipeline, scores, CLI downloads."""

from __future__ import annotations

import asyncio
import hashlib
import logging
import re
import secrets
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Depends, Header, HTTPException, Request
from pydantic import BaseModel, Field
from fastapi.responses import FileResponse, JSONResponse, PlainTextResponse, Response
from sqlalchemy import desc, select
from sqlalchemy.ext.asyncio import AsyncSession

from backend.app.services.authoring_outcome import WAITING, bank_eligible, outcome, result_fields, visible_review
from backend.app.api.v1.deps import get_current_user, get_optional_user, require_connect_permission
from backend.app.config import settings
from backend.app.db import session as db_session
from backend.app.db.models import TaskPackageSubmission, User, utcnow
from backend.app.utils.time import iso_beijing
from backend.app.db.session import get_session
from backend.app.services.agreements import require_user_agreement_confirmed
from backend.app.services.connect_auth import (
    check_connect_authz,
    has_connect_admin_capability,
    is_connect_configured,
)
from backend.app.services.pipeline_config import get_active_pipeline_config
from backend.app.services.review_governance import (
    build_checklist_feedback,
    compute_task_dedup,
    extract_dedup_corpus,
    get_governance_config,
)
from backend.app.services.teams import get_team_map_for_users
from backend.app.services.rate_limit import client_ip, enforce_rate_limit
from backend.app.services.storage import LocalArtifactStore
from backend.app.services.task_authoring import (
    ALLOWED_TARGET_TRACKS,
    HARBOR_WHEEL_FILENAME,
    build_agent_prompt,
    build_minimal_zip,
    build_spec_payload,
    extract_package_files,
    get_minimal_files,
    review_task_package,
)
from backend.app.services.task_ci_intake import push_task_package_to_ci

router = APIRouter(prefix="/api/v1")
_store = LocalArtifactStore(settings.artifacts_dir)
_REPO_ROOT = Path(__file__).resolve().parents[4]
_WHEEL_CANDIDATES = [
    Path(__file__).resolve().parents[2] / "static_cli" / HARBOR_WHEEL_FILENAME,
    _REPO_ROOT / "frontend" / "public" / "cli" / HARBOR_WHEEL_FILENAME,
    _REPO_ROOT / "frontend" / "dist" / "cli" / HARBOR_WHEEL_FILENAME,
]
_WHEEL_PATH = next((p for p in _WHEEL_CANDIDATES if p.is_file()), _WHEEL_CANDIDATES[0])


def _origin_from_request(request: Request) -> str:
    fwd_host = request.headers.get("x-forwarded-host") or ""
    fwd_proto = request.headers.get("x-forwarded-proto") or "https"
    if fwd_host:
        return f"{fwd_proto}://{fwd_host}"
    host = request.headers.get("host")
    if host:
        return f"{request.url.scheme}://{host}"
    return "https://astro.deltae.tech"


def _iso(dt: datetime | None) -> str | None:
    return iso_beijing(dt)


def _is_pending_review(review: dict[str, Any] | None) -> bool:
    return outcome("COMPLETED", review) in WAITING


def _serialize_package(
    pkg: TaskPackageSubmission,
    author: User | None = None,
    viewer: User | None = None,
    *,
    include_review: bool = True,
    team_info: dict[str, Any] | None = None,
) -> dict[str, Any]:
    raw_review = pkg.review_json if isinstance(pkg.review_json, dict) else {}
    internal = bool(viewer and viewer.role in {"admin", "expert"})
    review = visible_review(pkg, internal=internal)
    if not internal and not (viewer and viewer.id == pkg.user_id):
        sci_public = review.get("scientific_review")
        if isinstance(sci_public, dict):
            sci_public.pop("screening", None)
    if include_review:
        review_payload: dict[str, Any] = review
    else:
        review_payload = {
            k: review.get(k)
            for k in (
                "schema_version",
                "score",
                "grade",
                "passed",
                "critical_ok",
                "summary",
                "stages",
                "scoring_basis",
                "gate_score",
                "gate_passed",
                "format_gate",
                "paper_asset",
                "pending_review",
                "review_status",
            )
            if k in review
        }
        sci = review.get("scientific_review")
        if isinstance(sci, dict):
            review_payload["scientific_review"] = {key: sci.get(key) for key in ("status", "summary")}
    in_bank = bank_eligible(pkg)
    can_download = bool(in_bank or (viewer and (viewer.id == pkg.user_id or viewer.role in {"admin", "expert"})))
    checklist = pkg.checklist_feedback_json if isinstance(pkg.checklist_feedback_json, list) and pkg.checklist_feedback_json else build_checklist_feedback(raw_review)
    dyn_eval = raw_review.get("dynamic_eval") if isinstance(raw_review.get("dynamic_eval"), dict) else {}
    return {
        "id": pkg.id,
        "user_id": pkg.user_id,
        "author": {
            "handle": author.handle if author else None,
            "display_name": author.display_name if author else None,
        }
        if author
        else None,
        "team_id": team_info["team_id"] if team_info and team_info["team_id"] > 0 else None,
        "team_name": team_info["team_name"] if team_info else None,
        "title": pkg.title,
        "task_slug": pkg.task_slug,
        "target_track": pkg.target_track,
        "description": pkg.description or "",
        "package_filename": pkg.package_filename,
        "package_bytes": pkg.package_bytes,
        "package_sha256": pkg.package_sha256,
        "status": pkg.status,
        **result_fields(pkg),
        "oracle_reward": dyn_eval.get("oracle_reward"),
        "verifier_mode": dyn_eval.get("verifier_mode"),
        "parent_submission_id": pkg.parent_submission_id,
        "version_tag": pkg.version_tag or "v1",
        "tags": pkg.tags_json if isinstance(pkg.tags_json, list) else [],
        "dedup": pkg.dedup_json if isinstance(pkg.dedup_json, dict) else None,
        "checklist_feedback": checklist if in_bank or internal else [],
        "in_public_bank": in_bank,
        "effective_submission": bool(pkg.effective_submission if pkg.effective_submission is not None else True),
        "score_penalty_total": round(float(pkg.score_penalty_total or 0.0), 2),
        "error_message": pkg.error_message,
        "created_at": _iso(pkg.created_at),
        "reviewed_at": _iso(pkg.reviewed_at),
        "review": review_payload,
        "can_download": can_download,
        "download_url": (
            f"/api/v1/task-authoring/bank/{pkg.id}/bundle"
            if in_bank
            else f"/api/v1/task-authoring/submissions/{pkg.id}/package"
        ),
    }


_logger = logging.getLogger(__name__)


async def run_task_package_review(package_id: int, *, force: bool = False) -> None:
    """Background queue job: run static preflight, then dispatch to internal sandbox CI."""
    async with db_session.AsyncSessionLocal() as session:
        pkg = await session.get(TaskPackageSubmission, package_id)
        if pkg is None:
            return
        existing_review = pkg.review_json if isinstance(pkg.review_json, dict) else {}
        if not force and pkg.status == "RUNNING" and existing_review.get("_internal_ci_dispatched"):
            return
        pkg.status = "RUNNING"
        pkg.in_public_bank = False
        pkg.error_message = None
        await session.commit()
        try:
            path = Path(pkg.package_uri)
            data = path.read_bytes()
            pipe_cfg, pipe_ver, _, _ = await get_active_pipeline_config(session)
            review = review_task_package(
                data,
                pkg.package_filename,
                max_bytes=settings.max_upload_bytes,
                pipeline_config=pipe_cfg,
                config_version=pipe_ver,
            )

            if settings.task_ci_enabled and review.get("critical_ok"):
                files, _ = extract_package_files(data, pkg.package_filename)
                callback_url = f"{settings.public_base_url.rstrip('/')}/api/v1/internal/task-authoring/ci-callback"
                await asyncio.to_thread(
                    push_task_package_to_ci,
                    repo_url=settings.task_ci_repo_url,
                    git_user=settings.task_ci_git_user,
                    git_token=settings.task_ci_git_token,
                    callback_url=callback_url,
                    package_id=pkg.id,
                    task_slug=pkg.task_slug,
                    target_track=pkg.target_track,
                    title=pkg.title,
                    package_sha256=pkg.package_sha256,
                    files=files,
                    pipeline_config=pipe_cfg,
                    pipeline_config_version=pipe_ver,
                )
                pending_review = dict(review)
                pending_review["summary"] = "静态预检通过，正在进行沙箱动态质检与评分，请稍后刷新状态。"
                pending_review["_internal_ci_dispatched"] = True
                pkg.review_json = pending_review
                pkg.status = "RUNNING"
                pkg.error_message = None
            else:
                # A local static check cannot issue a scientific result.
                review["gate_score"] = review.get("score")
                review.update(score=None, grade=None, passed=False, rankable=False,
                              review_status="provisional" if review.get("critical_ok") else "gate_failed")
                pkg.review_json = review
                pkg.score, pkg.grade, pkg.passed = 0.0, "", False
                pkg.status = "COMPLETED"
                pkg.error_message = None
                pkg.reviewed_at = utcnow()
        except Exception as exc:  # pragma: no cover - defensive persistence
            _logger.exception("Task package #%s review/dispatch failed", package_id)
            pkg.status = "FAILED"
            pkg.error_message = "题目质检调度失败，请稍后重试" if settings.task_ci_enabled else str(exc)[:500]
            pkg.reviewed_at = utcnow()
        await session.commit()


@router.get("/task-authoring/spec")
async def task_authoring_spec(request: Request) -> dict[str, Any]:
    return build_spec_payload(_origin_from_request(request))


@router.get("/task-authoring/prompt", response_class=PlainTextResponse)
async def task_authoring_prompt(request: Request) -> str:
    return build_agent_prompt(_origin_from_request(request))


@router.get("/task-authoring/minimal")
async def task_authoring_minimal() -> dict[str, Any]:
    files = get_minimal_files()
    return {
        "task_id": "minimal-astro-task",
        "filename": "minimal-task-package.zip",
        "files": [{"path": k, "content": v} for k, v in files.items()],
        "download_url": "/api/v1/task-authoring/minimal.zip",
    }


@router.get("/task-authoring/minimal.zip")
async def task_authoring_minimal_zip() -> Response:
    data = build_minimal_zip()
    return Response(
        content=data,
        media_type="application/zip",
        headers={
            "Content-Disposition": 'attachment; filename="minimal-task-package.zip"',
            "Cache-Control": "public, max-age=300",
        },
    )


@router.get("/task-authoring/harbor-cli")
async def task_authoring_harbor_cli() -> FileResponse:
    wheel_path = next((p for p in _WHEEL_CANDIDATES if p.is_file()), _WHEEL_PATH)
    if not wheel_path.is_file():
        raise HTTPException(status_code=404, detail="Harbor CLI wheel not found")
    return FileResponse(
        path=str(wheel_path),
        media_type="application/octet-stream",
        filename=HARBOR_WHEEL_FILENAME,
        headers={"Cache-Control": "public, max-age=300"},
    )


@router.post("/task-authoring/submissions")
async def create_task_package_submission(
    request: Request,
    user: User = Depends(require_connect_permission("competition:submit", required_scope="competition:submit")),
    session: AsyncSession = Depends(get_session),
) -> Any:
    await require_user_agreement_confirmed(session, user)
    enforce_rate_limit(f"task_upload:{user.id}", limit=20, window_sec=3600)
    enforce_rate_limit(f"task_upload_ip:{client_ip(request)}", limit=60, window_sec=3600)
    ctype = (request.headers.get("content-type") or "").lower()
    if "multipart/form-data" not in ctype and "application/x-www-form-urlencoded" not in ctype:
        raise HTTPException(status_code=400, detail="Upload must use multipart/form-data with package_file")

    form = await request.form()
    gov_cfg, _, _, _ = await get_governance_config(session)
    raw_parent = str(form.get("parent_submission_id") or form.get("review_of_id") or "").strip()
    parent_submission_id: int | None = None
    if raw_parent:
        try:
            parent_submission_id = int(raw_parent)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail="parent_submission_id must be an integer") from exc

    if gov_cfg.get("submission_frozen") and parent_submission_id is None:
        reason = gov_cfg.get("freeze_reason") or "当前处于集中 Review 窗口，新题提交已冻结（仅开放社区 Review）"
        raise HTTPException(status_code=423, detail=reason)

    package_file = form.get("package_file")
    if package_file is None or not hasattr(package_file, "read"):
        raise HTTPException(status_code=400, detail="Missing package_file")

    title = str(form.get("title") or "").strip()
    if not (2 <= len(title) <= 200):
        raise HTTPException(status_code=400, detail="title must be 2-200 characters")
    target_track = str(form.get("target_track") or "new-track").strip()
    if target_track not in ALLOWED_TARGET_TRACKS:
        raise HTTPException(status_code=400, detail=f"Invalid target_track; allowed: {', '.join(ALLOWED_TARGET_TRACKS)}")
    description = str(form.get("description") or "").strip()
    if len(description) > 2000:
        raise HTTPException(status_code=400, detail="description must be <= 2000 characters")

    raw_filename = str(getattr(package_file, "filename", "") or "package.zip").strip()
    base_filename = Path(raw_filename.replace("\\", "/")).name
    if not base_filename.lower().endswith((".zip", ".tar.gz", ".tgz")):
        raise HTTPException(status_code=400, detail="package_file must be .zip, .tar.gz, or .tgz")
    data = await package_file.read(settings.max_upload_bytes + 1)
    if len(data) > settings.max_upload_bytes:
        raise HTTPException(status_code=413, detail="Task package exceeds 10 MB upload limit")
    if not data:
        raise HTTPException(status_code=400, detail="Task package is empty")

    safe_filename = re.sub(r"[^A-Za-z0-9._-]+", "_", base_filename)[:100] or "package.zip"
    if not safe_filename.lower().endswith((".zip", ".tar.gz", ".tgz")):
        safe_filename += ".zip"
    saved_path = _store.save_bytes(
        f"task_authoring/{user.id}_{secrets.token_hex(6)}_{safe_filename}",
        data,
    )

    raw_slug = str(form.get("task_slug") or "").strip().lower()
    slug = re.sub(r"[^a-z0-9-]+", "-", raw_slug).strip("-")[:64]
    if not slug:
        slug = f"task-{secrets.token_hex(3)}"

    sha256 = hashlib.sha256(data).hexdigest()
    corpus_text, paper_info = extract_dedup_corpus(data, base_filename, title, description)
    dedup_result = await compute_task_dedup(
        session,
        package_sha256=sha256,
        title=title,
        description=description,
        corpus_text=corpus_text,
        paper_info=paper_info,
        threshold=float(gov_cfg.get("dedup_threshold", 0.80)),
        parent_submission_id=parent_submission_id,
    )
    is_effective = not bool(dedup_result.get("is_duplicate"))

    # Effective submission cap check (when enabled in governance config)
    max_eff = int(gov_cfg.get("max_effective_submissions", 3))
    if max_eff > 0 and gov_cfg.get("enforce_effective_cap") and is_effective and parent_submission_id is None:
        prior_eff = (
            await session.execute(
                select(TaskPackageSubmission.id).where(
                    TaskPackageSubmission.user_id == user.id,
                    TaskPackageSubmission.effective_submission.is_(True),
                    TaskPackageSubmission.status != "FAILED",
                )
            )
        ).scalars().all()
        if len(prior_eff) >= max_eff:
            raise HTTPException(
                status_code=429,
                detail=f"已达到有效提交上限（{max_eff} 次去重有效提交）",
            )

    version_tag = str(form.get("version_tag") or "").strip()[:32]
    tags: list[str] = []
    raw_tags = str(form.get("tags") or "").strip()
    if raw_tags:
        tags = [t.strip()[:32] for t in raw_tags.split(",") if t.strip()][:10]
    if paper_info.get("format") == "pdf" and "paper-pdf" not in tags:
        tags.append("paper-pdf")
    if parent_submission_id is not None:
        if "review-fork" not in tags:
            tags.append("review-fork")
        if not version_tag:
            siblings = (
                await session.execute(
                    select(TaskPackageSubmission.id).where(
                        TaskPackageSubmission.parent_submission_id == parent_submission_id
                    )
                )
            ).scalars().all()
            version_tag = f"v{len(siblings) + 2}"
    elif not version_tag:
        version_tag = "v1"

    pkg = TaskPackageSubmission(
        user_id=user.id,
        title=title,
        task_slug=slug,
        target_track=target_track,
        description=description,
        package_filename=base_filename[:200],
        package_uri=str(saved_path),
        package_bytes=len(data),
        package_sha256=sha256,
        status="QUEUED",
        score=0.0,
        grade="D",
        passed=False,
        parent_submission_id=parent_submission_id,
        version_tag=version_tag,
        tags_json=tags,
        dedup_json=dedup_result,
        effective_submission=is_effective,
        in_public_bank=False,
    )
    session.add(pkg)
    await session.commit()
    await session.refresh(pkg)

    queue = request.app.state.task_queue
    await queue.enqueue(lambda pid=pkg.id: run_task_package_review(pid))

    payload = {
        "submission_id": pkg.id,
        "id": pkg.id,
        "status": pkg.status,
        "task_slug": pkg.task_slug,
        "target_track": pkg.target_track,
        "version_tag": pkg.version_tag,
        "parent_submission_id": pkg.parent_submission_id,
        "tags": pkg.tags_json,
        "dedup": dedup_result,
        "effective_submission": is_effective,
        "package_sha256": sha256,
        "poll_url": f"/api/v1/task-authoring/submissions/{pkg.id}",
    }
    return JSONResponse(status_code=202, content=payload)


@router.get("/task-authoring/submissions")
async def list_task_package_submissions(
    request: Request,
    viewer: User | None = Depends(get_optional_user),
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    rows = (
        await session.execute(
            select(TaskPackageSubmission, User)
            .join(User, User.id == TaskPackageSubmission.user_id, isouter=True)
            .order_by(desc(TaskPackageSubmission.created_at))
            .limit(60)
        )
    ).all()
    team_map = await get_team_map_for_users(session)
    mine = sum(1 for pkg, _ in rows if viewer is not None and pkg.user_id == viewer.id)
    return {
        "authenticated": viewer is not None,
        "count": len(rows),
        "mine_count": mine,
        "submissions": [
            _serialize_package(pkg, author, viewer, include_review=False, team_info=team_map.get(pkg.user_id))
            for pkg, author in rows
        ],
    }


@router.get("/task-authoring/leaderboard")
async def task_authoring_leaderboard(
    dedup: bool = True,
    viewer: User | None = Depends(get_optional_user),
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    rows = (
        await session.execute(
            select(TaskPackageSubmission, User)
            .join(User, User.id == TaskPackageSubmission.user_id, isouter=True)
            .where(TaskPackageSubmission.status == "COMPLETED")
            .order_by(desc(TaskPackageSubmission.score), desc(TaskPackageSubmission.reviewed_at))
        )
    ).all()
    owner_by_id = {
        int(getattr(pkg, "id")): int(getattr(pkg, "user_id"))
        for pkg, _ in rows
        if getattr(pkg, "id", None) is not None and getattr(pkg, "user_id", None) is not None
    }
    parent_map = {
        int(getattr(pkg, "id")): getattr(pkg, "parent_submission_id", None)
        for pkg, _ in rows
        if getattr(pkg, "id", None) is not None
    }
    missing_parents = {int(pid) for pid in parent_map.values() if pid is not None and int(pid) not in owner_by_id}
    if missing_parents:
        extra_rows = (
            await session.execute(
                select(TaskPackageSubmission.id, TaskPackageSubmission.user_id, TaskPackageSubmission.parent_submission_id)
                .where(TaskPackageSubmission.id.in_(missing_parents))
            )
        ).all()
        for row_item in extra_rows:
            if len(row_item) == 3:
                pid, uid, par = row_item
                owner_by_id[int(pid)] = int(uid)
                parent_map[int(pid)] = par

    def _root_id_of(pkg_id: int) -> int:
        cur = pkg_id
        seen: set[int] = set()
        while parent_map.get(cur) and cur not in seen:
            seen.add(cur)
            cur = int(parent_map[cur])
        return cur

    def _is_third_party_fork(pkg: TaskPackageSubmission) -> bool:
        par_id = getattr(pkg, "parent_submission_id", None)
        if par_id is None:
            return False
        pkg_id = getattr(pkg, "id", None)
        if pkg_id is None:
            return False
        root_id = _root_id_of(int(pkg_id))
        root_owner = owner_by_id.get(root_id)
        pkg_uid = getattr(pkg, "user_id", None)
        if root_owner is not None and root_owner != pkg_uid:
            return True
        tags = getattr(pkg, "tags_json", None)
        return isinstance(tags, list) and "review-fork" in tags and root_owner != pkg_uid

    # Protect original authors on the "提出问题榜": third-party forks belong to the Solution Improvers board.
    ranked_rows = [
        (pkg, author)
        for pkg, author in rows
        if outcome(pkg.status, pkg.review_json) == "settled" and not _is_third_party_fork(pkg)
    ]
    pending_rows = [
        (pkg, author)
        for pkg, author in rows
        if _is_pending_review(pkg.review_json) and not _is_third_party_fork(pkg)
    ]
    provisional_rows = [
        (pkg, author)
        for pkg, author in rows
        if outcome(pkg.status, pkg.review_json) == "provisional" and not _is_third_party_fork(pkg)
    ]

    def _dedup_rows(items: list[tuple[TaskPackageSubmission, User]]) -> list[tuple[TaskPackageSubmission, User]]:
        parent_by_id = {pkg.id: pkg.parent_submission_id for pkg, _ in items}
        referenced_parents = {int(pid) for pid in parent_by_id.values() if pid is not None}

        def _lineage_key(pkg: TaskPackageSubmission) -> str:
            cur = pkg.id
            seen: set[int] = set()
            while parent_by_id.get(cur) and cur not in seen:
                seen.add(cur)
                cur = int(parent_by_id[cur])
            if cur != pkg.id or pkg.parent_submission_id or cur in referenced_parents:
                return f"root:{cur}"
            slug = (pkg.task_slug or "").strip().lower()
            if slug:
                return f"u{pkg.user_id}:slug:{slug}"
            title = (pkg.title or "").strip().lower()
            if title:
                return f"u{pkg.user_id}:title:{title}"
            return f"id:{pkg.id}"

        seen_keys: set[str] = set()
        deduped = []
        for pkg, author in items:
            lk = _lineage_key(pkg)
            if lk in seen_keys:
                continue
            seen_keys.add(lk)
            deduped.append((pkg, author))
        return deduped

    if dedup:
        ranked_rows = _dedup_rows(ranked_rows)[:50]
        pending_rows = _dedup_rows(pending_rows)[:50]
    else:
        ranked_rows = ranked_rows[:50]
        pending_rows = pending_rows[:50]
    team_map = await get_team_map_for_users(session)
    return {
        "count": len(ranked_rows),
        "pending_review_count": len(pending_rows),
        "provisional": [
            _serialize_package(pkg, author, viewer, include_review=False, team_info=team_map.get(pkg.user_id))
            for pkg, author in (_dedup_rows(provisional_rows) if dedup else provisional_rows)[:50]
        ],
        "dedup": dedup,
        "leaderboard": [
            _serialize_package(pkg, author, viewer, include_review=False, team_info=team_map.get(pkg.user_id))
            for pkg, author in ranked_rows
        ],
        "pending_review": [
            _serialize_package(pkg, author, viewer, include_review=False, team_info=team_map.get(pkg.user_id))
            for pkg, author in pending_rows
        ],
    }


@router.get("/task-authoring/submissions/{package_id}")
async def get_task_package_submission(
    package_id: int,
    viewer: User | None = Depends(get_optional_user),
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    pkg = await session.get(TaskPackageSubmission, package_id)
    if pkg is None:
        raise HTTPException(status_code=404, detail="Task package submission not found")
    author = await session.get(User, pkg.user_id)
    return _serialize_package(pkg, author, viewer, include_review=True)


@router.get("/task-authoring/submissions/{package_id}/package")
async def download_task_package(
    package_id: int,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> FileResponse:
    pkg = await session.get(TaskPackageSubmission, package_id)
    if pkg is None:
        raise HTTPException(status_code=404, detail="Task package submission not found")
    can_download = user.id == pkg.user_id or user.role in {"admin", "expert"}
    if not can_download and user.connect_sub and is_connect_configured():
        pdp_status, pdp_body = await check_connect_authz(
            user_id=user.connect_sub,
            permissions=["admin:read"],
            mode="any",
        )
        if pdp_status == 200:
            can_download = has_connect_admin_capability(
                "admin:read",
                app_permissions=list(pdp_body.get("appPermissions") or []),
                app_denied_permissions=list(pdp_body.get("deniedPermissions") or []),
                app_roles=list(pdp_body.get("appRoles") or []),
                global_roles=list(pdp_body.get("globalRoles") or []),
                token_scoped=bool(pdp_body.get("tokenScoped", False)),
                allow_admin_role_fallback=settings.admin_allow_connect_admin_role,
            )
    if not can_download:
        raise HTTPException(status_code=403, detail="Only the submitter or an authorized reviewer/admin can download this package")
    path = Path(pkg.package_uri)
    if not path.is_file():
        raise HTTPException(status_code=404, detail="Package file not found on disk")
    return FileResponse(
        path=str(path),
        media_type="application/octet-stream",
        filename=pkg.package_filename,
        headers={"Cache-Control": "private, max-age=60"},
    )


_ALLOWED_REVIEW_KEYS = {
    "schema_version",
    "pipeline_version",
    "package_sha256",
    "rubrics_version",
    "rankable",
    "mode",
    "score",
    "grade",
    "passed",
    "critical_ok",
    "summary",
    "stages",
    "checks",
    "dynamic_eval",
    "scientific_review",
    "scoring_basis",
    "gate_score",
    "gate_passed",
    "format_gate",
    "paper_asset",
    "pending_review",
    "review_status",
}


class InternalCICallbackPayload(BaseModel):
    package_id: int
    status: str = Field(..., pattern="^(RUNNING|COMPLETED|FAILED)$")
    score: float | None = None
    grade: str | None = None
    passed: bool | None = None
    stage: str | None = None
    message: str | None = None
    error_message: str | None = None
    review: dict[str, Any] | None = None


@router.post("/internal/task-authoring/ci-callback", include_in_schema=False)
async def internal_task_authoring_ci_callback(
    payload: InternalCICallbackPayload,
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

    pkg = await session.get(TaskPackageSubmission, payload.package_id)
    if pkg is None:
        raise HTTPException(status_code=404, detail="Task package submission not found")

    if payload.status == "RUNNING":
        if pkg.status in {"QUEUED", "RUNNING"}:
            cur = dict(pkg.review_json) if isinstance(pkg.review_json, dict) else {}
            if payload.message:
                cur["summary"] = payload.message[:300]
            cur["_internal_ci_dispatched"] = True
            pkg.review_json = cur
            pkg.status = "RUNNING"
    elif payload.status == "COMPLETED":
        sanitized_review = (
            {k: v for k, v in payload.review.items() if k in _ALLOWED_REVIEW_KEYS}
            if isinstance(payload.review, dict)
            else {}
        )
        if sanitized_review.get("schema_version") == "3.0":
            if sanitized_review.get("package_sha256") != pkg.package_sha256:
                raise HTTPException(status_code=422, detail="Review does not match the uploaded package")
            # Never let inconsistent envelope fields override a signed-off result.
            if (payload.score != sanitized_review.get("score") or payload.passed != sanitized_review.get("passed")
                    or payload.grade != sanitized_review.get("grade")):
                raise HTTPException(status_code=422, detail="Inconsistent scientific review envelope")
            if sanitized_review.get("review_status") == "settled":
                if (outcome("COMPLETED", sanitized_review) != "settled"
                        or sanitized_review["scientific_review"].get("version") != pkg.package_sha256):
                    raise HTTPException(status_code=422, detail="Missing or stale panel decision")
        state = outcome("COMPLETED", sanitized_review)
        if state != "settled":
            # Numeric database columns predate nullable public results.
            sanitized_review.update(score=None, grade=None, passed=False, rankable=False, review_status=state)
            pkg.score, pkg.grade, pkg.passed = 0.0, ("待复核" if state in WAITING else ""), False
        else:
            value = payload.score if payload.score is not None else sanitized_review.get("score")
            if value is None:
                raise HTTPException(status_code=422, detail="Settlement requires a score")
            pkg.score = float(value)
            pkg.grade = str(payload.grade or sanitized_review.get("grade") or "")[:4]
            pkg.passed = bool(payload.passed if payload.passed is not None else sanitized_review.get("passed"))
        pkg.review_json = sanitized_review
        pkg.status = "COMPLETED"
        pkg.error_message = None
        pkg.reviewed_at = utcnow()
        pkg.in_public_bank = state == "settled" and bool(pkg.passed)
        pkg.checklist_feedback_json = build_checklist_feedback(
            sanitized_review,
            existing_feedback=pkg.checklist_feedback_json if isinstance(pkg.checklist_feedback_json, list) else None,
        )
    else:
        pkg.status = "FAILED"
        pkg.in_public_bank = False
        pkg.error_message = (payload.error_message or "沙箱质检失败")[:500]
        pkg.reviewed_at = utcnow()

    await session.commit()
    return {
        "ok": True,
        "package_id": pkg.id,
        "status": pkg.status,
        **result_fields(pkg),
    }
