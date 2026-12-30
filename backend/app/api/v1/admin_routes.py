"""Controlled Admin API (/api/v1/admin/*) backed by Annealing Connect RBAC / real-time PDP.

Authorization model:
  1. Primary: Annealing Connect OIDC Web Session (HttpOnly cookie) or Connect Bearer PAT/JWT
     (`at_pat_*` / OAuth JWT), verified against Connect real-time PDP (`POST /api/v1/authz/check`)
     for fine-grained `admin:*` permissions:
       - `admin:read`            (overview, solve submissions, task-authoring submissions)
       - `admin:override`        (manual score/status/grade overrides)
       - `admin:audit:read`      (immutable admin_audit_logs)
       - `admin:pipeline:manage` (future dynamic review pipeline / rubrics config)
  2. Strict boundary: participant `astro_` local API keys are NEVER accepted on `/api/v1/admin/*`
     (prevents leaked competition/Agent prompt tokens from escalating to admin privileges).
  3. Audit integrity: for Connect/session-authenticated admins, `AdminAuditLog.actor` is derived
     solely from the verified authenticated user (cannot be spoofed by request payload).
  4. Optional break-glass fallback: `X-Admin-Key` works only when `ASTRO_ADMIN_API_KEY` is configured
     and `ASTRO_ADMIN_ALLOW_STATIC_KEY=true`, and audit entries are explicitly tagged `key:<actor>`.
"""

from __future__ import annotations

import asyncio
import csv
import io
import json
import secrets
from collections.abc import Callable
from dataclasses import dataclass
from datetime import timedelta, timezone
from backend.app.utils.time import iso_beijing, now_beijing
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Depends, File, Form, Header, HTTPException, Query, Request, UploadFile
from fastapi.responses import FileResponse, Response
from pydantic import BaseModel, Field
from sqlalchemy import desc, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from annealing_connect import ConnectAPIError, ConnectNotConfiguredError, ConnectUpstreamError

from backend.app.api.v1.authoring_routes import _is_pending_review, run_task_package_review
from backend.app.api.v1.deps import get_current_user
from backend.app.config import settings
from backend.app.db.models import (
    AdminAuditLog,
    ApiKey,
    Submission,
    TaskPackageSubmission,
    Team,
    TeamMember,
    TeamRegistration,
    User,
    UserAgreementConsent,
    VerificationRun,
    utcnow,
)
from backend.app.db.session import get_session
from backend.app.services.connect_auth import (
    ASTRO_HARBOR_MANIFEST,
    check_connect_authz,
    get_connect_client,
    get_connect_mgmt_token,
    has_connect_admin_capability,
    is_connect_configured,
)
from backend.app.services.agreements import (
    get_active_legal_documents,
    get_legal_documents_payload,
    normalize_legal_documents_payload,
)
from backend.app.services.managed_releases import (
    ASSET_TYPE_EVAL_PIPELINE,
    ASSET_TYPE_LEGAL_DOCUMENT,
    ASSET_TYPE_OFFICIAL_TASK,
    DEFAULT_OFFICIAL_TASKS,
    EVAL_PIPELINE_KEY,
    LEGAL_DOCUMENT_KEY,
    OFFICIAL_TASK_SLUGS,
    create_release,
    get_active_release,
    get_official_task_runtime_summary,
    get_pipeline_runtime_status,
    get_release_by_version,
    list_releases,
    normalize_official_task_payload,
    publish_release,
    rollback_release,
    save_private_task_bundle,
    serialize_release,
    sync_pipeline_runtime,
    validate_git_ref,
    validate_official_task_slug,
    validate_version_tag,
)
from backend.app.services.seed import hash_api_key
from backend.app.services.pipeline_config import (
    DEFAULT_REVIEW_PIPELINE_CONFIG,
    get_active_pipeline_config,
    get_check_definitions,
    save_pipeline_config,
)
from backend.app.services.teams import (
    add_member_to_team,
    ensure_team_backfilled_for_user,
    get_team_map_for_users,
    remove_member_from_team,
    serialize_team,
)

PERM_ADMIN_READ = "admin:read"
PERM_ADMIN_OVERRIDE = "admin:override"
PERM_ADMIN_AUDIT_READ = "admin:audit:read"
PERM_ADMIN_PIPELINE_MANAGE = "admin:pipeline:manage"
PERM_ADMIN_MEMBERS_MANAGE = "admin:members:manage"

ADMIN_KEY_SCOPE_SPECS: list[dict[str, str]] = [
    {"scope": PERM_ADMIN_READ, "cap": "can_read", "label": "只读查看后台总览与提交"},
    {"scope": PERM_ADMIN_OVERRIDE, "cap": "can_override", "label": "复核与覆写评分/状态"},
    {"scope": PERM_ADMIN_AUDIT_READ, "cap": "can_view_audit", "label": "查看不可篡改审计日志"},
    {"scope": PERM_ADMIN_PIPELINE_MANAGE, "cap": "can_manage_pipeline", "label": "管理评测流水线与资产发布"},
    {"scope": PERM_ADMIN_MEMBERS_MANAGE, "cap": "can_manage_members", "label": "管理平台成员与权限"},
]
_ADMIN_PERM_TO_CAP: dict[str, str] = {item["scope"]: item["cap"] for item in ADMIN_KEY_SCOPE_SPECS}

admin_router = APIRouter(prefix="/api/v1/admin", tags=["admin"])


@dataclass(frozen=True)
class AdminPrincipal:
    auth_via: str  # "connect_session" | "connect_bearer" | "local_session" | "break_glass_key"
    actor: str
    display_name: str
    user_id: int | None
    connect_sub: str | None
    app_roles: list[str]
    global_roles: list[str]
    app_permissions: list[str]
    app_denied_permissions: list[str]
    token_scoped: bool
    capabilities: dict[str, bool]


def _is_break_glass_enabled() -> bool:
    return bool(settings.admin_allow_static_key and (settings.admin_api_key or "").strip())


def _compute_capabilities(
    *,
    app_permissions: list[str],
    app_denied_permissions: list[str],
    app_roles: list[str],
    global_roles: list[str],
    token_scoped: bool,
) -> dict[str, bool]:
    allow_role_fb = settings.admin_allow_connect_admin_role
    return {
        "can_read": has_connect_admin_capability(
            PERM_ADMIN_READ,
            app_permissions=app_permissions,
            app_denied_permissions=app_denied_permissions,
            app_roles=app_roles,
            global_roles=global_roles,
            token_scoped=token_scoped,
            allow_admin_role_fallback=allow_role_fb,
        ),
        "can_override": has_connect_admin_capability(
            PERM_ADMIN_OVERRIDE,
            app_permissions=app_permissions,
            app_denied_permissions=app_denied_permissions,
            app_roles=app_roles,
            global_roles=global_roles,
            token_scoped=token_scoped,
            allow_admin_role_fallback=allow_role_fb,
        ),
        "can_view_audit": has_connect_admin_capability(
            PERM_ADMIN_AUDIT_READ,
            app_permissions=app_permissions,
            app_denied_permissions=app_denied_permissions,
            app_roles=app_roles,
            global_roles=global_roles,
            token_scoped=token_scoped,
            allow_admin_role_fallback=allow_role_fb,
        ),
        "can_manage_pipeline": has_connect_admin_capability(
            PERM_ADMIN_PIPELINE_MANAGE,
            app_permissions=app_permissions,
            app_denied_permissions=app_denied_permissions,
            app_roles=app_roles,
            global_roles=global_roles,
            token_scoped=token_scoped,
            allow_admin_role_fallback=allow_role_fb,
        ),
        "can_manage_members": has_connect_admin_capability(
            PERM_ADMIN_MEMBERS_MANAGE,
            app_permissions=app_permissions,
            app_denied_permissions=app_denied_permissions,
            app_roles=app_roles,
            global_roles=global_roles,
            token_scoped=token_scoped,
            allow_admin_role_fallback=allow_role_fb,
        ),
    }


def require_admin_permission(permission: str | None) -> Callable[..., Any]:
    """Dependency enforcing Annealing Connect RBAC/PDP (with optional break-glass X-Admin-Key)."""

    async def _dependency(
        request: Request,
        authorization: str | None = Header(default=None),
        x_api_key: str | None = Header(default=None, alias="X-API-Key"),
        x_admin_key: str | None = Header(default=None, alias="X-Admin-Key"),
        session: AsyncSession = Depends(get_session),
    ) -> AdminPrincipal:
        # 1. Optional Break-Glass X-Admin-Key path (only when header is explicitly sent)
        if x_admin_key is not None and x_admin_key.strip() != "":
            configured = (settings.admin_api_key or "").strip()
            if not settings.admin_allow_static_key or not configured:
                raise HTTPException(
                    status_code=403,
                    detail="Break-glass X-Admin-Key auth is disabled; sign in with Annealing Connect",
                )
            if not secrets.compare_digest(x_admin_key.strip(), configured):
                raise HTTPException(status_code=403, detail="Invalid X-Admin-Key")
            return AdminPrincipal(
                auth_via="break_glass_key",
                actor="break-glass",
                display_name="Break-Glass Admin Key",
                user_id=None,
                connect_sub=None,
                app_roles=["break_glass"],
                global_roles=[],
                app_permissions=["admin:*"],
                app_denied_permissions=[],
                token_scoped=False,
                capabilities={
                    "can_read": True,
                    "can_override": True,
                    "can_view_audit": True,
                    "can_manage_pipeline": True,
                    "can_manage_members": True,
                },
            )

        # 2. Primary path: Connect Web Session Cookie, Connect Bearer PAT/JWT, or Admin Delegated API Key (astro_adm_)
        user = await get_current_user(
            request=request,
            authorization=authorization,
            x_api_key=x_api_key,
            session=session,
        )
        auth_source = getattr(request.state, "auth_source", None)
        if auth_source == "local_api_key":
            raise HTTPException(
                status_code=403,
                detail="Participant astro_ API keys cannot access Admin API; use an Admin API Key (astro_adm_), Annealing Connect session, or PAT",
            )

        is_admin_api_key = auth_source == "admin_api_key"
        api_key_meta: dict[str, Any] = getattr(request.state, "api_key_meta", None) or {}
        key_scopes_raw: list[str] = list(api_key_meta.get("scopes") or []) if is_admin_api_key else []
        key_scopes_restricted = is_admin_api_key and bool(key_scopes_raw) and "*" not in key_scopes_raw and "admin:*" not in key_scopes_raw
        key_scopes_set = set(key_scopes_raw)

        if key_scopes_restricted and permission is not None and permission not in key_scopes_set:
            raise HTTPException(
                status_code=403,
                detail=f"Admin API key lacks required scope '{permission}'",
            )

        if is_connect_configured():
            cauth = getattr(request.state, "connect_auth", None)
            if not user.connect_sub and cauth is None:
                raise HTTPException(
                    status_code=403,
                    detail="Admin access requires an Annealing Connect linked account",
                )

            req_perms = [permission] if permission else ["platform:access"]
            if cauth and cauth.get("auth_kind") == "connect_bearer" and cauth.get("token"):
                pdp_status, pdp = await check_connect_authz(
                    token=str(cauth["token"]),
                    permissions=req_perms,
                    use_cache=True,
                )
                auth_via = "connect_bearer"
            else:
                pdp_status, pdp = await check_connect_authz(
                    user_id=user.connect_sub,
                    permissions=req_perms,
                    use_cache=True,
                )
                auth_via = "connect_session"

            if pdp_status >= 500:
                raise HTTPException(status_code=503, detail="Annealing Connect PDP temporarily unavailable")
            if pdp_status != 200:
                raise HTTPException(status_code=403, detail="Annealing Connect denied admin access")

            pdp_allowed = bool(pdp.get("allowed"))
            pdp_reason = str(pdp.get("reason") or "access_denied")
            if not pdp_allowed:
                if pdp_reason in {"invalid_or_expired_token", "user_disabled", "user_not_found"}:
                    raise HTTPException(
                        status_code=401,
                        detail=f"Annealing Connect identity inactive ({pdp_reason})",
                    )
                if pdp_reason != "missing_required_permission":
                    raise HTTPException(
                        status_code=403,
                        detail=f"Annealing Connect denied admin access ({pdp_reason})",
                    )

            def _pdp_list(pdp_key: str, cauth_key: str) -> list[str]:
                if pdp_key in pdp and pdp[pdp_key] is not None:
                    return list(pdp[pdp_key])
                return list((cauth or {}).get(cauth_key) or [])

            app_roles = _pdp_list("appRoles", "app_roles")
            global_roles = _pdp_list("globalRoles", "global_roles")
            app_permissions = _pdp_list("appPermissions", "app_permissions")
            app_denied = _pdp_list("appDeniedPermissions", "app_denied_permissions")
            token_scoped = bool(pdp.get("tokenScoped", (cauth or {}).get("token_scoped", False)))

            capabilities = _compute_capabilities(
                app_permissions=app_permissions,
                app_denied_permissions=app_denied,
                app_roles=app_roles,
                global_roles=global_roles,
                token_scoped=token_scoped,
            )
            if key_scopes_restricted:
                for _perm_name, _cap_key in _ADMIN_PERM_TO_CAP.items():
                    if _perm_name not in key_scopes_set:
                        capabilities[_cap_key] = False

            if permission is None:
                if not any(capabilities.values()):
                    raise HTTPException(
                        status_code=403,
                        detail="Annealing Connect account lacks AstroHarbor admin role or admin:* permission",
                    )
            elif not pdp_allowed:
                # Allow Connect `owner`/`admin` role fallback only when explicitly permitted,
                # not denied, and not a narrowed PAT (`token_scoped=False`).
                if not has_connect_admin_capability(
                    permission,
                    app_permissions=app_permissions,
                    app_denied_permissions=app_denied,
                    app_roles=app_roles,
                    global_roles=global_roles,
                    token_scoped=token_scoped,
                    allow_admin_role_fallback=settings.admin_allow_connect_admin_role,
                ):
                    missing = pdp.get("missingPermissions") or [permission]
                    raise HTTPException(
                        status_code=403,
                        detail=f"Annealing Connect permission denied (required={','.join(missing)})",
                    )

            effective_auth_via = "admin_api_key" if is_admin_api_key else auth_via
            effective_actor = (
                f"{user.handle} (key:{api_key_meta.get('key_prefix', 'astro_adm')})"
                if is_admin_api_key
                else user.handle
            )
            return AdminPrincipal(
                auth_via=effective_auth_via,
                actor=effective_actor,
                display_name=user.display_name,
                user_id=user.id,
                connect_sub=user.connect_sub,
                app_roles=app_roles,
                global_roles=global_roles,
                app_permissions=list(key_scopes_raw) if key_scopes_restricted else app_permissions,
                app_denied_permissions=app_denied,
                token_scoped=token_scoped or key_scopes_restricted,
                capabilities=capabilities,
            )

        # 3. Local/offline fallback (only when Connect OIDC is unconfigured)
        if user.role != "admin":
            raise HTTPException(
                status_code=403,
                detail=f"Role '{user.role}' lacks admin permission",
            )
        local_caps = {
            "can_read": True,
            "can_override": True,
            "can_view_audit": True,
            "can_manage_pipeline": True,
            "can_manage_members": True,
        }
        if key_scopes_restricted:
            for _perm_name, _cap_key in _ADMIN_PERM_TO_CAP.items():
                if _perm_name not in key_scopes_set:
                    local_caps[_cap_key] = False
        if permission is None and not any(local_caps.values()):
            raise HTTPException(status_code=403, detail="Admin API key has no effective admin capabilities")
        return AdminPrincipal(
            auth_via="admin_api_key" if is_admin_api_key else "local_session",
            actor=(
                f"{user.handle} (key:{api_key_meta.get('key_prefix', 'astro_adm')})"
                if is_admin_api_key
                else user.handle
            ),
            display_name=user.display_name,
            user_id=user.id,
            connect_sub=user.connect_sub,
            app_roles=["admin"],
            global_roles=[],
            app_permissions=list(key_scopes_raw) if key_scopes_restricted else ["admin:*"],
            app_denied_permissions=[],
            token_scoped=key_scopes_restricted,
            capabilities=local_caps,
        )

    return _dependency


