"""Authentication (Annealing Connect v1.3.0 OIDC/Introspect/PDP + API Key + HttpOnly Web Session Cookie),
fine-grained permission dependencies, stream tokens, and DTO mapper."""

from __future__ import annotations

import hashlib
import hmac
import re
import secrets
import time
from collections.abc import Callable
from datetime import datetime, timezone
from typing import Any

from fastapi import Depends, Header, HTTPException, Query, Request, Response
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from backend.app.config import settings
from backend.app.db.models import ApiKey, User, WebSession
from backend.app.db.session import get_session
from backend.app.schemas.api_dto import UserPublicDTO
from backend.app.services.connect_auth import (
    check_connect_authz,
    introspect_connect_token,
    is_connect_configured,
    is_connect_token,
    map_connect_to_local_role,
)
from backend.app.services.rate_limit import enforce_rate_limit
from backend.app.services.seed import hash_api_key


def to_public_user(u: User) -> UserPublicDTO:
    return UserPublicDTO(
        id=u.id,
        handle=u.handle,
        display_name=u.display_name,
        email=u.email,
        role=u.role,
        gate_a_certified=u.gate_a_certified,
        public_score=round(float(u.public_score), 2),
        skeptic_score=round(float(u.skeptic_score), 2),
        connect_linked=bool(u.connect_sub),
        connect_sub=u.connect_sub,
    )


def set_session_cookie(response: Response, raw_token: str) -> None:
    response.set_cookie(
        key=settings.session_cookie_name,
        value=raw_token,
        httponly=True,
        samesite="lax",
        secure=settings.cookie_secure,
        max_age=settings.session_ttl_days * 86400,
        path="/",
    )


def clear_session_cookie(response: Response) -> None:
    response.delete_cookie(key=settings.session_cookie_name, path="/", samesite="lax")


def create_stream_token(user_id: int, submission_id: int, ttl_sec: int = 60) -> str:
    exp = int(time.time()) + ttl_sec
    payload = f"{user_id}:{submission_id}:{exp}"
    sig = hmac.new(settings.stream_token_secret.encode("utf-8"), payload.encode("utf-8"), hashlib.sha256).hexdigest()[:24]
    return f"{payload}:{sig}"


def verify_stream_token(token: str, submission_id: int) -> int | None:
    parts = token.split(":")
    if len(parts) != 4:
        return None
    uid_s, sub_s, exp_s, sig = parts
    try:
        uid, sid, exp = int(uid_s), int(sub_s), int(exp_s)
    except ValueError:
        return None
    if sid != submission_id or time.time() > exp:
        return None
    payload = f"{uid}:{sid}:{exp}"
    expected = hmac.new(settings.stream_token_secret.encode("utf-8"), payload.encode("utf-8"), hashlib.sha256).hexdigest()[:24]
    if not hmac.compare_digest(sig, expected):
        return None
    return uid


async def _user_from_cookie(request: Request, session: AsyncSession) -> User | None:
    raw_sess = request.cookies.get(settings.session_cookie_name)
    if not raw_sess:
        return None
    sess_row = await session.scalar(
        select(WebSession).where(
            WebSession.token_hash == hash_api_key(raw_sess),
            WebSession.is_active == True,  # noqa: E712
        )
    )
    if sess_row is None:
        return None
    exp = sess_row.expires_at
    if exp.tzinfo is None:
        exp = exp.replace(tzinfo=timezone.utc)
    if exp <= datetime.now(timezone.utc):
        return None
    return await session.get(User, sess_row.user_id)


