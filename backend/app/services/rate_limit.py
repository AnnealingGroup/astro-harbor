"""Thread-safe sliding-window rate limiter for IP endpoints and API keys."""

from __future__ import annotations

import threading
import time
from collections import deque

from fastapi import HTTPException, Request

from backend.app.config import settings


class SlidingWindowRateLimiter:
    """In-memory sliding-window rate limiter with explicit test reset support."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._buckets: dict[str, deque[float]] = {}

    def check(self, bucket: str, limit: int, window_sec: int = 60) -> tuple[bool, int]:
        now = time.monotonic()
        cutoff = now - window_sec
        with self._lock:
            dq = self._buckets.get(bucket)
            if dq is None:
                dq = deque()
                self._buckets[bucket] = dq
            while dq and dq[0] <= cutoff:
                dq.popleft()
            if len(dq) >= limit:
                retry_after = max(1, int(dq[0] + window_sec - now) + 1)
                return False, retry_after
            dq.append(now)
            return True, 0

    def reset(self) -> None:
        with self._lock:
            self._buckets.clear()


rate_limiter = SlidingWindowRateLimiter()


def client_ip(request: Request) -> str:
    fwd = request.headers.get("x-forwarded-for") or ""
    if fwd:
        return fwd.split(",", 1)[0].strip() or "unknown"
    if request.client and request.client.host:
        return request.client.host
    return "unknown"


def enforce_rate_limit(bucket: str, limit: int, window_sec: int = 60) -> None:
    if not settings.rate_limit_enabled:
        return
    allowed, retry_after = rate_limiter.check(bucket, limit=limit, window_sec=window_sec)
    if not allowed:
        raise HTTPException(
            status_code=429,
            detail="Too many requests, please retry later",
            headers={"Retry-After": str(retry_after)},
        )
