"""Authentication (Bearer API Key + HttpOnly Web Session Cookie), stream tokens, and DTO mapper."""

from __future__ import annotations

import hashlib
import hmac
import time
from datetime import datetime, timezone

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
        if key_row is None:
            raise HTTPException(status_code=401, detail="Invalid or revoked API key")
        enforce_rate_limit(f"key:{key_row.id}", max(key_row.rate_limit_rpm, 10), 60)
        user = await session.get(User, key_row.user_id)
        if user is None:
            raise HTTPException(status_code=401, detail="User not found")
        return user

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
        if key_row is None:
            return None
        return await session.get(User, key_row.user_id)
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