async def upsert_connect_user(
    session: AsyncSession,
    *,
    sub: str,
    username: str | None = None,
    display_name: str | None = None,
    email: str | None = None,
    app_roles: list[str] | None = None,
    global_roles: list[str] | None = None,
) -> User:
    """Find or create a local User mapped canonically by Annealing Connect `sub`."""
    clean_sub = sub.strip()
    raw_handle = (username or "").strip() or f"connect_{clean_sub[-10:]}"
    safe_handle = re.sub(r"[^A-Za-z0-9._-]", "_", raw_handle)[:48]
    if len(safe_handle) < 3:
        safe_handle = f"u_{safe_handle}_{clean_sub[-6:]}"

    # 1. Canonical lookup by connect_sub
    user = await session.scalar(select(User).where(User.connect_sub == clean_sub))
    # 2. Safe legacy match by handle or email only if that row is not already bound to another connect_sub
    if user is None:
        cand = await session.scalar(select(User).where(User.handle == safe_handle))
        if cand is not None and not cand.connect_sub:
            user = cand
    if user is None and email:
        cand = await session.scalar(select(User).where(User.email == email))
        if cand is not None and not cand.connect_sub:
            user = cand

    target_role = map_connect_to_local_role(app_roles, global_roles, existing_role=user.role if user else None)

    if user is None:
        # Ensure handle uniqueness if another local account already owns safe_handle
        conflict = await session.scalar(select(User).where(User.handle == safe_handle))
        final_handle = safe_handle if conflict is None else f"{safe_handle[:38]}_{clean_sub[-8:]}"
        user = User(
            handle=final_handle,
            display_name=(display_name or final_handle)[:128],
            email=email,
            connect_sub=clean_sub,
            role=target_role,
            gate_a_certified=False,
        )
        session.add(user)
        await session.flush()
        raw_key = f"astro_{secrets.token_urlsafe(20)}"
        session.add(
            ApiKey(
                user_id=user.id,
                key_hash=hash_api_key(raw_key),
                key_prefix=raw_key[:16],
                agent_type="web",
                label="Annealing Connect Auto-Key",
                is_active=True,
            )
        )
        await session.commit()
        await session.refresh(user)
    else:
        changed = False
        if not user.connect_sub:
            user.connect_sub = clean_sub
            changed = True
        if display_name and user.display_name != display_name[:128]:
            user.display_name = display_name[:128]
            changed = True
        if email and user.email != email:
            user.email = email
            changed = True
        if (app_roles is not None or global_roles is not None) and user.role != target_role:
            user.role = target_role
            changed = True
        if changed:
            await session.commit()
            await session.refresh(user)
    return user


async def verify_connect_bearer_token(
    raw_token: str,
    session: AsyncSession,
    *,
    request: Request | None = None,
) -> User | None:
    """Validate an Annealing Connect Bearer Token (OAuth JWT / PAT / Agent Key) via strict confidential
    `/oauth2/introspect` + real-time PDP `/api/v1/authz/check` (no `/userinfo` fallback)."""
    if not is_connect_configured() or not is_connect_token(raw_token):
        return None

    intro, reason = await introspect_connect_token(raw_token, use_cache=True)
    if intro is None:
        if reason == "platform_authz_disabled":
            raise HTTPException(status_code=403, detail="AstroHarbor platform authorization is disabled in Annealing Connect")
        if reason in {"upstream_unreachable", "upstream_error", "invalid_platform_credentials"}:
            raise HTTPException(status_code=503, detail=f"Annealing Connect authentication service error ({reason})")
        return None

    # Verify platform access via Connect central PDP (enforces access_mode=restricted & platform:access denies)
    pdp_status, pdp = await check_connect_authz(
        token=raw_token,
        permissions=["platform:access"],
        use_cache=True,
    )
    if pdp_status >= 500:
        raise HTTPException(status_code=503, detail="Annealing Connect PDP temporarily unavailable")
    if pdp_status != 200 or not pdp.get("allowed"):
        pdp_reason = str(pdp.get("reason") or "access_denied")
        if pdp_reason in {"invalid_or_expired_token", "user_disabled"}:
            raise HTTPException(status_code=401, detail=f"Connect token rejected ({pdp_reason})")
        raise HTTPException(
            status_code=403,
            detail=f"Annealing Connect denied access to AstroHarbor ({pdp_reason})",
        )

    app_roles = list(pdp.get("appRoles") or intro.get("app_roles") or [])
    global_roles = list(pdp.get("globalRoles") or intro.get("roles") or [])
    user = await upsert_connect_user(
        session,
        sub=str(intro["sub"]),
        username=intro.get("username") or intro.get("github_login"),
        display_name=intro.get("name") or intro.get("username"),
        email=intro.get("email"),
        app_roles=app_roles,
        global_roles=global_roles,
    )
    if request is not None:
        request.state.auth_source = "connect_bearer"
        request.state.connect_auth = {
            "auth_kind": "connect_bearer",
            "token": raw_token,
            "token_kind": intro.get("token_kind", "jwt"),
            "token_scoped": bool(pdp.get("tokenScoped", False)),
            "sub": str(intro["sub"]),
            "scopes": list(intro.get("scopes") or []),
            "global_roles": global_roles,
            "app_roles": app_roles,
            "app_permissions": list(pdp.get("appPermissions") or intro.get("app_permissions") or []),
            "app_denied_permissions": list(pdp.get("appDeniedPermissions") or intro.get("app_denied_permissions") or []),
            "access_mode": pdp.get("accessMode", "open"),
        }
    return user