def _resolve_audit_actor(principal: AdminPrincipal, requested_actor: str | None) -> str:
    """Derive tamper-proof audit actor from authenticated principal."""
    if principal.auth_via != "break_glass_key":
        return principal.actor[:64]
    cleaned = (requested_actor or "").strip()
    if not cleaned:
        raise HTTPException(
            status_code=422,
            detail="actor is required when using break-glass X-Admin-Key",
        )
    if cleaned.startswith("key:"):
        return cleaned[:64]
    return f"key:{cleaned}"[:64]


class SolveOverrideRequest(BaseModel):
    actor: str | None = Field(
        default=None,
        max_length=64,
        description="Optional actor label (used only for break-glass X-Admin-Key; ignored for Connect-authenticated admins)",
    )
    reason: str = Field(min_length=2, max_length=500, description="Mandatory audit reason")
    public_reward: float | None = Field(default=None, ge=0.0, le=100.0)
    status: str | None = Field(default=None, max_length=32)


class AuthorOverrideRequest(BaseModel):
    actor: str | None = Field(
        default=None,
        max_length=64,
        description="Optional actor label (used only for break-glass X-Admin-Key; ignored for Connect-authenticated admins)",
    )
    reason: str = Field(min_length=2, max_length=500, description="Mandatory audit reason")
    score: float | None = Field(default=None, ge=0.0, le=100.0)
    grade: str | None = Field(default=None, max_length=4)
    passed: bool | None = None


@admin_router.get("/me")
async def admin_me(
    principal: AdminPrincipal = Depends(require_admin_permission(None)),
) -> dict[str, Any]:
    return {
        "authenticated": True,
        "auth_via": principal.auth_via,
        "actor": principal.actor,
        "display_name": principal.display_name,
        "user_id": principal.user_id,
        "connect_sub": principal.connect_sub,
        "app_roles": principal.app_roles,
        "global_roles": principal.global_roles,
        "app_permissions": principal.app_permissions,
        "app_denied_permissions": principal.app_denied_permissions,
        "token_scoped": principal.token_scoped,
        "capabilities": principal.capabilities,
        "connect_issuer": settings.oidc_issuer if is_connect_configured() else None,
        "break_glass_enabled": _is_break_glass_enabled(),
    }


def _reward_to_score_100(val: float) -> float:
    """Convert normalized 0..1 RLVR reward to 0..100 display score (pass-through if already > 1)."""
    return val * 100.0 if val <= 1.0 else val


