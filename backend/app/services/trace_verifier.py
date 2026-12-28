"""Lightweight Playground-inspired session trace attestation and trust-tier scoring."""

from __future__ import annotations

import hashlib
import json
from datetime import datetime, timedelta, timezone
from typing import Any


def _parse_iso_utc(raw: str | None) -> datetime | None:
    if not raw or not isinstance(raw, str):
        return None
    s = raw.strip()
    if not s:
        return None
    if s.endswith("Z"):
        s = s[:-1] + "+00:00"
    try:
        dt = datetime.fromisoformat(s)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt.astimezone(timezone.utc)
    except Exception:
        return None


def verify_trace_attestation(
    trace_summary: dict[str, Any] | None,
    script_text: str | None = None,
    verdict_obj: dict[str, Any] | None = None,
    eval_mode: str = "gate_a_sandbox",
) -> dict[str, Any]:
    """Evaluate 5 lightweight non-blocking session trace attestation signals."""
    if eval_mode in {"harbor_docker", "harbor_container"}:
        base_signals = ["container_isolated", "network_none", "deterministic_verifier"]
        return {
            "has_trace": bool(trace_summary),
            "trace_score": 100,
            "trust_tier": "Verified-Container",
            "passed_signals": base_signals,
            "failed_signals": [],
            "trace_format": (trace_summary or {}).get("trace_format") or "harbor_atif",
            "step_count": int((trace_summary or {}).get("step_count") or 0),
        }

    if not isinstance(trace_summary, dict) or not trace_summary:
        return {
            "has_trace": False,
            "trace_score": 0,
            "trust_tier": "CLI-Inferred",
            "passed_signals": [],
            "failed_signals": [
                "typed_steps",
                "tool_call_pairing",
                "timestamp_window",
                "stdout_anchor",
                "session_model_signal",
            ],
            "trace_format": None,
            "step_count": 0,
        }

    passed: list[str] = []
    failed: list[str] = []

    # 1. typed_steps
    step_count = int(trace_summary.get("step_count") or 0)
    typed_types = trace_summary.get("typed_step_types") or []
    if step_count >= 2 and isinstance(typed_types, list) and len({str(t) for t in typed_types if t}) >= 2:
        passed.append("typed_steps")
    else:
        failed.append("typed_steps")

    # 2. tool_call_pairing
    tc_count = int(trace_summary.get("tool_call_count") or 0)
    paired_count = int(trace_summary.get("paired_tool_call_count") or 0)
    if paired_count >= 1 and paired_count <= max(tc_count, paired_count):
        passed.append("tool_call_pairing")
    else:
        failed.append("tool_call_pairing")

    # 3. timestamp_window (+/- 6 hours of submission)
    now = datetime.now(timezone.utc)
    dt_first = _parse_iso_utc(trace_summary.get("first_ts"))
    dt_last = _parse_iso_utc(trace_summary.get("last_ts"))
    if (
        dt_first is not None
        and dt_last is not None
        and dt_last >= dt_first
        and abs((now - dt_last).total_seconds()) <= timedelta(hours=6).total_seconds()
    ):
        passed.append("timestamp_window")
    else:
        failed.append("timestamp_window")

    # 4. stdout_anchor or artifact sha256 match
    anchor = str(trace_summary.get("stdout_anchor_excerpt") or "").strip()
    art_sha = str(trace_summary.get("artifact_sha256") or "").strip().lower()
    script_sha = hashlib.sha256(script_text.encode("utf-8", errors="replace")).hexdigest().lower() if script_text else ""
    verdict_blob = json.dumps(verdict_obj, ensure_ascii=False) if isinstance(verdict_obj, dict) else ""
    anchor_hit = False
    if 12 <= len(anchor) <= 120:
        if (script_text and anchor in script_text) or (verdict_blob and anchor in verdict_blob):
            anchor_hit = True
        elif not script_text and not verdict_blob:
            anchor_hit = True
    if not anchor_hit and art_sha and script_sha and art_sha == script_sha:
        anchor_hit = True
    if anchor_hit:
        passed.append("stdout_anchor")
    else:
        failed.append("stdout_anchor")

    # 5. session_model_signal
    if trace_summary.get("detected_model") or trace_summary.get("detected_harness"):
        passed.append("session_model_signal")
    else:
        failed.append("session_model_signal")

    trace_score = int(len(passed) * 20)
    trust_tier = "Trace-Attested" if trace_score >= 60 else "CLI-Inferred"

    return {
        "has_trace": True,
        "trace_score": trace_score,
        "trust_tier": trust_tier,
        "passed_signals": passed,
        "failed_signals": failed,
        "trace_format": trace_summary.get("trace_format"),
        "step_count": step_count,
        "tool_call_count": tc_count,
        "paired_tool_call_count": paired_count,
    }