async def _enforce_connect_pdp_for_session_user(
    user: User,
    request: Request,
    *,
    permissions: list[str] | None = None,
) -> dict[str, Any] | None:
    """For Connect-linked users (WebSession or local astro_ key), verify live status & permissions via Connect PDP."""
    if not user.connect_sub or not is_connect_configured():
        return None
    req_perms = permissions or ["platform:access"]
    pdp_status, pdp = await check_connect_authz(
        user_id=user.connect_sub,
        permissions=req_perms,
        use_cache=True,
    )
    if pdp_status >= 500:
        raise HTTPException(status_code=503, detail="Annealing Connect PDP temporarily unavailable")
    if pdp_status != 200 or not pdp.get("allowed"):
        reason = str(pdp.get("reason") or "access_denied")
        if reason in {"user_disabled", "user_not_found"}:
            raise HTTPException(status_code=401, detail=f"Annealing Connect account inactive ({reason})")
        missing = pdp.get("missingPermissions") or []
        suffix = f"; missing={','.join(missing)}" if missing else ""
        raise HTTPException(
            status_code=403,
            detail=f"Annealing Connect denied permission ({reason}{suffix})",
        )
    request.state.connect_auth = {
        "auth_kind": "connect_session",
        "token": None,
        "token_kind": "session",
        "token_scoped": False,
        "sub": user.connect_sub,
        "scopes": ["*"],
        "global_roles": list(pdp.get("globalRoles") or []),
        "app_roles": list(pdp.get("appRoles") or []),
        "app_permissions": list(pdp.get("appPermissions") or []),
        "app_denied_permissions": list(pdp.get("appDeniedPermissions") or []),
        "access_mode": pdp.get("accessMode", "open"),
    }
    return pdp


def extract_api_token(authorization: str | None, x_api_key: str | None) -> str | None:
    if authorization and authorization.lower().startswith("bearer "):
        tok = authorization.split(" ", 1)[1].strip()
        if tok:
            return tok
    if x_api_key and x_api_key.strip():
        return x_api_key.strip()
    return None


def is_api_key_expired(key_row: ApiKey) -> bool:
    exp = key_row.expires_at
    if exp is None:
        return False
    if exp.tzinfo is None:
        exp = exp.replace(tzinfo=timezone.utc)
    return exp <= datetime.now(timezone.utc)


async def _touch_api_key_last_used(session: AsyncSession, key_row: ApiKey) -> None:
    now = datetime.now(timezone.utc)
    last = key_row.last_used_at
    if last is not None:
        if last.tzinfo is None:
            last = last.replace(tzinfo=timezone.utc)
        if (now - last).total_seconds() < 60:
            return
    try:
        key_row.last_used_at = now
        await session.commit()
    except Exception:
        try:
            await session.rollback()
        except Exception:
            pass


async def get_current_user(
    request: Request,
    authorization: str | None = Header(default=None),
    x_api_key: str | None = Header(default=None, alias="X-API-Key"),
    session: AsyncSession = Depends(get_session),
) -> User:
    raw_key = extract_api_token(authorization, x_api_key)
    if raw_key:
        key_row = await session.scalar(
            select(ApiKey).where(ApiKey.key_hash == hash_api_key(raw_key), ApiKey.is_active == True)  # noqa: E712
        )
        if key_row is not None:
            if is_api_key_expired(key_row):
                raise HTTPException(status_code=401, detail="API key expired")
            enforce_rate_limit(f"key:{key_row.id}", max(key_row.rate_limit_rpm, 10), 60)
            user = await session.get(User, key_row.user_id)
            if user is None:
                raise HTTPException(status_code=401, detail="User not found")
            await _touch_api_key_last_used(session, key_row)
            key_scope = (key_row.key_scope or "participant").strip().lower()
            request.state.auth_source = "admin_api_key" if key_scope == "admin" else "local_api_key"
            request.state.api_key_meta = {
                "id": key_row.id,
                "key_prefix": key_row.key_prefix,
                "label": key_row.label,
                "key_scope": key_scope,
                "scopes": list(key_row.scopes_json or []),
                "user_id": key_row.user_id,
            }
            if user.connect_sub and is_connect_configured():
                await _enforce_connect_pdp_for_session_user(user, request, permissions=["platform:access"])
            return user

        connect_user = await verify_connect_bearer_token(raw_key, session, request=request)
        if connect_user is not None:
            enforce_rate_limit(f"connect_uid:{connect_user.id}", 300, 60)
            return connect_user

        raise HTTPException(status_code=401, detail="Invalid or revoked API key / Connect Bearer token")

    cookie_user = await _user_from_cookie(request, session)
    if cookie_user is not None:
        enforce_rate_limit(f"web_uid:{cookie_user.id}", 300, 60)
        request.state.auth_source = "web_session"
        if cookie_user.connect_sub and is_connect_configured():
            await _enforce_connect_pdp_for_session_user(cookie_user, request, permissions=["platform:access"])
        return cookie_user

    raise HTTPException(status_code=401, detail="Authentication required")


