"""Platform agreement consent persistence, signed OIDC consent carrier, and submission gate."""

from __future__ import annotations

import base64
import copy
import hashlib
import hmac
import json
import time
from datetime import datetime, timezone
from typing import Any

from fastapi import HTTPException
from sqlalchemy import desc, select
from sqlalchemy.ext.asyncio import AsyncSession

from backend.app.config import settings
from backend.app.db.models import User, UserAgreementConsent
from backend.app.services.managed_releases import (
    ASSET_TYPE_LEGAL_DOCUMENT,
    LEGAL_DOCUMENT_KEY,
    get_active_release,
)

PLATFORM_OPERATOR = "成都退火科技有限公司"
CURRENT_AGREEMENT_VERSION = "2026-12-28-v1"
CURRENT_TERMS_VERSION = "2026-12-28-v1"
CURRENT_PRIVACY_VERSION = "2026-12-28-v1"
OIDC_CONSENT_COOKIE_NAME = "astro_oidc_consent"
OIDC_CONSENT_TTL_SEC = 600


def get_legal_policy_metadata() -> dict[str, Any]:
    return {
        "platform_operator": PLATFORM_OPERATOR,
        "agreement_version": CURRENT_AGREEMENT_VERSION,
        "terms_version": CURRENT_TERMS_VERSION,
        "privacy_version": CURRENT_PRIVACY_VERSION,
        "terms_url": "/terms.html",
        "privacy_url": "/privacy.html",
        "required_checkbox_text": "阅读并同意《用户服务协议》和《隐私政策》",
        "major_outcome_notice": {
            "title": "重要成果授权说明",
            "summary": (
                "本平台由成都退火科技有限公司提供服务。参赛过程中如产出具有重大科学价值或进入望远镜后随观测的"
                "重要成果，相关署名权归属参赛团队；成果展示、复现基准建设与科研评测模型优化等授权边界详见《用户服务协议》。"
            ),
            "optional_checkbox_key": "major_outcome_auth_opt_in",
            "optional_checkbox_text": "详见《用户服务协议》重要成果与授权条款。",
            "default_checked": False,
        },
    }


def get_legal_documents_payload() -> dict[str, Any]:
    meta = get_legal_policy_metadata()
    return {
        **meta,
        "terms": {
            "title": "用户服务协议（占位版）",
            "version": CURRENT_TERMS_VERSION,
            "operator": PLATFORM_OPERATOR,
            "updated_at": "2026-12-28",
            "clauses": [
                f"本协议由您与星语（StarWhisper / AstroHarbor）平台服务方{PLATFORM_OPERATOR}订立，适用于您通过网页端、API 或 CLI 使用本平台及参与盖亚大赛等科研评测活动。",
                "数据与科研诚信：严格遵守 Gaia DR4 等公开巡天数据使用协议，不得反查、窃取或泄露盲测集未公开真值；禁止抄袭、改写刷分或恶意重复提交。",
                "复现与评测规范：所有提交的代码、研究简报与评议记录应支持在统一隔离环境中独立复算与复核，平台有权依据客观评测规则与反作弊机制进行评分或复核处理。",
                "重要成果与署名授权：参赛过程中如产出具有重大科学价值或经科学团队复核确认进入科研级望远镜后随观测的重要成果，相关科学署名权依法依规归属实际贡献团队（含发现、独立复核与关键反例贡献）。涉及将脱敏后的重要成果、提交代码、研究简报与评审轨迹用于平台对外成果展示、公开复现基准建设与科研评测模型优化的，平台服务方（成都退火科技有限公司）仅在去标识化边界内合理使用，不公开个人联络方式与非公开凭据；如对特定成果展示有额外要求，可随时联系平台服务方协商或申请撤回。",
                "占位说明：当前版本为上线前法务占位文本，正式版发布或条款重大变更时将更新协议版本号并重新提示您确认。",
            ],
        },
        "privacy": {
            "title": "隐私政策（占位版）",
            "version": CURRENT_PRIVACY_VERSION,
            "operator": PLATFORM_OPERATOR,
            "updated_at": "2026-12-28",
            "clauses": [
                f"本隐私政策说明平台服务方{PLATFORM_OPERATOR}在您使用星语平台及参与赛事期间如何收集、存储、使用和保护您的个人信息。",
                "最小化收集：我们仅在登录认证、赛事报名、提交核验及获奖/后随观测联络所必需的范围内收集您的第三方账号标识、昵称、邮箱、队伍信息及协议确认记录（含确认时间、协议版本与勾选状态）。",
                "公开与隔离边界：公开榜单与发现广场仅展示队伍名/昵称、提交结果与科学证据；个人联络方式、账号凭据及协议审计日志严格隔离存储。",
                "单独授权与可撤回性：关于重要成果展示或脱敏轨迹用于科研评测模型优化的事项，采用独立可选项（默认不勾选）；您可随时在账号设置中调整可选项，或联系平台服务方申请查询、更正或注销非公开联络信息。",
                "占位说明：当前版本为上线前法务占位文本，正式版发布时将更新版本号并同步公示。",
            ],
        },
    }


