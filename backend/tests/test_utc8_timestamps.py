"""Unit tests verifying UTC+8 (Asia/Shanghai) timestamp serialization."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone

from backend.app.utils.time import BEIJING_TZ, iso_beijing, now_beijing_iso, to_beijing


def test_iso_beijing_naive_utc_shifted_to_plus_8():
    naive_utc = datetime(2026, 12, 29, 14, 14, 12, 967094)
    assert iso_beijing(naive_utc) == "2026-12-29T22:14:12.967094+08:00"


def test_iso_beijing_aware_utc_shifted_to_plus_8():
    aware_utc = datetime(2026, 12, 29, 14, 14, 12, tzinfo=timezone.utc)
    assert iso_beijing(aware_utc) == "2026-12-29T22:14:12+08:00"


def test_iso_beijing_aware_beijing_not_double_shifted():
    bj = datetime(2026, 12, 29, 22, 14, 12, tzinfo=BEIJING_TZ)
    assert iso_beijing(bj) == "2026-12-29T22:14:12+08:00"


def test_iso_beijing_other_offset_converted():
    minus_5 = timezone(timedelta(hours=-5))
    dt = datetime(2026, 12, 29, 9, 14, 12, tzinfo=minus_5)
    assert iso_beijing(dt) == "2026-12-29T22:14:12+08:00"


def test_iso_beijing_none():
    assert iso_beijing(None) is None
    assert to_beijing(None) is None


def test_now_beijing_iso_has_plus_08_offset():
    s = now_beijing_iso()
    assert s.endswith("+08:00")
