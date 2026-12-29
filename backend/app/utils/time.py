"""UTC+8 (Asia/Shanghai) timestamp formatting utilities.

Database columns continue to store UTC timestamps (via ``utcnow()``) so
historical rows, ordering, and expiration checks stay consistent. All API
responses and exports serialize timestamps through ``iso_beijing`` so every
timestamp exposed to users and clients is explicitly in UTC+8 (+08:00).
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone

BEIJING_TZ = timezone(timedelta(hours=8))


def to_beijing(dt: datetime | None) -> datetime | None:
    """Convert a datetime (naive assumed UTC, or tz-aware) to UTC+8."""
    if dt is None:
        return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(BEIJING_TZ)


def iso_beijing(dt: datetime | None) -> str | None:
    """Format a datetime as an ISO-8601 string in UTC+8 (+08:00)."""
    bj = to_beijing(dt)
    return bj.isoformat() if bj is not None else None


def now_beijing() -> datetime:
    """Return current time in UTC+8."""
    return datetime.now(BEIJING_TZ)


def now_beijing_iso() -> str:
    """Return current time in UTC+8 as an ISO-8601 string."""
    return now_beijing().isoformat()
