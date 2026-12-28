"""Dynamic review pipeline & rubrics configuration storage and validation."""

from __future__ import annotations

import copy
from datetime import datetime
from typing import Any

from sqlalchemy.ext.asyncio import AsyncSession

from backend.app.db.models import AdminPipelineConfig, utcnow
from backend.app.services.task_authoring import CHECK_LABELS

PIPELINE_CONFIG_KEY = "review_pipeline"

DEFAULT_Q_WEIGHTS: dict[str, int] = {
    "A1": 4,
    "A2": 6,
    "B1": 7,
    "B2": 8,
    "C1": 7,
    "C2": 8,
    "D1": 10,
    "D2": 10,
    "D3": 10,
    "E1": 12,
    "E2": 8,
    "F1": 6,
    "F2": 4,
}

DEFAULT_T_MAX: dict[str, int] = {
    "T1": 25,
    "T2": 20,
    "T3": 20,
    "T4": 20,
    "T5": 15,
}

DEFAULT_REVIEW_PIPELINE_CONFIG: dict[str, Any] = {
    "pass_score": 60.0,
    "grade_thresholds": {"S": 90.0, "A": 80.0, "B": 70.0, "C": 60.0},
    "require_critical_checks": True,
    "disabled_check_ids": [],
    "check_weight_overrides": {},
    "l5_paper_review": {
        "enabled": True,
        "model": "Sage-S2.1-Flash",
        "pass_min_s": 60.0,
        "q_weights": dict(DEFAULT_Q_WEIGHTS),
        "t_max": dict(DEFAULT_T_MAX),
        "custom_rubric_notes": "",
    },
}

_VALID_CHECK_IDS = {cid for cid, *_ in CHECK_LABELS}


def get_check_definitions() -> list[dict[str, Any]]:
    return [
        {
            "id": cid,
            "stage": stage,
            "label": label,
            "default_points": max_points,
            "critical": critical,
        }
        for cid, stage, label, max_points, critical in CHECK_LABELS
    ]


def normalize_pipeline_config(raw: dict[str, Any] | None) -> dict[str, Any]:
    """Deep-merge incoming config with defaults and clamp/validate all numeric bounds."""
    base = copy.deepcopy(DEFAULT_REVIEW_PIPELINE_CONFIG)
    if not isinstance(raw, dict):
        return base

    if raw.get("pass_score") is not None:
        base["pass_score"] = round(max(0.0, min(100.0, float(raw["pass_score"]))), 2)

    raw_grades = raw.get("grade_thresholds")
    if isinstance(raw_grades, dict):
        g = dict(base["grade_thresholds"])
        for k in ("S", "A", "B", "C"):
            if raw_grades.get(k) is not None:
                g[k] = round(max(0.0, min(100.0, float(raw_grades[k]))), 2)
        # Ensure monotonic descending S >= A >= B >= C
        g["A"] = min(g["A"], g["S"])
        g["B"] = min(g["B"], g["A"])
        g["C"] = min(g["C"], g["B"])
        base["grade_thresholds"] = g

    if raw.get("require_critical_checks") is not None:
        base["require_critical_checks"] = bool(raw["require_critical_checks"])

    raw_disabled = raw.get("disabled_check_ids")
    if isinstance(raw_disabled, list):
        base["disabled_check_ids"] = sorted(
            {str(cid).strip() for cid in raw_disabled if str(cid).strip() in _VALID_CHECK_IDS}
        )

    raw_weights = raw.get("check_weight_overrides")
    if isinstance(raw_weights, dict):
        cleaned_weights: dict[str, float] = {}
        for cid, val in raw_weights.items():
            cid_s = str(cid).strip()
            if cid_s in _VALID_CHECK_IDS and val is not None:
                cleaned_weights[cid_s] = round(max(0.0, min(50.0, float(val))), 2)
        base["check_weight_overrides"] = cleaned_weights

    raw_l5 = raw.get("l5_paper_review")
    if isinstance(raw_l5, dict):
        l5 = dict(base["l5_paper_review"])
        if raw_l5.get("enabled") is not None:
            l5["enabled"] = bool(raw_l5["enabled"])
        if isinstance(raw_l5.get("model"), str) and raw_l5["model"].strip():
            l5["model"] = raw_l5["model"].strip()[:120]
        if raw_l5.get("pass_min_s") is not None:
            l5["pass_min_s"] = round(max(0.0, min(100.0, float(raw_l5["pass_min_s"]))), 2)
        if isinstance(raw_l5.get("q_weights"), dict):
            qw = dict(DEFAULT_Q_WEIGHTS)
            for k in DEFAULT_Q_WEIGHTS:
                if raw_l5["q_weights"].get(k) is not None:
                    qw[k] = int(max(0, min(50, int(raw_l5["q_weights"][k]))))
            l5["q_weights"] = qw
        if isinstance(raw_l5.get("t_max"), dict):
            tm = dict(DEFAULT_T_MAX)
            for k in DEFAULT_T_MAX:
                if raw_l5["t_max"].get(k) is not None:
                    tm[k] = int(max(0, min(50, int(raw_l5["t_max"][k]))))
            l5["t_max"] = tm
        if isinstance(raw_l5.get("custom_rubric_notes"), str):
            l5["custom_rubric_notes"] = raw_l5["custom_rubric_notes"].strip()[:2000]
        base["l5_paper_review"] = l5

    return base


async def get_active_pipeline_config(
    session: AsyncSession,
) -> tuple[dict[str, Any], int, str, datetime | None]:
    row = await session.get(AdminPipelineConfig, PIPELINE_CONFIG_KEY)
    if row is None:
        return copy.deepcopy(DEFAULT_REVIEW_PIPELINE_CONFIG), 0, "default", None
    return normalize_pipeline_config(row.config_json), int(row.version), row.updated_by, row.updated_at


async def save_pipeline_config(
    session: AsyncSession,
    new_config: dict[str, Any],
    *,
    actor: str,
) -> tuple[dict[str, Any], dict[str, Any], int, datetime]:
    normalized = normalize_pipeline_config(new_config)
    row = await session.get(AdminPipelineConfig, PIPELINE_CONFIG_KEY)
    now = utcnow()
    if row is None:
        before = copy.deepcopy(DEFAULT_REVIEW_PIPELINE_CONFIG)
        row = AdminPipelineConfig(
            key=PIPELINE_CONFIG_KEY,
            config_json=normalized,
            version=1,
            updated_by=actor[:64],
            updated_at=now,
        )
        session.add(row)
    else:
        before = normalize_pipeline_config(row.config_json)
        row.config_json = normalized
        row.version = int(row.version) + 1
        row.updated_by = actor[:64]
        row.updated_at = now
    await session.flush()
    return before, normalized, int(row.version), row.updated_at