def require_connect_permission(
    permission: str,
    *,
    required_scope: str | None = None,
    local_roles: set[str] | None = None,
) -> Callable[..., Any]:
    """Dependency factory enforcing real-time Annealing Connect PDP permissions + Bearer scope boundaries.

    - Connect Bearer tokens (OAuth JWT / PAT / Agent Key): must carry `required_scope` (if specified)
      AND pass real-time `POST /api/v1/authz/check` for `permission`.
    - Connect-linked WebSession or local API Key users: must pass real-time `POST /api/v1/authz/check`
      by `userId = user.connect_sub` for `permission`.
    - Non-Connect local/test users (when `user.connect_sub` is None or Connect is unconfigured):
      enforces `local_roles` if specified.
    """

    async def _dependency(
        request: Request,
        user: User = Depends(get_current_user),
    ) -> User:
        cauth = getattr(request.state, "connect_auth", None)
        if is_connect_configured() and (cauth is not None or user.connect_sub):
            # 1. Enforce OAuth/PAT token scope least-privilege for Connect Bearer tokens
            if cauth and cauth.get("auth_kind") == "connect_bearer" and required_scope:
                scopes = set(cauth.get("scopes") or [])
                if required_scope not in scopes and "*" not in scopes:
                    raise HTTPException(
                        status_code=403,
                        detail=f"Connect Bearer token lacks required scope '{required_scope}'",
                    )

            # 2. Real-time Connect PDP check for platform permission (honors roles + explicit denies)
            if cauth and cauth.get("auth_kind") == "connect_bearer" and cauth.get("token"):
                pdp_status, pdp = await check_connect_authz(
                    token=str(cauth["token"]),
                    permissions=[permission],
                    use_cache=True,
                )
            else:
                pdp_status, pdp = await check_connect_authz(
                    user_id=user.connect_sub,
                    permissions=[permission],
                    use_cache=True,
                )

            if pdp_status >= 500:
                raise HTTPException(status_code=503, detail="Annealing Connect PDP temporarily unavailable")
            if pdp_status != 200 or not pdp.get("allowed"):
                reason = str(pdp.get("reason") or "missing_required_permission")
                missing = pdp.get("missingPermissions") or [permission]
                raise HTTPException(
                    status_code=403,
                    detail=f"Annealing Connect permission denied ({reason}; required={','.join(missing)})",
                )
            return user

        # Fallback for local/test accounts not linked to Connect
        if local_roles is not None and user.role not in local_roles:
            raise HTTPException(
                status_code=403,
                detail=f"Role '{user.role}' lacks permission '{permission}'",
            )
        return user

    return _dependency


async def get_optional_user(
    request: Request,
    authorization: str | None = Header(default=None),
    x_api_key: str | None = Header(default=None, alias="X-API-Key"),
    session: AsyncSession = Depends(get_session),
) -> User | None:
    raw_key = extract_api_token(authorization, x_api_key)
    if raw_key:
        key_row = await session.scalar(
            select(ApiKey).where(ApiKey.key_hash == hash_api_key(raw_key), ApiKey.is_active == True)  # noqa: E712
        )
        if key_row is not None:
            if is_api_key_expired(key_row):
                return None
            return await session.get(User, key_row.user_id)
        try:
            return await verify_connect_bearer_token(raw_key, session, request=request)
        except HTTPException:
            return None
    return await _user_from_cookie(request, session)


async def get_stream_user(
    submission_id: int,
    request: Request,
    authorization: str | None = Header(default=None),
    x_api_key: str | None = Header(default=None, alias="X-API-Key"),
    stream_token: str | None = Query(default=None),
    session: AsyncSession = Depends(get_session),
) -> User:
    if extract_api_token(authorization, x_api_key):
        return await get_current_user(request=request, authorization=authorization, x_api_key=x_api_key, session=session)
    cookie_user = await _user_from_cookie(request, session)
    if cookie_user is not None:
        return cookie_user
    if stream_token:
        uid = verify_stream_token(stream_token, submission_id)
        if uid is not None:
            user = await session.get(User, uid)
            if user is not None:
                return user
    raise HTTPException(status_code=401, detail="Unauthorized stream access")
