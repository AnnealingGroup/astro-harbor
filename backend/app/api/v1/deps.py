"""Authentication, stream token verification, and DTO mapper dependencies."""

from __future__ import annotations

import hashlib
import hmac
import time

from fastapi import Depends, Header, HTTPException, Query
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from backend.app.config import settings
from backend.app.db.models import ApiKey, User
from backend.app.db.session import get_session
from backend.app.schemas.api_dto import UserPublicDTO
from backend.app.services.seed import hash_api_key


def to_public_user(u: User) -> UserPublicDTO:
    return UserPublicDTO(
        id=u.id,
        handle=u.handle,
        display_name=u.display_name,
        role=u.role,
        gate_a_certified=u.gate_a_certified,
        public_score=round(float(u.public_score), 2),
        skeptic_score=round(float(u.skeptic_score), 2),
    )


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


async def get_current_user(
    authorization: str | None = Header(default=None),
    session: AsyncSession = Depends(get_session),
) -> User:
    if not authorization or not authorization.lower().startswith("bearer "):
        raise HTTPException(status_code=401, detail="Missing Bearer API key")
    raw_key = authorization.split(" ", 1)[1].strip()
    key_row = await session.scalar(
        select(ApiKey).where(ApiKey.key_hash == hash_api_key(raw_key), ApiKey.is_active == True)  # noqa: E712
    )
    if key_row is None:
        raise HTTPException(status_code=401, detail="Invalid or revoked API key")
    user = await session.get(User, key_row.user_id)
    if user is None:
        raise HTTPException(status_code=401, detail="User not found")
    return user


async def get_optional_user(
    authorization: str | None = Header(default=None),
    session: AsyncSession = Depends(get_session),
) -> User | None:
    if not authorization or not authorization.lower().startswith("bearer "):
        return None
    raw_key = authorization.split(" ", 1)[1].strip()
    key_row = await session.scalar(
        select(ApiKey).where(ApiKey.key_hash == hash_api_key(raw_key), ApiKey.is_active == True)  # noqa: E712
    )
    if key_row is None:
        return None
    return await session.get(User, key_row.user_id)


async def get_stream_user(
    submission_id: int,
    authorization: str | None = Header(default=None),
    stream_token: str | None = Query(default=None),
    session: AsyncSession = Depends(get_session),
) -> User:
    if authorization and authorization.lower().startswith("bearer "):
        return await get_current_user(authorization=authorization, session=session)
    if stream_token:
        uid = verify_stream_token(stream_token, submission_id)
        if uid is not None:
            user = await session.get(User, uid)
            if user is not None:
                return user
    raise HTTPException(status_code=401, detail="Unauthorized stream access")
