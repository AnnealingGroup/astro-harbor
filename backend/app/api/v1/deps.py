"""Authentication (Bearer API Key + HttpOnly Web Session Cookie), stream tokens, and DTO mapper."""

from __future__ import annotations

import hashlib
import hmac
import re
import secrets
import time
from datetime import datetime, timezone
from typing import Any

import httpx
from fastapi import Depends, Header, HTTPException, Query, Request, Response
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from backend.app.config import settings
from backend.app.db.models import ApiKey, User, WebSession
from backend.app.db.session import get_session
from backend.app.schemas.api_dto import UserPublicDTO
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
) -> User:
    """Find or create a local User mapped from an Annealing Connect OIDC/PAT identity."""
    raw_handle = (username or "").strip() or f"connect_{sub[-10:]}"
    safe_handle = re.sub(r"[^A-Za-z0-9._-]", "_", raw_handle)[:48]
    if len(safe_handle) < 3:
        safe_handle = f"u_{safe_handle}_{sub[-6:]}"

    user = await session.scalar(select(User).where(User.handle == safe_handle))
    if user is None and email:
        user = await session.scalar(select(User).where(User.email == email))
    if user is None:
        user = User(
            handle=safe_handle,
            display_name=(display_name or safe_handle)[:128],
            email=email,
            role="contestant",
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
        if display_name and user.display_name != display_name[:128]:
            user.display_name = display_name[:128]
            changed = True
        if email and not user.email:
            user.email = email
            changed = True
        if changed:
            await session.commit()
            await session.refresh(user)
    return user


async def verify_connect_bearer_token(
    raw_token: str,
    session: AsyncSession,
    require_submit_scope: bool = False,
) -> User | None:
    """Validate an Annealing Connect Bearer Token (OAuth Access Token / PAT) via introspect or userinfo."""
    issuer = (settings.oidc_issuer or "").rstrip("/")
    if not issuer:
        return None
    data: dict[str, Any] | None = None
    try:
        async with httpx.AsyncClient(timeout=8.0) as client:
            if settings.oidc_client_id and settings.oidc_client_secret:
                resp = await client.post(
                    f"{issuer}/oauth2/introspect",
                    auth=(settings.oidc_client_id, settings.oidc_client_secret),
                    data={"token": raw_token},
                )
                if resp.status_code == 200:
                    cand = resp.json()
                    if cand.get("active") is True:
                        if cand.get("app_has_access") is False:
                            return None
                        data = cand
            if data is None:
                resp = await client.get(
                    f"{issuer}/oauth2/userinfo",
                    headers={"Authorization": f"Bearer {raw_token}"},
                )
                if resp.status_code == 200:
                    cand = resp.json()
                    if cand.get("sub"):
                        data = cand
    except Exception:
        return None

    if not data or not data.get("sub"):
        return None

    if require_submit_scope:
        scopes = set(str(data.get("scope") or "").split())
        perms = set(data.get("permissions") or []) | set(data.get("app_permissions") or [])
        roles = set(data.get("roles") or [])
        allowed = (
            "competition:submit" in scopes
            or "competitions:submit" in perms
            or "competition:submit" in perms
            or "*" in perms
            or "admin" in roles
            or "super_admin" in roles
            or "participant" in roles
        )
        if not allowed:
            raise HTTPException(status_code=403, detail="Connect token lacks competition:submit scope")

    return await upsert_connect_user(
        session,
        sub=str(data["sub"]),
        username=data.get("username") or data.get("preferred_username") or data.get("github_login"),
        display_name=data.get("name") or data.get("preferred_username") or data.get("username"),
        email=data.get("email"),
    )


async def get_current_user(
    request: Request,
    authorization: str | None = Header(default=None),
    session: AsyncSession = Depends(get_session),
) -> User:
    if authorization and authorization.lower().startswith("bearer "):
        raw_key = authorization.split(" ", 1)[1].strip()
        key_row = await session.scalar(
            select(ApiKey).where(ApiKey.key_hash == hash_api_key(raw_key), ApiKey.is_active == True)  # noqa: E712
        )
        if key_row is not None:
            enforce_rate_limit(f"key:{key_row.id}", max(key_row.rate_limit_rpm, 10), 60)
            user = await session.get(User, key_row.user_id)
            if user is None:
                raise HTTPException(status_code=401, detail="User not found")
            return user

        connect_user = await verify_connect_bearer_token(raw_key, session)
        if connect_user is not None:
            enforce_rate_limit(f"connect_uid:{connect_user.id}", 120, 60)
            return connect_user

        raise HTTPException(status_code=401, detail="Invalid or revoked API key / Connect Bearer token")

    cookie_user = await _user_from_cookie(request, session)
    if cookie_user is not None:
        enforce_rate_limit(f"web_uid:{cookie_user.id}", 120, 60)
        return cookie_user

    raise HTTPException(status_code=401, detail="Authentication required")


async def get_optional_user(
    request: Request,
    authorization: str | None = Header(default=None),
    session: AsyncSession = Depends(get_session),
) -> User | None:
    if authorization and authorization.lower().startswith("bearer "):
        raw_key = authorization.split(" ", 1)[1].strip()
        key_row = await session.scalar(
            select(ApiKey).where(ApiKey.key_hash == hash_api_key(raw_key), ApiKey.is_active == True)  # noqa: E712
        )
        if key_row is not None:
            return await session.get(User, key_row.user_id)
        try:
            return await verify_connect_bearer_token(raw_key, session)
        except HTTPException:
            return None
    return await _user_from_cookie(request, session)


async def get_stream_user(
    submission_id: int,
    request: Request,
    authorization: str | None = Header(default=None),
    stream_token: str | None = Query(default=None),
    session: AsyncSession = Depends(get_session),
) -> User:
    if authorization and authorization.lower().startswith("bearer "):
        return await get_current_user(request=request, authorization=authorization, session=session)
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