@admin_router.get("/overview")
async def admin_overview(
    _principal: AdminPrincipal = Depends(require_admin_permission(PERM_ADMIN_READ)),
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    solve_total = int(await session.scalar(select(func.count(Submission.id))) or 0)
    author_total = int(await session.scalar(select(func.count(TaskPackageSubmission.id))) or 0)
    audit_total = int(await session.scalar(select(func.count(AdminAuditLog.id))) or 0)
    users_total = int(await session.scalar(select(func.count(User.id))) or 0)

    since_24h = utcnow() - timedelta(hours=24)
    recent_24h_solves = int(
        await session.scalar(select(func.count(Submission.id)).where(Submission.created_at >= since_24h)) or 0
    )
    recent_24h_authors = int(
        await session.scalar(
            select(func.count(TaskPackageSubmission.id)).where(TaskPackageSubmission.created_at >= since_24h)
        )
        or 0
    )

    # Solve analytics by track & status
    solve_rows = (
        await session.execute(
            select(Submission.track, Submission.status, Submission.eval_state, Submission.public_reward)
        )
    ).all()
    solve_by_track: dict[str, dict[str, Any]] = {}
    solve_by_status: dict[str, int] = {}
    scored_rewards: list[float] = []
    for track, st, eval_st, reward in solve_rows:
        tkey = track or "unknown"
        skey = st or "UNKNOWN"
        solve_by_status[skey] = solve_by_status.get(skey, 0) + 1
        entry = solve_by_track.setdefault(
            tkey, {"total": 0, "scored": 0, "rewards": [], "avg_reward": 0.0, "best_reward": 0.0}
        )
        entry["total"] += 1
        is_scored = (eval_st in {"SCORED", "PROVISIONAL"}) or (st in {"VERIFIED", "CROSS_CONFIRMED", "CHALLENGE_WINDOW"})
        if is_scored and reward is not None:
            rval = _reward_to_score_100(float(reward))
            entry["scored"] += 1
            entry["rewards"].append(rval)
            scored_rewards.append(rval)
    for entry in solve_by_track.values():
        revs = entry.pop("rewards")
        if revs:
            entry["avg_reward"] = round(sum(revs) / len(revs), 2)
            entry["best_reward"] = round(max(revs), 2)

    # Author analytics by grade & status
    author_rows = (
        await session.execute(
            select(
                TaskPackageSubmission.status,
                TaskPackageSubmission.grade,
                TaskPackageSubmission.score,
                TaskPackageSubmission.passed,
                TaskPackageSubmission.review_json,
            )
        )
    ).all()
    author_by_grade: dict[str, int] = {"S": 0, "A": 0, "B": 0, "C": 0, "D": 0}
    author_by_status: dict[str, int] = {}
    author_passed_total = 0
    author_pending_review_total = 0
    author_scores: list[float] = []
    for st, gr, sc, passed, review_json in author_rows:
        skey = st or "UNKNOWN"
        author_by_status[skey] = author_by_status.get(skey, 0) + 1
        if _is_pending_review(review_json):
            # Pending review is not a failed grade / 0 score; keep it out of D,
            # pass rate, and average score analytics.
            author_pending_review_total += 1
            continue
        if gr:
            gkey = str(gr).upper()
            author_by_grade[gkey] = author_by_grade.get(gkey, 0) + 1
        if passed:
            author_passed_total += 1
        if sc is not None and st == "COMPLETED":
            author_scores.append(float(sc))

    _, pipe_ver, _, _ = await get_active_pipeline_config(session)
    teams_total = int(await session.scalar(select(func.count(Team.id))) or 0)
    if teams_total == 0:
        teams_total = int(await session.scalar(select(func.count(TeamRegistration.id))) or 0)

    return {
        "solve_submissions_total": solve_total,
        "author_submissions_total": author_total,
        "audit_logs_total": audit_total,
        "users_total": users_total,
        "teams_total": teams_total,
        "recent_24h_solves": recent_24h_solves,
        "recent_24h_authors": recent_24h_authors,
        "solve_scored_total": len(scored_rewards),
        "solve_avg_reward": round(sum(scored_rewards) / len(scored_rewards), 2) if scored_rewards else 0.0,
        "solve_max_reward": round(max(scored_rewards), 2) if scored_rewards else 0.0,
        "solve_by_track": solve_by_track,
        "solve_by_status": solve_by_status,
        "author_passed_total": author_passed_total,
        "author_pending_review_total": author_pending_review_total,
        "author_avg_score": round(sum(author_scores) / len(author_scores), 2) if author_scores else 0.0,
        "author_by_grade": author_by_grade,
        "author_by_status": author_by_status,
        "pipeline_config_version": pipe_ver,
    }


@admin_router.get("/submissions")
async def admin_list_solve_submissions(
    track: str | None = Query(default=None),
    status: str | None = Query(default=None),
    q: str | None = Query(default=None, max_length=120),
    min_reward: float | None = Query(default=None, ge=0.0, le=100.0),
    max_reward: float | None = Query(default=None, ge=0.0, le=100.0),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    page: int | None = Query(default=None, ge=1),
    page_size: int = Query(default=20, ge=1, le=100),
    _principal: AdminPrincipal = Depends(require_admin_permission(PERM_ADMIN_READ)),
    session: AsyncSession = Depends(get_session),
) -> list[dict[str, Any]] | dict[str, Any]:
    base_from = select(Submission, User.handle, User.display_name).outerjoin(User, User.id == Submission.user_id)
    count_stmt = select(func.count(Submission.id)).select_from(Submission).outerjoin(User, User.id == Submission.user_id)

    where_clauses: list[Any] = []
    if track:
        where_clauses.append(Submission.track == track.strip())
    if status:
        where_clauses.append(Submission.status == status.strip())
    if min_reward is not None:
        where_clauses.append(Submission.public_reward >= min_reward)
    if max_reward is not None:
        where_clauses.append(Submission.public_reward <= max_reward)
    if q and q.strip():
        needle = f"%{q.strip()}%"
        conds = [
            User.handle.ilike(needle),
            User.display_name.ilike(needle),
            Submission.track.ilike(needle),
            Submission.model_name.ilike(needle),
            Submission.agent_harness.ilike(needle),
        ]
        if q.strip().lstrip("#").isdigit():
            conds.append(Submission.id == int(q.strip().lstrip("#")))
        where_clauses.append(or_(*conds))

    stmt = base_from.order_by(desc(Submission.created_at))
    for clause in where_clauses:
        stmt = stmt.where(clause)
        count_stmt = count_stmt.where(clause)

    if page is not None:
        total = int((await session.execute(count_stmt)).scalar() or 0)
        total_pages = max(1, (total + page_size - 1) // page_size)
        eff_page = min(page, total_pages)
        rows = (await session.execute(stmt.offset((eff_page - 1) * page_size).limit(page_size))).all()
    else:
        rows = (await session.execute(stmt.offset(offset).limit(limit))).all()

    items = [
        {
            "id": r.id,
            "user_id": r.user_id,
            "user_handle": u_handle,
            "user_display_name": u_name,
            "track": r.track,
            "competition": r.competition,
            "model_name": r.model_name,
            "agent_harness": r.agent_harness,
            "trust_tier": r.trust_tier,
            "status": r.status,
            "eval_state": r.eval_state,
            "public_reward": r.public_reward,
            "zero_reason": r.zero_reason,
            "created_at": iso_beijing(r.created_at),
        }
        for r, u_handle, u_name in rows
    ]
    if page is not None:
        return {
            "items": items,
            "total": total,
            "page": eff_page,
            "page_size": page_size,
            "total_pages": total_pages,
        }
    return items


@admin_router.post("/submissions/{submission_id}/override")
async def admin_override_solve_submission(
    submission_id: int,
    req: SolveOverrideRequest,
    principal: AdminPrincipal = Depends(require_admin_permission(PERM_ADMIN_OVERRIDE)),
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    actor = _resolve_audit_actor(principal, req.actor)
    sub = await session.get(Submission, submission_id)
    if sub is None:
        raise HTTPException(status_code=404, detail="Submission not found")

    before = {"public_reward": sub.public_reward, "status": sub.status}
    if req.public_reward is not None:
        sub.public_reward = float(req.public_reward)
    if req.status is not None:
        sub.status = req.status.strip()
    after = {"public_reward": sub.public_reward, "status": sub.status}

    audit = AdminAuditLog(
        actor=actor,
        action="override_solve_submission",
        target_type="submission",
        target_id=str(sub.id),
        reason=req.reason.strip(),
        before_json=before,
        after_json=after,
    )
    session.add(audit)
    await session.commit()
    await session.refresh(audit)
    return {
        "submission_id": sub.id,
        "actor": actor,
        "auth_via": principal.auth_via,
        "before": before,
        "after": after,
        "audit_id": audit.id,
    }


@admin_router.get("/task-authoring/submissions")
async def admin_list_author_submissions(
    status: str | None = Query(default=None),
    grade: str | None = Query(default=None),
    target_track: str | None = Query(default=None),
    passed: bool | None = Query(default=None),
    q: str | None = Query(default=None, max_length=120),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    page: int | None = Query(default=None, ge=1),
    page_size: int = Query(default=20, ge=1, le=100),
    _principal: AdminPrincipal = Depends(require_admin_permission(PERM_ADMIN_READ)),
    session: AsyncSession = Depends(get_session),
) -> list[dict[str, Any]] | dict[str, Any]:
    stmt = (
        select(TaskPackageSubmission, User.handle, User.display_name)
        .outerjoin(User, User.id == TaskPackageSubmission.user_id)
        .order_by(desc(TaskPackageSubmission.created_at))
    )
    count_stmt = (
        select(func.count(TaskPackageSubmission.id))
        .select_from(TaskPackageSubmission)
        .outerjoin(User, User.id == TaskPackageSubmission.user_id)
    )

    where_clauses: list[Any] = []
    if status:
        where_clauses.append(TaskPackageSubmission.status == status.strip())
    if grade:
        where_clauses.append(TaskPackageSubmission.grade == grade.strip().upper())
    if target_track:
        where_clauses.append(TaskPackageSubmission.target_track == target_track.strip())
    if passed is not None:
        where_clauses.append(TaskPackageSubmission.passed == passed)
        if passed is False:
            where_clauses.append(TaskPackageSubmission.grade != "待复核")
    if q and q.strip():
        needle = f"%{q.strip()}%"
        conds = [
            TaskPackageSubmission.title.ilike(needle),
            TaskPackageSubmission.task_slug.ilike(needle),
            User.handle.ilike(needle),
            User.display_name.ilike(needle),
        ]
        if q.strip().lstrip("#").isdigit():
            conds.append(TaskPackageSubmission.id == int(q.strip().lstrip("#")))
        where_clauses.append(or_(*conds))

    for clause in where_clauses:
        stmt = stmt.where(clause)
        count_stmt = count_stmt.where(clause)

    if page is not None:
        total = int((await session.execute(count_stmt)).scalar() or 0)
        total_pages = max(1, (total + page_size - 1) // page_size)
        eff_page = min(page, total_pages)
        rows = (await session.execute(stmt.offset((eff_page - 1) * page_size).limit(page_size))).all()
    else:
        rows = (await session.execute(stmt.offset(offset).limit(limit))).all()

    items = []
    for r, u_handle, u_name in rows:
        pending_review = _is_pending_review(r.review_json)
        items.append(
            {
                "id": r.id,
                "user_id": r.user_id,
                "user_handle": u_handle,
                "user_display_name": u_name,
                "title": r.title,
                "task_slug": r.task_slug,
                "target_track": r.target_track,
                "package_filename": r.package_filename,
                "package_bytes": r.package_bytes,
                "status": r.status,
                "score": None if pending_review else r.score,
                "grade": "待复核" if pending_review else r.grade,
                "passed": False if pending_review else r.passed,
                "pending_review": pending_review,
                "review_status": "pending_review" if pending_review else "settled",
                "review": r.review_json,
                "created_at": iso_beijing(r.created_at),
                "reviewed_at": iso_beijing(r.reviewed_at),
            }
        )
    if page is not None:
        return {
            "items": items,
            "total": total,
            "page": eff_page,
            "page_size": page_size,
            "total_pages": total_pages,
        }
    return items


@admin_router.post("/task-authoring/submissions/{package_id}/override")
async def admin_override_author_submission(
    package_id: int,
    req: AuthorOverrideRequest,
    principal: AdminPrincipal = Depends(require_admin_permission(PERM_ADMIN_OVERRIDE)),
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    actor = _resolve_audit_actor(principal, req.actor)
    pkg = await session.get(TaskPackageSubmission, package_id)
    if pkg is None:
        raise HTTPException(status_code=404, detail="Task package submission not found")

    before = {"score": pkg.score, "grade": pkg.grade, "passed": pkg.passed}
    if req.score is not None:
        pkg.score = float(req.score)
    if req.grade is not None:
        pkg.grade = req.grade.strip().upper()
    if req.passed is not None:
        pkg.passed = bool(req.passed)
    after = {"score": pkg.score, "grade": pkg.grade, "passed": pkg.passed}

    audit = AdminAuditLog(
        actor=actor,
        action="override_author_submission",
        target_type="task_package_submission",
        target_id=str(pkg.id),
        reason=req.reason.strip(),
        before_json=before,
        after_json=after,
    )
    session.add(audit)
    await session.commit()
    await session.refresh(audit)
    return {
        "package_id": pkg.id,
        "actor": actor,
        "auth_via": principal.auth_via,
        "before": before,
        "after": after,
        "audit_id": audit.id,
    }


@admin_router.get("/audit-logs")
async def admin_list_audit_logs(
    q: str | None = Query(default=None, max_length=120),
    action: str | None = Query(default=None, max_length=64),
    limit: int = Query(default=100, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    page: int | None = Query(default=None, ge=1),
    page_size: int = Query(default=20, ge=1, le=100),
    _principal: AdminPrincipal = Depends(require_admin_permission(PERM_ADMIN_AUDIT_READ)),
    session: AsyncSession = Depends(get_session),
) -> list[dict[str, Any]] | dict[str, Any]:
    stmt = select(AdminAuditLog).order_by(desc(AdminAuditLog.created_at))
    count_stmt = select(func.count(AdminAuditLog.id)).select_from(AdminAuditLog)

    where_clauses: list[Any] = []
    if action and action.strip():
        where_clauses.append(AdminAuditLog.action == action.strip())
    if q and q.strip():
        needle = f"%{q.strip()}%"
        conds = [
            AdminAuditLog.actor.ilike(needle),
            AdminAuditLog.action.ilike(needle),
            AdminAuditLog.target_type.ilike(needle),
            AdminAuditLog.target_id.ilike(needle),
            AdminAuditLog.reason.ilike(needle),
        ]
        if q.strip().lstrip("#").isdigit():
            conds.append(AdminAuditLog.id == int(q.strip().lstrip("#")))
        where_clauses.append(or_(*conds))

    for clause in where_clauses:
        stmt = stmt.where(clause)
        count_stmt = count_stmt.where(clause)

    if page is not None:
        total = int((await session.execute(count_stmt)).scalar() or 0)
        total_pages = max(1, (total + page_size - 1) // page_size)
        eff_page = min(page, total_pages)
        rows = (await session.execute(stmt.offset((eff_page - 1) * page_size).limit(page_size))).scalars().all()
    else:
        rows = (await session.execute(stmt.offset(offset).limit(limit))).scalars().all()

    items = [
        {
            "id": r.id,
            "actor": r.actor,
            "action": r.action,
            "target_type": r.target_type,
            "target_id": r.target_id,
            "reason": r.reason,
            "before": r.before_json,
            "after": r.after_json,
            "created_at": iso_beijing(r.created_at),
        }
        for r in rows
    ]
    if page is not None:
        return {
            "items": items,
            "total": total,
            "page": eff_page,
            "page_size": page_size,
            "total_pages": total_pages,
        }
    return items


# ------------------------------------------------------------------
# Connect RBAC Manifest & Member Sync (powered by annealing-connect SDK)
# ------------------------------------------------------------------


def _handle_connect_sdk_error(exc: Exception) -> HTTPException:
    if isinstance(exc, ConnectNotConfiguredError):
        return HTTPException(status_code=503, detail=exc.message)
    if isinstance(exc, ConnectUpstreamError):
        return HTTPException(status_code=502, detail=f"Annealing Connect upstream error: {exc.message}")
    if isinstance(exc, ConnectAPIError):
        return HTTPException(status_code=exc.status_code or 400, detail=exc.message)
    return HTTPException(status_code=502, detail=str(exc))


class ConnectMemberUpsertRequest(BaseModel):
    actor: str | None = Field(default=None, max_length=64)
    reason: str = Field(default="Connect member role update", min_length=2, max_length=500)
    roles: list[str] = Field(default_factory=list)
    extra_permissions: list[str] = Field(default_factory=list)
    denied_permissions: list[str] = Field(default_factory=list)
    metadata: dict[str, Any] = Field(default_factory=dict)


class ConnectManifestSyncRequest(BaseModel):
    actor: str | None = Field(default=None, max_length=64)
    reason: str = Field(default="Sync AstroHarbor RBAC manifest to Annealing Connect", min_length=2, max_length=500)
    update_existing: bool = True


@admin_router.get("/connect/catalog")
async def admin_connect_catalog(
    _principal: AdminPrincipal = Depends(require_admin_permission(PERM_ADMIN_READ)),
) -> dict[str, Any]:
    declared = {
        "permissions": [p.to_payload() for p in ASTRO_HARBOR_MANIFEST.permissions],
        "roles": [r.to_payload() for r in ASTRO_HARBOR_MANIFEST.roles],
    }
    sdk = get_connect_client()
    if not sdk.is_configured:
        return {
            "configured": False,
            "issuer": settings.oidc_issuer,
            "client_id": settings.oidc_client_id,
            "declared_manifest": declared,
            "remote_permissions": [],
            "remote_roles": [],
        }
    try:
        mgmt_tok = get_connect_mgmt_token()
        remote_perms = await sdk.list_permissions(bearer_token=mgmt_tok)
        remote_roles = await sdk.list_roles(bearer_token=mgmt_tok)
    except Exception as exc:
        raise _handle_connect_sdk_error(exc) from exc
    return {
        "configured": True,
        "issuer": settings.oidc_issuer,
        "client_id": settings.oidc_client_id,
        "using_mgmt_token": bool(mgmt_tok),
        "declared_manifest": declared,
        "remote_permissions": remote_perms,
        "remote_roles": remote_roles,
    }


@admin_router.post("/connect/sync-manifest")
async def admin_connect_sync_manifest(
    req: ConnectManifestSyncRequest,
    principal: AdminPrincipal = Depends(require_admin_permission(PERM_ADMIN_MEMBERS_MANAGE)),
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    actor = _resolve_audit_actor(principal, req.actor)
    sdk = get_connect_client()
    try:
        report = await sdk.sync_manifest(
            ASTRO_HARBOR_MANIFEST,
            update_existing=req.update_existing,
            bearer_token=get_connect_mgmt_token(),
        )
    except Exception as exc:
        raise _handle_connect_sdk_error(exc) from exc

    summary = report.to_dict()
    audit = AdminAuditLog(
        actor=actor,
        action="connect_sync_manifest",
        target_type="connect_app",
        target_id=settings.oidc_client_id,
        reason=req.reason.strip(),
        before_json={},
        after_json=summary,
    )
    session.add(audit)
    await session.commit()
    await session.refresh(audit)
    return {
        "ok": True,
        "actor": actor,
        "auth_via": principal.auth_via,
        "audit_id": audit.id,
        "report": summary,
    }


@admin_router.get("/connect/users/search")
async def admin_connect_search_users(
    q: str = Query(default="", max_length=120),
    _principal: AdminPrincipal = Depends(require_admin_permission(PERM_ADMIN_MEMBERS_MANAGE)),
) -> dict[str, Any]:
    sdk = get_connect_client()
    try:
        users = await sdk.search_users(q, bearer_token=get_connect_mgmt_token())
    except Exception as exc:
        raise _handle_connect_sdk_error(exc) from exc
    return {"users": users}


@admin_router.get("/connect/members")
async def admin_connect_list_members(
    q: str = Query(default="", max_length=120),
    role: str = Query(default="", max_length=64),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=100),
    _principal: AdminPrincipal = Depends(require_admin_permission(PERM_ADMIN_READ)),
) -> dict[str, Any]:
    sdk = get_connect_client()
    try:
        return await sdk.list_members(
            query=q,
            role=role,
            page=page,
            page_size=page_size,
            bearer_token=get_connect_mgmt_token(),
        )
    except Exception as exc:
        raise _handle_connect_sdk_error(exc) from exc


@admin_router.put("/connect/members/{user_identifier}")
async def admin_connect_upsert_member(
    user_identifier: str,
    req: ConnectMemberUpsertRequest,
    principal: AdminPrincipal = Depends(require_admin_permission(PERM_ADMIN_MEMBERS_MANAGE)),
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    actor = _resolve_audit_actor(principal, req.actor)
    sdk = get_connect_client()
    try:
        res = await sdk.upsert_member(
            user_identifier,
            roles=req.roles,
            extra_permissions=req.extra_permissions,
            denied_permissions=req.denied_permissions,
            metadata=req.metadata,
            bearer_token=get_connect_mgmt_token(),
        )
    except Exception as exc:
        raise _handle_connect_sdk_error(exc) from exc

    audit = AdminAuditLog(
        actor=actor,
        action="connect_upsert_member",
        target_type="connect_member",
        target_id=str(res.get("username") or user_identifier)[:64],
        reason=req.reason.strip(),
        before_json={},
        after_json={
            "roles": res.get("appRoles", req.roles),
            "extra_permissions": req.extra_permissions,
            "denied_permissions": req.denied_permissions,
        },
    )
    session.add(audit)
    await session.commit()
    await session.refresh(audit)
    return {
        **res,
        "actor": actor,
        "auth_via": principal.auth_via,
        "audit_id": audit.id,
    }


# ------------------------------------------------------------------
# Dynamic Review Pipeline & Rubrics Config (L0-L3 + L5 Paper Review)
# ------------------------------------------------------------------


class PipelineConfigUpdateRequest(BaseModel):
    actor: str | None = Field(default=None, max_length=64)
    reason: str = Field(min_length=2, max_length=500, description="Mandatory audit reason")
    config: dict[str, Any]


class PipelineConfigResetRequest(BaseModel):
    actor: str | None = Field(default=None, max_length=64)
    reason: str = Field(default="Reset review pipeline config to defaults", min_length=2, max_length=500)


@admin_router.get("/pipeline-config")
async def admin_get_pipeline_config(
    _principal: AdminPrincipal = Depends(require_admin_permission(PERM_ADMIN_READ)),
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    cfg, version, updated_by, updated_at = await get_active_pipeline_config(session)
    return {
        "key": "review_pipeline",
        "version": version,
        "updated_by": updated_by,
        "updated_at": iso_beijing(updated_at),
        "config": cfg,
        "defaults": DEFAULT_REVIEW_PIPELINE_CONFIG,
        "check_definitions": get_check_definitions(),
    }


@admin_router.put("/pipeline-config")
async def admin_update_pipeline_config(
    req: PipelineConfigUpdateRequest,
    principal: AdminPrincipal = Depends(require_admin_permission(PERM_ADMIN_PIPELINE_MANAGE)),
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    actor = _resolve_audit_actor(principal, req.actor)
    before, after, version, updated_at = await save_pipeline_config(session, req.config, actor=actor)
    audit = AdminAuditLog(
        actor=actor,
        action="update_pipeline_config",
        target_type="pipeline_config",
        target_id="review_pipeline",
        reason=req.reason.strip(),
        before_json=before,
        after_json=after,
    )
    session.add(audit)
    await session.commit()
    await session.refresh(audit)
    return {
        "ok": True,
        "version": version,
        "updated_by": actor,
        "updated_at": iso_beijing(updated_at),
        "actor": actor,
        "auth_via": principal.auth_via,
        "audit_id": audit.id,
        "config": after,
    }


@admin_router.post("/pipeline-config/reset")
async def admin_reset_pipeline_config(
    req: PipelineConfigResetRequest,
    principal: AdminPrincipal = Depends(require_admin_permission(PERM_ADMIN_PIPELINE_MANAGE)),
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    actor = _resolve_audit_actor(principal, req.actor)
    before, after, version, updated_at = await save_pipeline_config(
        session, DEFAULT_REVIEW_PIPELINE_CONFIG, actor=actor
    )
    audit = AdminAuditLog(
        actor=actor,
        action="reset_pipeline_config",
        target_type="pipeline_config",
        target_id="review_pipeline",
        reason=req.reason.strip(),
        before_json=before,
        after_json=after,
    )
    session.add(audit)
    await session.commit()
    await session.refresh(audit)
    return {
        "ok": True,
        "version": version,
        "updated_by": actor,
        "updated_at": iso_beijing(updated_at),
        "actor": actor,
        "auth_via": principal.auth_via,
        "audit_id": audit.id,
        "config": after,
    }


@admin_router.delete("/connect/members/{user_identifier}")
async def admin_connect_remove_member(
    user_identifier: str,
    reason: str = Query(default="Removed platform membership via Admin Console", min_length=2, max_length=500),
    actor_label: str | None = Query(default=None, alias="actor", max_length=64),
    principal: AdminPrincipal = Depends(require_admin_permission(PERM_ADMIN_MEMBERS_MANAGE)),
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    actor = _resolve_audit_actor(principal, actor_label)
    sdk = get_connect_client()
    try:
        res = await sdk.remove_member(user_identifier, bearer_token=get_connect_mgmt_token())
    except Exception as exc:
        raise _handle_connect_sdk_error(exc) from exc

    audit = AdminAuditLog(
        actor=actor,
        action="connect_remove_member",
        target_type="connect_member",
        target_id=user_identifier.strip()[:64],
        reason=reason.strip(),
        before_json={},
        after_json={"removed": True},
    )
    session.add(audit)
    await session.commit()
    await session.refresh(audit)
    return {
        **res,
        "actor": actor,
        "auth_via": principal.auth_via,
        "audit_id": audit.id,
    }


# ------------------------------------------------------------------
# Solve Detail, Author Rerun & Download, Teams & Users, CSV/JSON Export
# ------------------------------------------------------------------


class AuthorRerunRequest(BaseModel):
    actor: str | None = Field(default=None, max_length=64)
    reason: str = Field(default="管理员手动重新触发出题评审", min_length=2, max_length=500)


class AdminTeamAddMemberRequest(BaseModel):
    actor: str | None = Field(default=None, max_length=64)
    identifier: str = Field(..., min_length=2, max_length=160)
    reason: str = Field(default="管理员调整队伍成员", min_length=2, max_length=500)


@admin_router.get("/submissions/{submission_id}")
async def admin_get_solve_submission_detail(
    submission_id: int,
    _principal: AdminPrincipal = Depends(require_admin_permission(PERM_ADMIN_READ)),
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    sub = await session.get(Submission, submission_id)
    if sub is None:
        raise HTTPException(status_code=404, detail="Submission not found")
    user = await session.get(User, sub.user_id)
    team_map = await get_team_map_for_users(session)
    tinfo = team_map.get(sub.user_id)
    runs = (
        await session.execute(
            select(VerificationRun)
            .where(VerificationRun.submission_id == sub.id)
            .order_by(desc(VerificationRun.created_at), desc(VerificationRun.id))
        )
    ).scalars().all()

    return {
        "id": sub.id,
        "user_id": sub.user_id,
        "user_handle": user.handle if user else None,
        "user_display_name": user.display_name if user else None,
        "team_id": tinfo["team_id"] if tinfo and tinfo["team_id"] > 0 else None,
        "team_name": tinfo["team_name"] if tinfo else None,
        "track": sub.track,
        "competition": sub.competition,
        "submission_type": sub.submission_type,
        "submission_mode": sub.submission_mode,
        "model_name": sub.model_name,
        "agent_harness": sub.agent_harness,
        "model_provider": sub.model_provider,
        "trust_tier": sub.trust_tier,
        "status": sub.status,
        "eval_state": sub.eval_state,
        "public_reward": sub.public_reward,
        "zero_reason": sub.zero_reason,
        "counts_toward_quota": bool(sub.counts_toward_quota),
        "content_sha256": sub.content_sha256,
        "target_ids": sub.target_ids_json,
        "verdict": sub.verdict_json,
        "trace_attestation": sub.trace_attestation_json,
        "created_at": iso_beijing(sub.created_at),
        "verification_runs": [
            {
                "id": r.id,
                "sandbox_mode": r.sandbox_mode,
                "l0_passed": bool(r.l0_passed),
                "l1_score": r.l1_score,
                "l2_flags": r.l2_flags,
                "reward": r.reward_json,
                "duration_sec": round(float(r.duration_sec or 0.0), 3),
                "created_at": iso_beijing(r.created_at),
            }
            for r in runs
        ],
    }


@admin_router.get("/task-authoring/submissions/{package_id}/package")
async def admin_download_author_package(
    package_id: int,
    _principal: AdminPrincipal = Depends(require_admin_permission(PERM_ADMIN_READ)),
    session: AsyncSession = Depends(get_session),
) -> FileResponse:
    pkg = await session.get(TaskPackageSubmission, package_id)
    if pkg is None:
        raise HTTPException(status_code=404, detail="Task package submission not found")
    path = Path(pkg.package_uri)
    if not path.is_file():
        raise HTTPException(status_code=404, detail="Package file not found on disk")
    return FileResponse(
        path=str(path),
        media_type="application/octet-stream",
        filename=pkg.package_filename,
        headers={"Cache-Control": "private, max-age=60"},
    )


@admin_router.post("/task-authoring/submissions/{package_id}/rerun")
async def admin_rerun_author_submission(
    package_id: int,
    req: AuthorRerunRequest,
    principal: AdminPrincipal = Depends(require_admin_permission(PERM_ADMIN_OVERRIDE)),
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    actor = _resolve_audit_actor(principal, req.actor)
    pkg = await session.get(TaskPackageSubmission, package_id)
    if pkg is None:
        raise HTTPException(status_code=404, detail="Task package submission not found")
    if not Path(pkg.package_uri).is_file():
        raise HTTPException(status_code=404, detail="原始出题包文件不存在，无法重评")

    before = {"status": pkg.status, "score": pkg.score, "grade": pkg.grade, "passed": pkg.passed}
    pkg.status = "QUEUED"
    pkg.error_message = None
    if isinstance(pkg.review_json, dict) and "_internal_ci_dispatched" in pkg.review_json:
        cleaned = dict(pkg.review_json)
        cleaned.pop("_internal_ci_dispatched", None)
        pkg.review_json = cleaned

    audit = AdminAuditLog(
        actor=actor,
        action="rerun_author_review",
        target_type="task_package_submission",
        target_id=str(pkg.id),
        reason=req.reason.strip(),
        before_json=before,
        after_json={"status": "QUEUED"},
    )
    session.add(audit)
    await session.commit()
    await session.refresh(audit)

    asyncio.create_task(run_task_package_review(pkg.id, force=True))
    return {
        "ok": True,
        "package_id": pkg.id,
        "status": "QUEUED",
        "actor": actor,
        "auth_via": principal.auth_via,
        "audit_id": audit.id,
    }


async def _backfill_all_legacy_registrations(session: AsyncSession) -> None:
    """Ensure any legacy TeamRegistration without a formal Team is upgraded cleanly."""
    legacy_regs = (await session.execute(select(TeamRegistration))).scalars().all()
    if not legacy_regs:
        return
    existing_uids = set((await session.execute(select(TeamMember.user_id))).scalars().all())
    for reg in legacy_regs:
        if reg.user_id not in existing_uids:
            await ensure_team_backfilled_for_user(session, reg.user_id)
            existing_uids.add(reg.user_id)


@admin_router.get("/teams")
async def admin_list_teams(
    q: str | None = Query(default=None, max_length=120),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=100),
    _principal: AdminPrincipal = Depends(require_admin_permission(PERM_ADMIN_READ)),
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    await _backfill_all_legacy_registrations(session)

    all_teams = (await session.execute(select(Team).order_by(desc(Team.updated_at), desc(Team.id)))).scalars().all()
    serialized: list[dict[str, Any]] = []
    # Preload submission counts & best scores per user
    solve_rows = (
        await session.execute(select(Submission.user_id, Submission.status, Submission.public_reward))
    ).all()
    solve_stats: dict[int, tuple[int, float]] = {}
    for uid, st, rew in solve_rows:
        cnt, best = solve_stats.get(uid, (0, 0.0))
        val = float(rew or 0.0) if st == "VERIFIED" else 0.0
        solve_stats[uid] = (cnt + 1, max(best, val))

    author_rows = (
        await session.execute(select(TaskPackageSubmission.user_id, TaskPackageSubmission.score))
    ).all()
    author_counts: dict[int, int] = {}
    for uid, _ in author_rows:
        author_counts[uid] = author_counts.get(uid, 0) + 1

    needle = (q or "").strip().lower()
    for t in all_teams:
        item = await serialize_team(session, t, include_invite_code=True)
        member_uids = [int(m["user_id"]) for m in item["members"]]
        team_solves = sum(solve_stats.get(uid, (0, 0.0))[0] for uid in member_uids)
        team_best = max((solve_stats.get(uid, (0, 0.0))[1] for uid in member_uids), default=0.0)
        team_authors = sum(author_counts.get(uid, 0) for uid in member_uids)
        item["solve_submissions_count"] = team_solves
        item["best_solve_reward"] = round(team_best, 4)
        item["author_submissions_count"] = team_authors
        if needle:
            hay = " ".join(
                [
                    str(item["id"]),
                    item["name"],
                    item["invite_code"] or "",
                    item["affiliation"],
                    item["members_note"],
                    " ".join(f"{m['handle']} {m['display_name']} {m.get('email') or ''}" for m in item["members"]),
                ]
            ).lower()
            if needle not in hay:
                continue
        serialized.append(item)

    total = len(serialized)
    total_pages = max(1, (total + page_size - 1) // page_size)
    eff_page = min(page, total_pages)
    start = (eff_page - 1) * page_size
    return {
        "items": serialized[start : start + page_size],
        "total": total,
        "page": eff_page,
        "page_size": page_size,
        "total_pages": total_pages,
    }


@admin_router.post("/teams/{team_id}/members")
async def admin_add_team_member(
    team_id: int,
    req: AdminTeamAddMemberRequest,
    principal: AdminPrincipal = Depends(require_admin_permission(PERM_ADMIN_OVERRIDE)),
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    actor = _resolve_audit_actor(principal, req.actor)
    team = await session.get(Team, team_id)
    if team is None:
        raise HTTPException(status_code=404, detail="Team not found")
    added = await add_member_to_team(session, team, req.identifier)
    audit = AdminAuditLog(
        actor=actor,
        action="admin_add_team_member",
        target_type="team",
        target_id=str(team.id),
        reason=req.reason.strip(),
        before_json={},
        after_json={"added_user_id": added.id, "handle": added.handle, "team_name": team.name},
    )
    session.add(audit)
    await session.commit()
    await session.refresh(audit)
    return {
        "ok": True,
        "team": await serialize_team(session, team, include_invite_code=True),
        "actor": actor,
        "audit_id": audit.id,
    }


@admin_router.delete("/teams/{team_id}/members/{target_user_id}")
async def admin_remove_team_member(
    team_id: int,
    target_user_id: int,
    reason: str = Query(default="管理员移出队伍成员", min_length=2, max_length=500),
    actor_label: str | None = Query(default=None, alias="actor", max_length=64),
    principal: AdminPrincipal = Depends(require_admin_permission(PERM_ADMIN_OVERRIDE)),
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    actor = _resolve_audit_actor(principal, actor_label)
    team = await session.get(Team, team_id)
    if team is None:
        raise HTTPException(status_code=404, detail="Team not found")
    team_name = team.name
    res = await remove_member_from_team(session, team, target_user_id, allow_captain_disband=True)
    audit = AdminAuditLog(
        actor=actor,
        action="admin_remove_team_member",
        target_type="team",
        target_id=str(team_id),
        reason=reason.strip(),
        before_json={"team_name": team_name, "user_id": target_user_id},
        after_json=res,
    )
    session.add(audit)
    await session.commit()
    await session.refresh(audit)
    return {"ok": True, **res, "actor": actor, "audit_id": audit.id}


@admin_router.get("/users")
async def admin_list_users(
    q: str | None = Query(default=None, max_length=120),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=100),
    _principal: AdminPrincipal = Depends(require_admin_permission(PERM_ADMIN_READ)),
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    stmt = select(User).order_by(desc(User.created_at), desc(User.id))
    count_stmt = select(func.count(User.id)).select_from(User)
    if q and q.strip():
        needle = f"%{q.strip()}%"
        conds = [
            User.handle.ilike(needle),
            User.display_name.ilike(needle),
            User.email.ilike(needle),
            User.role.ilike(needle),
        ]
        if q.strip().lstrip("#").isdigit():
            conds.append(User.id == int(q.strip().lstrip("#")))
        clause = or_(*conds)
        stmt = stmt.where(clause)
        count_stmt = count_stmt.where(clause)

    total = int((await session.execute(count_stmt)).scalar() or 0)
    total_pages = max(1, (total + page_size - 1) // page_size)
    eff_page = min(page, total_pages)
    users = (await session.execute(stmt.offset((eff_page - 1) * page_size).limit(page_size))).scalars().all()
    uids = [u.id for u in users]

    team_map = await get_team_map_for_users(session)
    latest_consents: dict[int, UserAgreementConsent] = {}
    if uids:
        consent_rows = (
            await session.execute(
                select(UserAgreementConsent)
                .where(UserAgreementConsent.user_id.in_(uids))
                .order_by(desc(UserAgreementConsent.confirmed_at), desc(UserAgreementConsent.id))
            )
        ).scalars().all()
        for c in consent_rows:
            if c.user_id not in latest_consents:
                latest_consents[c.user_id] = c

    solve_counts: dict[int, int] = {}
    author_counts: dict[int, int] = {}
    if uids:
        for uid, cnt in (
            await session.execute(
                select(Submission.user_id, func.count(Submission.id))
                .where(Submission.user_id.in_(uids))
                .group_by(Submission.user_id)
            )
        ).all():
            solve_counts[int(uid)] = int(cnt)
        for uid, cnt in (
            await session.execute(
                select(TaskPackageSubmission.user_id, func.count(TaskPackageSubmission.id))
                .where(TaskPackageSubmission.user_id.in_(uids))
                .group_by(TaskPackageSubmission.user_id)
            )
        ).all():
            author_counts[int(uid)] = int(cnt)

    items = []
    for u in users:
        tinfo = team_map.get(u.id)
        cons = latest_consents.get(u.id)
        items.append(
            {
                "id": u.id,
                "handle": u.handle,
                "display_name": u.display_name,
                "email": u.email,
                "role": u.role,
                "connect_linked": bool(u.connect_sub),
                "team_id": tinfo["team_id"] if tinfo and tinfo["team_id"] > 0 else None,
                "team_name": tinfo["team_name"] if tinfo else None,
                "team_role": tinfo["role"] if tinfo else None,
                "agreement_accepted": bool(cons and cons.accepted_terms_and_privacy),
                "agreement_version": cons.agreement_version if cons else None,
                "agreement_confirmed_at": iso_beijing(cons.confirmed_at) if cons else None,
                "solve_count": solve_counts.get(u.id, 0),
                "author_count": author_counts.get(u.id, 0),
                "created_at": iso_beijing(u.created_at),
            }
        )

    return {
        "items": items,
        "total": total,
        "page": eff_page,
        "page_size": page_size,
        "total_pages": total_pages,
    }


def _rows_to_csv(columns: list[str], rows: list[dict[str, Any]]) -> bytes:
    buf = io.StringIO()
    writer = csv.DictWriter(buf, fieldnames=columns, extrasaction="ignore")
    writer.writeheader()
    for row in rows:
        flat: dict[str, Any] = {}
        for col in columns:
            val = row.get(col)
            if isinstance(val, (dict, list)):
                flat[col] = json.dumps(val, ensure_ascii=False)
            elif val is None:
                flat[col] = ""
            else:
                flat[col] = val
        writer.writerow(flat)
    # UTF-8 with BOM so Excel on Windows opens Chinese text cleanly
    return ("\ufeff" + buf.getvalue()).encode("utf-8")


@admin_router.get("/export/{dataset}")
async def admin_export_dataset(
    dataset: str,
    fmt: str = Query(default="csv", pattern="^(csv|json)$"),
    principal: AdminPrincipal = Depends(require_admin_permission(PERM_ADMIN_READ)),
    session: AsyncSession = Depends(get_session),
) -> Response:
    ds = dataset.strip().lower()
    if ds == "audit" and not principal.capabilities.get("can_view_audit"):
        raise HTTPException(status_code=403, detail="Missing permission: admin:audit:read")

    rows: list[dict[str, Any]] = []
    columns: list[str] = []
    team_map = await get_team_map_for_users(session)

    if ds == "submissions":
        columns = [
            "id", "user_handle", "team_name", "track", "competition", "model_name",
            "agent_harness", "trust_tier", "status", "eval_state", "public_reward", "zero_reason", "created_at",
        ]
        res = (
            await session.execute(
                select(Submission, User.handle)
                .outerjoin(User, User.id == Submission.user_id)
                .order_by(desc(Submission.created_at))
                .limit(5000)
            )
        ).all()
        for r, handle in res:
            tinfo = team_map.get(r.user_id)
            rows.append({
                "id": r.id,
                "user_handle": handle or f"uid:{r.user_id}",
                "team_name": tinfo["team_name"] if tinfo else "",
                "track": r.track,
                "competition": r.competition or "",
                "model_name": r.model_name or "",
                "agent_harness": r.agent_harness or "",
                "trust_tier": r.trust_tier or "",
                "status": r.status,
                "eval_state": r.eval_state,
                "public_reward": r.public_reward,
                "zero_reason": r.zero_reason or "",
                "created_at": iso_beijing(r.created_at),
            })
    elif ds == "author":
        columns = [
            "id", "user_handle", "team_name", "title", "task_slug", "target_track",
            "status", "score", "grade", "passed", "package_filename", "created_at", "reviewed_at",
        ]
        res = (
            await session.execute(
                select(TaskPackageSubmission, User.handle)
                .outerjoin(User, User.id == TaskPackageSubmission.user_id)
                .order_by(desc(TaskPackageSubmission.created_at))
                .limit(5000)
            )
        ).all()
        for r, handle in res:
            tinfo = team_map.get(r.user_id)
            pending_review = _is_pending_review(r.review_json)
            rows.append({
                "id": r.id,
                "user_handle": handle or f"uid:{r.user_id}",
                "team_name": tinfo["team_name"] if tinfo else "",
                "title": r.title,
                "task_slug": r.task_slug,
                "target_track": r.target_track,
                "status": r.status,
                "score": None if pending_review else r.score,
                "grade": "待复核" if pending_review else r.grade,
                "passed": False if pending_review else r.passed,
                "package_filename": r.package_filename,
                "created_at": iso_beijing(r.created_at),
                "reviewed_at": iso_beijing(r.reviewed_at) or "",
            })
    elif ds == "teams":
        await _backfill_all_legacy_registrations(session)
        columns = [
            "id", "name", "invite_code", "affiliation", "member_count", "member_handles",
            "selected_tracks", "starter_task_choice", "members_note", "created_at",
        ]
        teams = (await session.execute(select(Team).order_by(desc(Team.created_at)))).scalars().all()
        for t in teams:
            s = await serialize_team(session, t, include_invite_code=True)
            rows.append({
                "id": s["id"],
                "name": s["name"],
                "invite_code": s["invite_code"],
                "affiliation": s["affiliation"],
                "member_count": s["member_count"],
                "member_handles": ", ".join(f"@{m['handle']}({m['role']})" for m in s["members"]),
                "selected_tracks": ", ".join(s["selected_track_labels_zh"]),
                "starter_task_choice": s["starter_task_label_zh"],
                "members_note": s["members_note"],
                "created_at": s["created_at"],
            })
    elif ds == "users":
        columns = [
            "id", "handle", "display_name", "email", "role", "team_name", "team_role",
            "agreement_accepted", "agreement_version", "created_at",
        ]
        all_users = (await session.execute(select(User).order_by(desc(User.created_at)).limit(5000))).scalars().all()
        consents = (
            await session.execute(select(UserAgreementConsent).order_by(desc(UserAgreementConsent.confirmed_at)))
        ).scalars().all()
        latest_c: dict[int, UserAgreementConsent] = {}
        for c in consents:
            if c.user_id not in latest_c:
                latest_c[c.user_id] = c
        for u in all_users:
            tinfo = team_map.get(u.id)
            cons = latest_c.get(u.id)
            rows.append({
                "id": u.id,
                "handle": u.handle,
                "display_name": u.display_name,
                "email": u.email or "",
                "role": u.role,
                "team_name": tinfo["team_name"] if tinfo else "",
                "team_role": tinfo["role"] if tinfo else "",
                "agreement_accepted": bool(cons and cons.accepted_terms_and_privacy),
                "agreement_version": cons.agreement_version if cons else "",
                "created_at": iso_beijing(u.created_at) or "",
            })
    elif ds == "audit":
        columns = ["id", "actor", "action", "target_type", "target_id", "reason", "before", "after", "created_at"]
        logs = (
            await session.execute(select(AdminAuditLog).order_by(desc(AdminAuditLog.created_at)).limit(5000))
        ).scalars().all()
        for r in logs:
            rows.append({
                "id": r.id,
                "actor": r.actor,
                "action": r.action,
                "target_type": r.target_type,
                "target_id": r.target_id,
                "reason": r.reason,
                "before": r.before_json,
                "after": r.after_json,
                "created_at": iso_beijing(r.created_at),
            })
    else:
        raise HTTPException(status_code=400, detail="Unsupported export dataset")

    stamp = now_beijing().strftime("%Y%m%d_%H%M%S")
    if fmt == "json":
        payload = json.dumps({"dataset": ds, "count": len(rows), "items": rows}, ensure_ascii=False, indent=2).encode("utf-8")
        return Response(
            content=payload,
            media_type="application/json; charset=utf-8",
            headers={"Content-Disposition": f'attachment; filename="astro_{ds}_{stamp}.json"'},
        )
    return Response(
        content=_rows_to_csv(columns, rows),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="astro_{ds}_{stamp}.csv"'},
    )


# ------------------------------------------------------------------
# Non-Public / Governed Asset Release Management (Admin API Only)
#   1. Official Two Tasks: /api/v1/admin/official-tasks/*
#   2. Private Eval Pipeline: /api/v1/admin/pipeline/*
#   3. Privacy Policy & Terms of Service: /api/v1/admin/legal/*
# ------------------------------------------------------------------


class OfficialTaskReleaseCreateRequest(BaseModel):
    actor: str | None = Field(default=None, max_length=64)
    reason: str = Field(min_length=2, max_length=500, description="Mandatory audit reason")
    version: str = Field(min_length=1, max_length=64, description="Release version tag, e.g. v3.1.0")
    title: str | None = Field(default=None, max_length=200)
    top_k: int | None = Field(default=None, ge=1, le=1000)
    physics_key: str | None = Field(default=None, max_length=64)
    weights: dict[str, float] | None = None
    budget_hours: float | None = Field(default=None, ge=0.1, le=168.0)
    is_active_track: bool | None = None
    data_version_sha256: str | None = Field(default=None, max_length=128)
    public_summary: str | None = Field(default=None, max_length=2000)
    private_instruction_md: str | None = None
    private_task_toml: str | None = None
    eval_overrides: dict[str, Any] | None = None
    private_notes: str | None = Field(default=None, max_length=2000)
    release_notes: str = Field(default="", max_length=2000)
    publish: bool = False


class AssetPublishRequest(BaseModel):
    actor: str | None = Field(default=None, max_length=64)
    reason: str = Field(min_length=2, max_length=500, description="Mandatory audit reason")


class AssetRollbackRequest(BaseModel):
    actor: str | None = Field(default=None, max_length=64)
    reason: str = Field(min_length=2, max_length=500, description="Mandatory audit reason")
    target_version: str | None = Field(default=None, max_length=64)


class PipelineReleaseCreateRequest(BaseModel):
    actor: str | None = Field(default=None, max_length=64)
    reason: str = Field(min_length=2, max_length=500, description="Mandatory audit reason")
    version: str = Field(min_length=1, max_length=64, description="Pipeline release tag, e.g. v1.1.0")
    git_ref: str | None = Field(default=None, max_length=128, description="Private repo branch/tag/commit ref")
    rubrics_version: str | None = Field(default=None, max_length=128)
    config: dict[str, Any] | None = Field(default=None, description="Optional L0-L5 pipeline config snapshot")
    sync_forgejo: bool = False
    apply_runtime_sync: bool = False
    release_notes: str = Field(default="", max_length=2000)
    publish: bool = False


class PipelineReleasePublishRequest(BaseModel):
    actor: str | None = Field(default=None, max_length=64)
    reason: str = Field(min_length=2, max_length=500, description="Mandatory audit reason")
    apply_runtime_sync: bool = False
    sync_forgejo: bool = False


class PipelineRollbackRequest(BaseModel):
    actor: str | None = Field(default=None, max_length=64)
    reason: str = Field(min_length=2, max_length=500, description="Mandatory audit reason")
    target_version: str | None = Field(default=None, max_length=64)
    apply_runtime_sync: bool = False
    sync_forgejo: bool = False


class LegalReleaseCreateRequest(BaseModel):
    actor: str | None = Field(default=None, max_length=64)
    reason: str = Field(min_length=2, max_length=500, description="Mandatory audit reason")
    version: str = Field(min_length=1, max_length=64, description="Release/agreement version, e.g. 2026-12-30-v2")
    agreement_version: str | None = Field(default=None, max_length=64)
    terms_version: str | None = Field(default=None, max_length=64)
    privacy_version: str | None = Field(default=None, max_length=64)
    platform_operator: str | None = Field(default=None, max_length=120)
    terms_url: str | None = Field(default=None, max_length=256)
    privacy_url: str | None = Field(default=None, max_length=256)
    required_checkbox_text: str | None = Field(default=None, max_length=256)
    major_outcome_notice: dict[str, Any] | None = None
    terms: dict[str, Any] | None = None
    privacy: dict[str, Any] | None = None
    release_notes: str = Field(default="", max_length=2000)
    publish: bool = False


# ---- 1. Official Two Competition Tasks ----


@admin_router.get("/official-tasks")
async def admin_list_official_tasks(
    _principal: AdminPrincipal = Depends(require_admin_permission(PERM_ADMIN_READ)),
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    items: list[dict[str, Any]] = []
    for slug in OFFICIAL_TASK_SLUGS:
        active = await get_active_release(session, ASSET_TYPE_OFFICIAL_TASK, slug)
        releases = await list_releases(session, ASSET_TYPE_OFFICIAL_TASK, slug, limit=20)
        active_payload = (
            normalize_official_task_payload(slug, active.payload_json or {})
            if active is not None
            else dict(DEFAULT_OFFICIAL_TASKS[slug])
        )
        items.append(
            {
                "slug": slug,
                "active_version": active.version if active is not None else "builtin",
                "published_at": iso_beijing(active.published_at) if active else None,
                "published_by": active.published_by if active else None,
                "active_config": active_payload,
                "runtime_dir": get_official_task_runtime_summary(slug),
                "releases_count": len(releases),
            }
        )
    return {"items": items, "official_task_slugs": list(OFFICIAL_TASK_SLUGS)}


@admin_router.get("/official-tasks/{slug}")
async def admin_get_official_task(
    slug: str,
    limit: int = Query(default=30, ge=1, le=100),
    _principal: AdminPrincipal = Depends(require_admin_permission(PERM_ADMIN_READ)),
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    clean_slug = validate_official_task_slug(slug)
    active = await get_active_release(session, ASSET_TYPE_OFFICIAL_TASK, clean_slug)
    releases = await list_releases(session, ASSET_TYPE_OFFICIAL_TASK, clean_slug, limit=limit)
    active_payload = (
        normalize_official_task_payload(clean_slug, active.payload_json or {})
        if active is not None
        else dict(DEFAULT_OFFICIAL_TASKS[clean_slug])
    )
    return {
        "slug": clean_slug,
        "active_version": active.version if active is not None else "builtin",
        "active_config": active_payload,
        "defaults": DEFAULT_OFFICIAL_TASKS[clean_slug],
        "runtime_dir": get_official_task_runtime_summary(clean_slug),
        "releases": [serialize_release(r) for r in releases],
    }


@admin_router.post("/official-tasks/{slug}/releases")
async def admin_create_official_task_release(
    slug: str,
    req: OfficialTaskReleaseCreateRequest,
    principal: AdminPrincipal = Depends(require_admin_permission(PERM_ADMIN_PIPELINE_MANAGE)),
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    clean_slug = validate_official_task_slug(slug)
    actor = _resolve_audit_actor(principal, req.actor)
    active = await get_active_release(session, ASSET_TYPE_OFFICIAL_TASK, clean_slug)
    base_raw = dict(active.payload_json or {}) if active is not None else dict(DEFAULT_OFFICIAL_TASKS[clean_slug])
    incoming = req.model_dump(
        exclude={"actor", "reason", "version", "release_notes", "publish"},
        exclude_none=True,
    )
    base_raw.update(incoming)
    payload = normalize_official_task_payload(clean_slug, base_raw)

    rel, idempotent_hit, prev_summary = await create_release(
        session,
        asset_type=ASSET_TYPE_OFFICIAL_TASK,
        asset_key=clean_slug,
        version=req.version,
        payload=payload,
        release_notes=req.release_notes,
        actor=actor,
        publish=req.publish,
    )
    audit = AdminAuditLog(
        actor=actor,
        action="publish_official_task_release" if req.publish else "create_official_task_release",
        target_type="official_task",
        target_id=f"{clean_slug}@{rel.version}",
        reason=req.reason.strip(),
        before_json=prev_summary or {},
        after_json=serialize_release(rel, include_payload=False),
    )
    session.add(audit)
    await session.commit()
    await session.refresh(rel)
    await session.refresh(audit)
    return {
        "ok": True,
        "idempotent": idempotent_hit,
        "release": serialize_release(rel),
        "actor": actor,
        "auth_via": principal.auth_via,
        "audit_id": audit.id,
    }


@admin_router.post("/official-tasks/{slug}/releases/{version}/bundle")
async def admin_upload_official_task_bundle(
    slug: str,
    version: str,
    bundle_file: UploadFile = File(...),
    reason: str = Form(..., min_length=2, max_length=500),
    actor_label: str | None = Form(default=None, alias="actor", max_length=64),
    principal: AdminPrincipal = Depends(require_admin_permission(PERM_ADMIN_PIPELINE_MANAGE)),
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    clean_slug = validate_official_task_slug(slug)
    clean_ver = validate_version_tag(version)
    actor = _resolve_audit_actor(principal, actor_label)
    rel = await get_release_by_version(session, ASSET_TYPE_OFFICIAL_TASK, clean_slug, clean_ver)
    if rel is None:
        raise HTTPException(
            status_code=404,
            detail=f"Official task release '{clean_slug}@{clean_ver}' not found; create the release first",
        )
    raw_bytes = await bundle_file.read()
    uri, sha256 = save_private_task_bundle(clean_slug, clean_ver, bundle_file.filename or "bundle.zip", raw_bytes)
    before = {"artifact_sha256": rel.artifact_sha256, "has_artifact": bool(rel.artifact_uri)}
    rel.artifact_uri = uri
    rel.artifact_sha256 = sha256
    updated_payload = dict(rel.payload_json or {})
    updated_payload["data_version_sha256"] = sha256
    rel.payload_json = updated_payload

    audit = AdminAuditLog(
        actor=actor,
        action="upload_official_task_bundle",
        target_type="official_task",
        target_id=f"{clean_slug}@{clean_ver}",
        reason=reason.strip(),
        before_json=before,
        after_json={"artifact_sha256": sha256, "size_bytes": len(raw_bytes), "filename": bundle_file.filename},
    )
    session.add(audit)
    await session.commit()
    await session.refresh(rel)
    await session.refresh(audit)
    return {
        "ok": True,
        "slug": clean_slug,
        "version": clean_ver,
        "artifact_sha256": sha256,
        "size_bytes": len(raw_bytes),
        "release": serialize_release(rel),
        "actor": actor,
        "audit_id": audit.id,
    }


@admin_router.post("/official-tasks/{slug}/releases/{version}/publish")
async def admin_publish_official_task_release(
    slug: str,
    version: str,
    req: AssetPublishRequest,
    principal: AdminPrincipal = Depends(require_admin_permission(PERM_ADMIN_PIPELINE_MANAGE)),
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    clean_slug = validate_official_task_slug(slug)
    actor = _resolve_audit_actor(principal, req.actor)
    rel, prev_summary = await publish_release(
        session,
        asset_type=ASSET_TYPE_OFFICIAL_TASK,
        asset_key=clean_slug,
        version=version,
        actor=actor,
    )
    audit = AdminAuditLog(
        actor=actor,
        action="publish_official_task_release",
        target_type="official_task",
        target_id=f"{clean_slug}@{rel.version}",
        reason=req.reason.strip(),
        before_json=prev_summary or {},
        after_json=serialize_release(rel, include_payload=False),
    )
    session.add(audit)
    await session.commit()
    await session.refresh(rel)
    await session.refresh(audit)
    return {
        "ok": True,
        "release": serialize_release(rel),
        "previous_active": prev_summary,
        "actor": actor,
        "auth_via": principal.auth_via,
        "audit_id": audit.id,
    }


@admin_router.post("/official-tasks/{slug}/rollback")
async def admin_rollback_official_task(
    slug: str,
    req: AssetRollbackRequest,
    principal: AdminPrincipal = Depends(require_admin_permission(PERM_ADMIN_PIPELINE_MANAGE)),
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    clean_slug = validate_official_task_slug(slug)
    actor = _resolve_audit_actor(principal, req.actor)
    rel, prev_summary = await rollback_release(
        session,
        asset_type=ASSET_TYPE_OFFICIAL_TASK,
        asset_key=clean_slug,
        target_version=req.target_version,
        actor=actor,
    )
    audit = AdminAuditLog(
        actor=actor,
        action="rollback_official_task_release",
        target_type="official_task",
        target_id=f"{clean_slug}@{rel.version}",
        reason=req.reason.strip(),
        before_json=prev_summary or {},
        after_json=serialize_release(rel, include_payload=False),
    )
    session.add(audit)
    await session.commit()
    await session.refresh(rel)
    await session.refresh(audit)
    return {
        "ok": True,
        "release": serialize_release(rel),
        "rolled_back_from": prev_summary,
        "actor": actor,
        "auth_via": principal.auth_via,
        "audit_id": audit.id,
    }


# ---- 2. Private Evaluation Pipeline Releases & Runtime Sync ----


@admin_router.get("/pipeline/status")
async def admin_get_pipeline_status(
    _principal: AdminPrincipal = Depends(require_admin_permission(PERM_ADMIN_READ)),
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    runtime = await get_pipeline_runtime_status()
    cfg, cfg_ver, cfg_by, cfg_at = await get_active_pipeline_config(session)
    active_rel = await get_active_release(session, ASSET_TYPE_EVAL_PIPELINE, EVAL_PIPELINE_KEY)
    releases = await list_releases(session, ASSET_TYPE_EVAL_PIPELINE, EVAL_PIPELINE_KEY, limit=20)
    return {
        "runtime": runtime,
        "active_release": serialize_release(active_rel) if active_rel else None,
        "pipeline_config": {
            "version": cfg_ver,
            "updated_by": cfg_by,
            "updated_at": iso_beijing(cfg_at),
            "config": cfg,
        },
        "releases_count": len(releases),
    }


@admin_router.get("/pipeline/releases")
async def admin_list_pipeline_releases(
    limit: int = Query(default=30, ge=1, le=100),
    _principal: AdminPrincipal = Depends(require_admin_permission(PERM_ADMIN_READ)),
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    active_rel = await get_active_release(session, ASSET_TYPE_EVAL_PIPELINE, EVAL_PIPELINE_KEY)
    releases = await list_releases(session, ASSET_TYPE_EVAL_PIPELINE, EVAL_PIPELINE_KEY, limit=limit)
    return {
        "active_version": active_rel.version if active_rel else None,
        "items": [serialize_release(r) for r in releases],
    }


@admin_router.post("/pipeline/releases")
async def admin_create_pipeline_release(
    req: PipelineReleaseCreateRequest,
    principal: AdminPrincipal = Depends(require_admin_permission(PERM_ADMIN_PIPELINE_MANAGE)),
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    actor = _resolve_audit_actor(principal, req.actor)
    clean_git_ref = validate_git_ref(req.git_ref) if req.git_ref else None
    current_cfg, _, _, _ = await get_active_pipeline_config(session)
    effective_cfg = req.config if req.config is not None else current_cfg

    payload: dict[str, Any] = {
        "git_ref": clean_git_ref,
        "rubrics_version": (req.rubrics_version or "").strip()[:128] or None,
        "config": effective_cfg,
        "sync_forgejo": bool(req.sync_forgejo),
    }

    rel, idempotent_hit, prev_summary = await create_release(
        session,
        asset_type=ASSET_TYPE_EVAL_PIPELINE,
        asset_key=EVAL_PIPELINE_KEY,
        version=req.version,
        payload=payload,
        release_notes=req.release_notes,
        actor=actor,
        publish=req.publish,
    )

    sync_result: dict[str, Any] | None = None
    if req.publish:
        if req.config is not None:
            await save_pipeline_config(session, req.config, actor=actor)
        if req.apply_runtime_sync and clean_git_ref:
            sync_result = await sync_pipeline_runtime(clean_git_ref, sync_forgejo=req.sync_forgejo)
            merged_p = dict(rel.payload_json or {})
            merged_p["resolved_git_sha"] = sync_result.get("git_head_sha")
            rel.payload_json = merged_p

    audit = AdminAuditLog(
        actor=actor,
        action="publish_pipeline_release" if req.publish else "create_pipeline_release",
        target_type="eval_pipeline",
        target_id=f"{EVAL_PIPELINE_KEY}@{rel.version}",
        reason=req.reason.strip(),
        before_json=prev_summary or {},
        after_json={
            **serialize_release(rel, include_payload=False),
            "git_ref": clean_git_ref,
            "runtime_synced": bool(sync_result),
        },
    )
    session.add(audit)
    await session.commit()
    await session.refresh(rel)
    await session.refresh(audit)
    return {
        "ok": True,
        "idempotent": idempotent_hit,
        "release": serialize_release(rel),
        "runtime_sync": sync_result,
        "actor": actor,
        "auth_via": principal.auth_via,
        "audit_id": audit.id,
    }


@admin_router.post("/pipeline/releases/{version}/publish")
async def admin_publish_pipeline_release(
    version: str,
    req: PipelineReleasePublishRequest,
    principal: AdminPrincipal = Depends(require_admin_permission(PERM_ADMIN_PIPELINE_MANAGE)),
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    actor = _resolve_audit_actor(principal, req.actor)
    rel, prev_summary = await publish_release(
        session,
        asset_type=ASSET_TYPE_EVAL_PIPELINE,
        asset_key=EVAL_PIPELINE_KEY,
        version=version,
        actor=actor,
    )
    payload = dict(rel.payload_json or {})
    if isinstance(payload.get("config"), dict):
        await save_pipeline_config(session, payload["config"], actor=actor)

    sync_result: dict[str, Any] | None = None
    git_ref = payload.get("git_ref")
    if req.apply_runtime_sync and isinstance(git_ref, str) and git_ref.strip():
        sync_result = await sync_pipeline_runtime(
            git_ref,
            sync_forgejo=bool(req.sync_forgejo or payload.get("sync_forgejo")),
        )
        payload["resolved_git_sha"] = sync_result.get("git_head_sha")
        rel.payload_json = payload

    audit = AdminAuditLog(
        actor=actor,
        action="publish_pipeline_release",
        target_type="eval_pipeline",
        target_id=f"{EVAL_PIPELINE_KEY}@{rel.version}",
        reason=req.reason.strip(),
        before_json=prev_summary or {},
        after_json={
            **serialize_release(rel, include_payload=False),
            "runtime_synced": bool(sync_result),
        },
    )
    session.add(audit)
    await session.commit()
    await session.refresh(rel)
    await session.refresh(audit)
    return {
        "ok": True,
        "release": serialize_release(rel),
        "previous_active": prev_summary,
        "runtime_sync": sync_result,
        "actor": actor,
        "auth_via": principal.auth_via,
        "audit_id": audit.id,
    }


@admin_router.post("/pipeline/rollback")
async def admin_rollback_pipeline_release(
    req: PipelineRollbackRequest,
    principal: AdminPrincipal = Depends(require_admin_permission(PERM_ADMIN_PIPELINE_MANAGE)),
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    actor = _resolve_audit_actor(principal, req.actor)
    rel, prev_summary = await rollback_release(
        session,
        asset_type=ASSET_TYPE_EVAL_PIPELINE,
        asset_key=EVAL_PIPELINE_KEY,
        target_version=req.target_version,
        actor=actor,
    )
    payload = dict(rel.payload_json or {})
    if isinstance(payload.get("config"), dict):
        await save_pipeline_config(session, payload["config"], actor=actor)

    sync_result: dict[str, Any] | None = None
    ref_to_sync = payload.get("resolved_git_sha") or payload.get("git_ref")
    if req.apply_runtime_sync and isinstance(ref_to_sync, str) and ref_to_sync.strip():
        sync_result = await sync_pipeline_runtime(ref_to_sync, sync_forgejo=req.sync_forgejo)

    audit = AdminAuditLog(
        actor=actor,
        action="rollback_pipeline_release",
        target_type="eval_pipeline",
        target_id=f"{EVAL_PIPELINE_KEY}@{rel.version}",
        reason=req.reason.strip(),
        before_json=prev_summary or {},
        after_json={
            **serialize_release(rel, include_payload=False),
            "runtime_synced": bool(sync_result),
        },
    )
    session.add(audit)
    await session.commit()
    await session.refresh(rel)
    await session.refresh(audit)
    return {
        "ok": True,
        "release": serialize_release(rel),
        "rolled_back_from": prev_summary,
        "runtime_sync": sync_result,
        "actor": actor,
        "auth_via": principal.auth_via,
        "audit_id": audit.id,
    }


# ---- 3. Privacy Policy & Terms of Service Releases ----


@admin_router.get("/legal/releases")
async def admin_list_legal_releases(
    limit: int = Query(default=30, ge=1, le=100),
    _principal: AdminPrincipal = Depends(require_admin_permission(PERM_ADMIN_READ)),
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    active_doc = await get_active_legal_documents(session)
    active_rel = await get_active_release(session, ASSET_TYPE_LEGAL_DOCUMENT, LEGAL_DOCUMENT_KEY)
    releases = await list_releases(session, ASSET_TYPE_LEGAL_DOCUMENT, LEGAL_DOCUMENT_KEY, limit=limit)
    return {
        "active_version": active_rel.version if active_rel else active_doc["agreement_version"],
        "active_source": "release" if active_rel else "builtin_default",
        "active_documents": active_doc,
        "builtin_default": get_legal_documents_payload(),
        "items": [serialize_release(r) for r in releases],
    }


@admin_router.post("/legal/releases")
async def admin_create_legal_release(
    req: LegalReleaseCreateRequest,
    principal: AdminPrincipal = Depends(require_admin_permission(PERM_ADMIN_PIPELINE_MANAGE)),
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    actor = _resolve_audit_actor(principal, req.actor)
    current_doc = await get_active_legal_documents(session)
    incoming = req.model_dump(
        exclude={"actor", "reason", "version", "release_notes", "publish"},
        exclude_none=True,
    )
    # Default agreement_version to the release version if not separately provided
    if "agreement_version" not in incoming:
        incoming["agreement_version"] = req.version.strip()
    if "privacy" in incoming and "privacy_version" not in incoming:
        incoming["privacy_version"] = incoming["agreement_version"]
    if "terms" in incoming and "terms_version" not in incoming:
        incoming["terms_version"] = incoming["agreement_version"]

    payload = normalize_legal_documents_payload(incoming, base=current_doc)
    # Strip transient runtime metadata keys before persisting
    payload.pop("release_version", None)
    payload.pop("published_at", None)

    rel, idempotent_hit, prev_summary = await create_release(
        session,
        asset_type=ASSET_TYPE_LEGAL_DOCUMENT,
        asset_key=LEGAL_DOCUMENT_KEY,
        version=req.version,
        payload=payload,
        release_notes=req.release_notes,
        actor=actor,
        publish=req.publish,
    )
    audit = AdminAuditLog(
        actor=actor,
        action="publish_legal_release" if req.publish else "create_legal_release",
        target_type="legal_document",
        target_id=f"{LEGAL_DOCUMENT_KEY}@{rel.version}",
        reason=req.reason.strip(),
        before_json=prev_summary or {},
        after_json={
            **serialize_release(rel, include_payload=False),
            "agreement_version": payload["agreement_version"],
            "terms_version": payload["terms_version"],
            "privacy_version": payload["privacy_version"],
        },
    )
    session.add(audit)
    await session.commit()
    await session.refresh(rel)
    await session.refresh(audit)
    return {
        "ok": True,
        "idempotent": idempotent_hit,
        "release": serialize_release(rel),
        "actor": actor,
        "auth_via": principal.auth_via,
        "audit_id": audit.id,
    }


@admin_router.post("/legal/releases/{version}/publish")
async def admin_publish_legal_release(
    version: str,
    req: AssetPublishRequest,
    principal: AdminPrincipal = Depends(require_admin_permission(PERM_ADMIN_PIPELINE_MANAGE)),
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    actor = _resolve_audit_actor(principal, req.actor)
    rel, prev_summary = await publish_release(
        session,
        asset_type=ASSET_TYPE_LEGAL_DOCUMENT,
        asset_key=LEGAL_DOCUMENT_KEY,
        version=version,
        actor=actor,
    )
    audit = AdminAuditLog(
        actor=actor,
        action="publish_legal_release",
        target_type="legal_document",
        target_id=f"{LEGAL_DOCUMENT_KEY}@{rel.version}",
        reason=req.reason.strip(),
        before_json=prev_summary or {},
        after_json=serialize_release(rel, include_payload=False),
    )
    session.add(audit)
    await session.commit()
    await session.refresh(rel)
    await session.refresh(audit)
    return {
        "ok": True,
        "release": serialize_release(rel),
        "previous_active": prev_summary,
        "actor": actor,
        "auth_via": principal.auth_via,
        "audit_id": audit.id,
    }


@admin_router.post("/legal/rollback")
async def admin_rollback_legal_release(
    req: AssetRollbackRequest,
    principal: AdminPrincipal = Depends(require_admin_permission(PERM_ADMIN_PIPELINE_MANAGE)),
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    actor = _resolve_audit_actor(principal, req.actor)
    rel, prev_summary = await rollback_release(
        session,
        asset_type=ASSET_TYPE_LEGAL_DOCUMENT,
        asset_key=LEGAL_DOCUMENT_KEY,
        target_version=req.target_version,
        actor=actor,
    )
    audit = AdminAuditLog(
        actor=actor,
        action="rollback_legal_release",
        target_type="legal_document",
        target_id=f"{LEGAL_DOCUMENT_KEY}@{rel.version}",
        reason=req.reason.strip(),
        before_json=prev_summary or {},
        after_json=serialize_release(rel, include_payload=False),
    )
    session.add(audit)
    await session.commit()
    await session.refresh(rel)
    await session.refresh(audit)
    return {
        "ok": True,
        "release": serialize_release(rel),
        "rolled_back_from": prev_summary,
        "actor": actor,
        "auth_via": principal.auth_via,
        "audit_id": audit.id,
    }


# =====================================================================
# Personal Admin Delegated API Keys (/api/v1/admin/keys)
# =====================================================================


class AdminApiKeyCreateRequest(BaseModel):
    label: str = Field(..., min_length=1, max_length=64, description="Key display label")
    scopes: list[str] | None = Field(
        default=None,
        description="Optional subset of admin:* permissions; defaults to creator's granted admin capabilities",
    )
    expires_in_days: int | None = Field(
        default=90,
        ge=1,
        le=365,
        description="Expiration in days (1-365); set null for non-expiring key",
    )
    agent_type: str = Field(default="cli", max_length=32)


def _serialize_admin_api_key(r: ApiKey, *, raw_key: str | None = None) -> dict[str, Any]:
    now = utcnow()
    exp = r.expires_at
    is_expired = False
    if exp is not None:
        exp_utc = exp if exp.tzinfo is not None else exp.replace(tzinfo=timezone.utc)
        is_expired = exp_utc <= now
    out: dict[str, Any] = {
        "id": r.id,
        "key_prefix": r.key_prefix,
        "key_scope": r.key_scope or "admin",
        "scopes": list(r.scopes_json or []),
        "agent_type": r.agent_type,
        "label": r.label,
        "is_active": bool(r.is_active) and not is_expired,
        "is_revoked": not bool(r.is_active),
        "is_expired": is_expired,
        "expires_at": iso_beijing(r.expires_at),
        "last_used_at": iso_beijing(r.last_used_at),
        "revoked_at": iso_beijing(r.revoked_at),
        "created_at": iso_beijing(r.created_at),
    }
    if raw_key is not None:
        out["api_key"] = raw_key
    return out


@admin_router.get("/keys")
async def admin_list_api_keys(
    principal: AdminPrincipal = Depends(require_admin_permission(None)),
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    granted_scopes = [
        {"scope": spec["scope"], "label": spec["label"]}
        for spec in ADMIN_KEY_SCOPE_SPECS
        if principal.capabilities.get(spec["cap"], False)
    ]
    if principal.user_id is None:
        return {
            "items": [],
            "available_scopes": granted_scopes,
            "can_create": False,
            "reason": "Sign in with your personal Annealing Connect account to manage personal Admin API keys",
            "actor": principal.actor,
            "auth_via": principal.auth_via,
        }
    rows = (
        await session.execute(
            select(ApiKey)
            .where(ApiKey.user_id == principal.user_id, ApiKey.key_scope == "admin")
            .order_by(desc(ApiKey.created_at))
        )
    ).scalars().all()
    return {
        "items": [_serialize_admin_api_key(r) for r in rows],
        "available_scopes": granted_scopes,
        "can_create": principal.auth_via != "admin_api_key",
        "reason": (
            "Admin API keys cannot mint new Admin API keys; sign in via browser or Connect PAT"
            if principal.auth_via == "admin_api_key"
            else None
        ),
        "actor": principal.actor,
        "auth_via": principal.auth_via,
    }


@admin_router.post("/keys")
async def admin_create_api_key(
    req: AdminApiKeyCreateRequest,
    principal: AdminPrincipal = Depends(require_admin_permission(None)),
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    if principal.user_id is None:
        raise HTTPException(
            status_code=400,
            detail="Personal user identity required; sign in with Annealing Connect instead of static X-Admin-Key",
        )
    if principal.auth_via == "admin_api_key":
        raise HTTPException(
            status_code=403,
            detail="Admin API keys cannot mint new Admin API keys; sign in via browser or Connect PAT",
        )

    granted_scopes = [
        spec["scope"]
        for spec in ADMIN_KEY_SCOPE_SPECS
        if principal.capabilities.get(spec["cap"], False)
    ]
    if not granted_scopes:
        raise HTTPException(status_code=403, detail="Account has no admin capabilities to delegate")

    if req.scopes is not None and len(req.scopes) > 0:
        requested = [s.strip() for s in req.scopes if s and s.strip()]
        invalid = [s for s in requested if s not in _ADMIN_PERM_TO_CAP]
        if invalid:
            raise HTTPException(status_code=422, detail=f"Unsupported admin key scopes: {invalid}")
        unauthorized = [s for s in requested if s not in granted_scopes]
        if unauthorized:
            raise HTTPException(
                status_code=403,
                detail=f"Cannot grant scopes beyond your current permissions: {unauthorized}",
            )
        final_scopes = list(dict.fromkeys(requested))
    else:
        final_scopes = granted_scopes

    active_rows = (
        await session.execute(
            select(ApiKey).where(
                ApiKey.user_id == principal.user_id,
                ApiKey.key_scope == "admin",
                ApiKey.is_active == True,  # noqa: E712
            )
        )
    ).scalars().all()
    if len(active_rows) >= 10:
        raise HTTPException(status_code=400, detail="Maximum active Admin API keys reached (10); revoke unused keys first")

    clean_label = req.label.strip()
    raw_key = f"astro_adm_{secrets.token_urlsafe(24)}"
    expires_at = utcnow() + timedelta(days=req.expires_in_days) if req.expires_in_days else None
    key_row = ApiKey(
        user_id=principal.user_id,
        key_hash=hash_api_key(raw_key),
        key_prefix=raw_key[:18],
        key_scope="admin",
        scopes_json=final_scopes,
        agent_type=(req.agent_type or "cli").strip()[:32] or "cli",
        label=clean_label,
        rate_limit_rpm=180,
        expires_at=expires_at,
        is_active=True,
    )
    session.add(key_row)
    await session.flush()

    audit = AdminAuditLog(
        actor=principal.actor[:64],
        action="create_admin_api_key",
        target_type="api_key",
        target_id=str(key_row.id),
        reason=f"Create personal Admin API key: {clean_label}",
        before_json={},
        after_json={
            "key_prefix": key_row.key_prefix,
            "label": clean_label,
            "scopes": final_scopes,
            "expires_at": iso_beijing(expires_at),
        },
    )
    session.add(audit)
    await session.commit()
    await session.refresh(key_row)
    await session.refresh(audit)

    out = _serialize_admin_api_key(key_row, raw_key=raw_key)
    out["audit_id"] = audit.id
    return out


@admin_router.delete("/keys/{key_id}")
async def admin_revoke_api_key(
    key_id: int,
    principal: AdminPrincipal = Depends(require_admin_permission(None)),
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    if principal.user_id is None:
        raise HTTPException(
            status_code=400,
            detail="Personal user identity required; sign in with Annealing Connect instead of static X-Admin-Key",
        )
    key_row = await session.get(ApiKey, key_id)
    if key_row is None or key_row.user_id != principal.user_id or (key_row.key_scope or "participant") != "admin":
        raise HTTPException(status_code=404, detail="Admin API key not found")

    was_active = bool(key_row.is_active)
    key_row.is_active = False
    if key_row.revoked_at is None:
        key_row.revoked_at = utcnow()

    audit = AdminAuditLog(
        actor=principal.actor[:64],
        action="revoke_admin_api_key",
        target_type="api_key",
        target_id=str(key_row.id),
        reason=f"Revoke personal Admin API key: {key_row.label or key_row.key_prefix}",
        before_json={"key_prefix": key_row.key_prefix, "is_active": was_active},
        after_json={"key_prefix": key_row.key_prefix, "is_active": False},
    )
    session.add(audit)
    await session.commit()
    await session.refresh(audit)
    return {
        "id": key_row.id,
        "is_active": False,
        "revoked_at": iso_beijing(key_row.revoked_at),
        "audit_id": audit.id,
    }