def normalize_legal_documents_payload(
    raw: dict[str, Any] | None,
    *,
    base: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Merge a partial or full legal document update onto the active/default baseline."""
    merged = copy.deepcopy(base if base is not None else get_legal_documents_payload())
    if not isinstance(raw, dict):
        return merged

    if isinstance(raw.get("platform_operator"), str) and raw["platform_operator"].strip():
        merged["platform_operator"] = raw["platform_operator"].strip()[:120]
    if isinstance(raw.get("agreement_version"), str) and raw["agreement_version"].strip():
        merged["agreement_version"] = raw["agreement_version"].strip()[:64]
    if isinstance(raw.get("terms_version"), str) and raw["terms_version"].strip():
        merged["terms_version"] = raw["terms_version"].strip()[:64]
    if isinstance(raw.get("privacy_version"), str) and raw["privacy_version"].strip():
        merged["privacy_version"] = raw["privacy_version"].strip()[:64]
    if isinstance(raw.get("terms_url"), str) and raw["terms_url"].strip():
        merged["terms_url"] = raw["terms_url"].strip()[:256]
    if isinstance(raw.get("privacy_url"), str) and raw["privacy_url"].strip():
        merged["privacy_url"] = raw["privacy_url"].strip()[:256]
    if isinstance(raw.get("required_checkbox_text"), str) and raw["required_checkbox_text"].strip():
        merged["required_checkbox_text"] = raw["required_checkbox_text"].strip()[:256]

    raw_notice = raw.get("major_outcome_notice")
    if isinstance(raw_notice, dict):
        notice = dict(merged.get("major_outcome_notice") or {})
        for k in ("title", "summary", "optional_checkbox_key", "optional_checkbox_text"):
            if isinstance(raw_notice.get(k), str) and raw_notice[k].strip():
                notice[k] = raw_notice[k].strip()[:1000]
        if raw_notice.get("default_checked") is not None:
            notice["default_checked"] = bool(raw_notice["default_checked"])
        merged["major_outcome_notice"] = notice

    for doc_key, ver_key in (("terms", "terms_version"), ("privacy", "privacy_version")):
        raw_doc = raw.get(doc_key)
        if isinstance(raw_doc, dict):
            doc = dict(merged.get(doc_key) or {})
            if isinstance(raw_doc.get("title"), str) and raw_doc["title"].strip():
                doc["title"] = raw_doc["title"].strip()[:200]
            if isinstance(raw_doc.get("version"), str) and raw_doc["version"].strip():
                doc["version"] = raw_doc["version"].strip()[:64]
                merged[ver_key] = doc["version"]
            else:
                doc["version"] = merged[ver_key]
            if isinstance(raw_doc.get("operator"), str) and raw_doc["operator"].strip():
                doc["operator"] = raw_doc["operator"].strip()[:120]
            else:
                doc["operator"] = merged["platform_operator"]
            if isinstance(raw_doc.get("updated_at"), str) and raw_doc["updated_at"].strip():
                doc["updated_at"] = raw_doc["updated_at"].strip()[:32]
            if isinstance(raw_doc.get("clauses"), list):
                cleaned_clauses = [str(c).strip() for c in raw_doc["clauses"] if str(c).strip()]
                if cleaned_clauses:
                    doc["clauses"] = cleaned_clauses
            merged[doc_key] = doc
        else:
            # Keep nested doc version aligned with top-level version
            if isinstance(merged.get(doc_key), dict):
                merged[doc_key]["version"] = merged[ver_key]
                merged[doc_key]["operator"] = merged["platform_operator"]

    return merged


async def get_active_legal_documents(session: AsyncSession) -> dict[str, Any]:
    """Return the active published legal documents (or built-in defaults if none published)."""
    active = await get_active_release(session, ASSET_TYPE_LEGAL_DOCUMENT, LEGAL_DOCUMENT_KEY)
    if active is None:
        return get_legal_documents_payload()
    doc = normalize_legal_documents_payload(active.payload_json or {})
    doc["release_version"] = active.version
    doc["published_at"] = active.published_at.isoformat() if active.published_at else None
    return doc


async def get_active_legal_policy_metadata(session: AsyncSession) -> dict[str, Any]:
    """Return active legal policy metadata for auth/config and consent gates."""
    doc = await get_active_legal_documents(session)
    return {
        "platform_operator": doc["platform_operator"],
        "agreement_version": doc["agreement_version"],
        "terms_version": doc["terms_version"],
        "privacy_version": doc["privacy_version"],
        "terms_url": doc["terms_url"],
        "privacy_url": doc["privacy_url"],
        "required_checkbox_text": doc["required_checkbox_text"],
        "major_outcome_notice": doc["major_outcome_notice"],
    }


def _hmac_sig(payload_b64: str) -> str:
    return hmac.new(
        settings.session_secret.encode("utf-8"),
        f"oidc-consent:{payload_b64}".encode("utf-8"),
        hashlib.sha256,
    ).hexdigest()[:32]


def sign_oidc_consent_cookie(
    state: str,
    *,
    accepted_terms_and_privacy: bool,
    major_outcome_auth_opt_in: bool = False,
    agreement_version: str = CURRENT_AGREEMENT_VERSION,
) -> str:
    payload = {
        "st": state,
        "tp": bool(accepted_terms_and_privacy),
        "mo": bool(major_outcome_auth_opt_in),
        "v": (agreement_version or CURRENT_AGREEMENT_VERSION)[:64],
        "exp": int(time.time()) + OIDC_CONSENT_TTL_SEC,
    }
    raw = json.dumps(payload, separators=(",", ":"), sort_keys=True).encode("utf-8")
    b64 = base64.urlsafe_b64encode(raw).decode("ascii")
    return f"{b64}.{_hmac_sig(b64)}"


def verify_oidc_consent_cookie(cookie_val: str | None, expected_state: str) -> dict[str, Any] | None:
    if not cookie_val or "." not in cookie_val:
        return None
    b64, sig = cookie_val.rsplit(".", 1)
    if not hmac.compare_digest(sig, _hmac_sig(b64)):
        return None
    try:
        data = json.loads(base64.urlsafe_b64decode(b64.encode("ascii")).decode("utf-8"))
    except Exception:
        return None
    if not isinstance(data, dict):
        return None
    if data.get("st") != expected_state:
        return None
    if int(data.get("exp") or 0) < int(time.time()):
        return None
    return {
        "accepted_terms_and_privacy": bool(data.get("tp")),
        "major_outcome_auth_opt_in": bool(data.get("mo")),
        "agreement_version": str(data.get("v") or CURRENT_AGREEMENT_VERSION),
    }


async def get_latest_user_consent(
    session: AsyncSession,
    user_id: int,
    *,
    version: str | None = None,
) -> UserAgreementConsent | None:
    effective_version = version
    if effective_version is None:
        policy = await get_active_legal_policy_metadata(session)
        effective_version = str(policy["agreement_version"])
    stmt = select(UserAgreementConsent).where(UserAgreementConsent.user_id == user_id)
    if effective_version:
        stmt = stmt.where(UserAgreementConsent.agreement_version == effective_version)
    stmt = stmt.order_by(desc(UserAgreementConsent.confirmed_at), desc(UserAgreementConsent.id)).limit(1)
    return (await session.execute(stmt)).scalar_one_or_none()


async def list_user_consents(
    session: AsyncSession,
    user_id: int,
    *,
    limit: int = 20,
) -> list[UserAgreementConsent]:
    stmt = (
        select(UserAgreementConsent)
        .where(UserAgreementConsent.user_id == user_id)
        .order_by(desc(UserAgreementConsent.confirmed_at), desc(UserAgreementConsent.id))
        .limit(limit)
    )
    return list((await session.execute(stmt)).scalars().all())


def serialize_consent_record(row: UserAgreementConsent) -> dict[str, Any]:
    return {
        "id": row.id,
        "user_id": row.user_id,
        "agreement_version": row.agreement_version,
        "terms_version": row.terms_version,
        "privacy_version": row.privacy_version,
        "accepted_terms_and_privacy": bool(row.accepted_terms_and_privacy),
        "major_outcome_auth_opt_in": bool(row.major_outcome_auth_opt_in),
        "selections": dict(row.selections_json or {}),
        "source": row.source,
        "confirmed_at": row.confirmed_at.isoformat() if row.confirmed_at else None,
    }


def serialize_user_agreement_status(
    consent: UserAgreementConsent | None,
    *,
    policy: dict[str, Any] | None = None,
) -> dict[str, Any]:
    meta = policy if policy is not None else get_legal_policy_metadata()
    req_ver = str(meta["agreement_version"])
    confirmed = bool(
        consent is not None
        and consent.accepted_terms_and_privacy
        and consent.agreement_version == req_ver
    )
    return {
        "platform_operator": meta["platform_operator"],
        "required_version": req_ver,
        "terms_version": meta["terms_version"],
        "privacy_version": meta["privacy_version"],
        "confirmed": confirmed,
        "accepted_terms_and_privacy": bool(consent.accepted_terms_and_privacy) if consent else False,
        "major_outcome_auth_opt_in": bool(consent.major_outcome_auth_opt_in) if consent else False,
        "agreement_version": consent.agreement_version if consent else None,
        "confirmed_at": consent.confirmed_at.isoformat() if (consent and consent.confirmed_at) else None,
        "source": consent.source if consent else None,
        "selections": dict(consent.selections_json or {}) if consent else {},
    }


async def record_user_agreement_consent(
    session: AsyncSession,
    *,
    user_id: int,
    accepted_terms_and_privacy: bool,
    major_outcome_auth_opt_in: bool = False,
    agreement_version: str | None = None,
    selections: dict[str, Any] | None = None,
    source: str = "web",
    ip_address: str | None = None,
    user_agent: str | None = None,
) -> UserAgreementConsent:
    policy = await get_active_legal_policy_metadata(session)
    active_ver = str(policy["agreement_version"])
    ver = (agreement_version or active_ver).strip() or active_ver
    merged_selections: dict[str, Any] = {
        "terms_and_privacy": bool(accepted_terms_and_privacy),
        "major_outcome_auth_opt_in": bool(major_outcome_auth_opt_in),
    }
    if isinstance(selections, dict):
        for k, v in selections.items():
            if isinstance(k, str) and len(k) <= 64 and isinstance(v, (bool, str, int, float)):
                merged_selections[k] = v

    row = UserAgreementConsent(
        user_id=user_id,
        agreement_version=ver,
        terms_version=str(policy["terms_version"]),
        privacy_version=str(policy["privacy_version"]),
        accepted_terms_and_privacy=bool(accepted_terms_and_privacy),
        major_outcome_auth_opt_in=bool(major_outcome_auth_opt_in),
        selections_json=merged_selections,
        source=(source or "web")[:32],
        ip_address=(ip_address or None)[:64] if ip_address else None,
        user_agent=(user_agent or None)[:256] if user_agent else None,
        confirmed_at=datetime.now(timezone.utc),
    )
    session.add(row)
    await session.flush()
    return row


async def require_user_agreement_confirmed(session: AsyncSession, user: User) -> UserAgreementConsent:
    """Enforce that the user has confirmed the current platform Terms & Privacy Policy before submitting."""
    policy = await get_active_legal_policy_metadata(session)
    req_ver = str(policy["agreement_version"])
    operator = str(policy["platform_operator"])
    consent = await get_latest_user_consent(session, user.id, version=req_ver)
    if consent is None or not consent.accepted_terms_and_privacy:
        raise HTTPException(
            status_code=403,
            detail=(
                f"未完成平台协议确认：请先在 {settings.public_base_url} 登录页或个人账号弹窗中主动勾选确认"
                f"《用户服务协议》与《隐私政策》（平台服务方：{operator}，协议版本 {req_ver}）后再提交。"
            ),
            headers={
                "X-Agreement-Required": "true",
                "X-Agreement-Version": req_ver,
            },
        )
    return consent
