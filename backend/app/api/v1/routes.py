"""AstroHarbor v1 REST + SSE + skill.md endpoints."""

from __future__ import annotations

import asyncio
import hashlib
import hmac
import json
import secrets
import time
from datetime import datetime, timedelta, timezone
from backend.app.utils.time import iso_beijing, now_beijing_iso
from pathlib import Path
from typing import Any
from urllib.parse import urlencode

import httpx
import numpy as np
import pandas as pd
from fastapi import APIRouter, Depends, HTTPException, Request, Response, Query
from fastapi.responses import FileResponse, JSONResponse, PlainTextResponse, RedirectResponse, StreamingResponse
from pydantic import BaseModel, Field
from sqlalchemy import desc, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from backend.app.api.v1.deps import (
    clear_session_cookie,
    create_stream_token,
    get_current_user,
    get_stream_user,
    require_connect_permission,
    set_session_cookie,
    to_public_user,
    upsert_connect_user,
    verify_connect_bearer_token,
)
from backend.app.services.connect_auth import (
    PKCE_COOKIE_NAME,
    check_connect_authz,
    exchange_oidc_code,
    generate_pkce_pair,
    has_connect_admin_capability,
    has_connect_permission,
    introspect_connect_token,
    is_connect_configured,
    sign_pkce_cookie,
    verify_pkce_cookie,
)
from backend.app.api.v1.authoring_routes import _is_pending_review
from backend.app.config import settings
from backend.app.db.models import (
    ApiKey,
    utcnow,
    CreditLedger,
    ModelEvalRun,
    ObservatorySlot,
    PasswordRecoveryToken,
    PeerChallenge,
    Submission,
    Task,
    TaskPackageSubmission,
    Team,
    TeamMember,
    TeamRegistration,
    ToiTarget,
    User,
    VerificationRun,
    WebSession,
    WeeklyBatch,
)
from backend.app.db import session as db_session
from backend.app.db.session import get_session
from backend.app.schemas.api_dto import (
    ApiKeyCreateRequest,
    ChallengeCreateRequest,
    ClaimBatchRequest,
    DemoSwitchRequest,
    LoginRequest,
    ModelEvalBatchUploadRequest,
    ObservatoryCallbackRequest,
    PasswordChangeRequest,
    PasswordResetConfirmRequest,
    RegisterRequest,
    SessionFromKeyRequest,
)
from backend.app.services.agreements import (
    CURRENT_AGREEMENT_VERSION,
    OIDC_CONSENT_COOKIE_NAME,
    get_active_legal_documents,
    get_active_legal_policy_metadata,
    get_latest_user_consent,
    get_legal_documents_payload,
    get_legal_policy_metadata,
    list_user_consents,
    record_user_agreement_consent,
    require_user_agreement_confirmed,
    serialize_consent_record,
    serialize_user_agreement_status,
    sign_oidc_consent_cookie,
    verify_oidc_consent_cookie,
)
from backend.app.services.managed_releases import get_active_official_tasks_public_map
from backend.app.services.lttb import lttb_downsample
from backend.app.services.model_benchmark import (
    HARBOR_PILOT_TASKS,
    HARBOR_SUITE_ID,
    TASK_TIER_MAP,
    aggregate_model_benchmark,
    infer_provider,
)
from backend.app.services.protocol import (
    CANONICAL_TECHNIQUES,
    GATE_A_BASELINE_SCORE,
    PILLAR_DEFS,
    build_llms_txt,
    build_protocol_payload,
    compute_five_pillars,
)
from backend.app.services.rate_limit import client_ip, enforce_rate_limit
from backend.app.services.seed import hash_api_key, hash_password, verify_password
from backend.app.services.telemetry_detector import resolve_telemetry
from backend.app.services.storage import LocalArtifactStore
from backend.app.services.teams import (
    add_member_to_team,
    ensure_team_backfilled_for_user,
    get_team_map_for_users,
    get_user_team_context,
    join_team_by_code,
    remove_member_from_team,
    rotate_team_invite,
    serialize_team,
    team_to_legacy_registration_dict,
    upsert_captain_team,
)
from verifier_engine.bench_v3 import (
    BENCH_V3_TRACK_META,
    BENCH_V3_TRACKS,
    run_bench_v3_evaluation,
)
from verifier_engine.grader import evaluate_submission
from verifier_engine.observatory import XinglongDigitalTwinAdapter
from verifier_engine.peer_attack import (
    CHALLENGE_STAKE,
    SUBMIT_STAKE,
    adjudicate_certificate,
)
from verifier_engine.sandbox import RestrictedSubprocessSandbox
from verifier_engine.schemas import CertType, FalsificationCertificate, SubmissionTrack
from verifier_engine.trust import HiddenTrustEngine

router = APIRouter(prefix="/api/v1")
_store = LocalArtifactStore(settings.artifacts_dir)
_xinglong = XinglongDigitalTwinAdapter()
_STARTER_KIT_CACHE: dict[str, Any] | None = None


@router.get("/health")
async def health() -> dict[str, str]:
    return {"status": "ok", "service": "astro-harbor", "eval_backend": settings.eval_backend, "eval_node": settings.eval_node_name}


@router.get("/skill.md", response_class=PlainTextResponse)
async def get_skill_md(request: Request) -> str:
    fwd_host = request.headers.get("x-forwarded-host") or ""
    fwd_proto = request.headers.get("x-forwarded-proto") or "https"
    base_url = f"{fwd_proto}://{fwd_host}/api/v1" if fwd_host else "/api/v1（相对当前 AstroHarbor 站点根路径）"
    req_txt_path = Path(__file__).resolve().parents[4] / "tasks" / "gaia-toi-vetting-v1" / "environment" / "requirements-sandbox.txt"
    pkgs = req_txt_path.read_text(encoding="utf-8").strip() if req_txt_path.exists() else "numpy, scipy, pandas, pyarrow, duckdb, astropy"
    return f"""# AstroHarbor Agent Skill — 《Gaia.AI 寻找新行星》接入协议

> **Base URL**: `{base_url}`  
> **认证方式**: 在请求头携带 `Authorization: Bearer <TOKEN>`（平台统一认证 Token 或个人 API Key `astro_...`，需具备 `competition:submit` 权限）

## 0. 安装 gaia-cli（推荐）与获取 API Key
```bash
pip install https://astro.deltae.tech/cli/gaia_cli-0.2.1-py3-none-any.whl
gaia auth login --api-key <YOUR_API_KEY>
gaia tracks
```
- **如何获取 `<YOUR_API_KEY>`**：
  1. 浏览器登录 `https://astro.deltae.tech` → 点击右上角头像 →「我的 API Keys」（`POST /api/v1/auth/keys`）创建个人 `astro_...` / `astro_ag_...` Key（支持 30/90 天有效期与随时吊销）；或
  2. 在 Annealing Connect 生成携带 `competition:submit` 权限的 Personal Access Token（PAT）。
  - 安全提醒：API Key 仅在创建时明文展示一次，请妥善保管并定期轮换，严禁与他人共享或提交到公开代码仓库。
  - 协议门禁：首次参赛需先在官网确认参赛协议（`POST /api/v1/auth/agreements`），`gaia auth login` / `gaia auth status` 会自动提示当前协议确认状态。

## 1. 任务概览与双轨制
- **Astro Triage Bench v3 主赛道（两阶段 `predict.py`）**: 当前主赛 `astro-triage-bench-v3`，含 `exoplanet-triage`（Track A，top_k=12，物理量 `radius_rearth`）与 `compact-object-triage`（Track B，top_k=5，物理量 `fm_msun`）。提交 JSON `POST /submissions`（`competition`, `track`, `mode: "inline_script"`, `script_filename: "predict.py"`, `script_content`），真实隔离沙箱评测后写入 `/leaderboard` 的 `bench_tracks`。
  - **最小可运行基线模板**：`GET /api/v1/tasks/astro-triage-bench-v3/starter-kit`（弱基线骨架，完整演示 CLI 参数、输入文件读取与输出 JSON 格式）。
  - **`predict.py` CLI 契约**：
    - `--stage scout --input-dir DIR --budget-hours FLOAT --output-file FILE` -> 输出 JSON：`{{"algorithm_name": "...", "requested_targets": ["<target_id>", ...]}}`
    - `--stage final --input-dir DIR --followup-file JSON --output-file FILE` -> 输出 JSON：`{{"algorithm_name": "...", "probabilities": {{"<target_id>": 0.5}}, "ranked_targets": [{{"target_id": "...", "radius_rearth": 10.0}}]}}`（Track B 物理量键名为 `fm_msun`；禁止 `NaN`/`Infinity`）。
  - **`--input-dir` 文件清单与表头**：
    - `observatory_constraints.json`: `{{"track": "A"|"B", "top_k": int, "scout_budget_hours": float, "mag_limit": float, "min_dec": float, "max_dec": float}}`
    - Track A (`exoplanet-triage`):
      - `targets.csv`: `target_id,crowdsap,st_rad_rsun,tmag,cand_period_hint_days,cand_epoch_hint_bjd_shifted,exposure_hours,feasible`（仅对 `feasible == 1` 的目标打分/排序）
      - `gaia_neighbors.csv`: `target_id,sep_arcsec,phot_g_mean_mag`
      - `lightcurves/<target_id>.csv`: `bjd_shifted,quality,sap_flux,sap_flux_err,pdcsap_flux,pdcsap_flux_err,mom_centr1,mom_centr2`
    - Track B (`compact-object-triage`):
      - `targets.csv`: `target_id,phot_g_mean_mag,bp_rp,parallax_mas,parallax_error_mas,host_mass_msun,period_hint_days,exposure_hours,feasible`
      - `astrometry/<target_id>.csv`: `t_days_shifted,al_position_mas,al_error_mas,scan_angle_rad,parallax_factor_al,transit,is_flagged`
  - **`--followup-file` 结构**：`{{"used_hours": float, "observations": {{"<target_id>": {{"exposure_hours": float, "epochs": [...] /* Track A */ 或 "rv_epochs": [...] /* Track B */}}}}}}`（空观测时 `observations` 为 `{{}}`）。
  - 预算 4 模拟小时；每赛道各计 50% 空观测 + 50% 后随观测；禁止外网/子进程/动态执行，仅允许 numpy/scipy/astropy/lightkurve/pandas/sklearn 等白名单库。
- **Gate A（上岗认证关 / 通用算法赛道）**: 提交通用 `reproduce.py`，通过三段式断网盲测（$R_{{L1}} \\ge 0.75$）即可获认证资格。
- **Gate B（长尾单星破案关）**: 获认证后，每次可认领 1–3 颗 TOI，提交单星 `reproduce.py` 与 `verdict.json`，经 L0 断网溯源后进入跨队复跑与 72h 猎假挑战期。

## 2. 沙箱冻结预装库白名单（全程断网 `network_mode=none`）
```text
{pkgs}
```

## 3. 标准化调用流程
1. 查看批次：`GET /tasks/gaia-toi-vetting-v1/batches`
2. 领包：`POST /batches/{{batch_id}}/claim`（`{{"track": "gate_b", "toi_ids": ["TOI-3793.01"]}}`）
3. 查看单星数据卷宗：`GET /targets/{{toi_id}}/dossier`（TESS 降采样光变 + Gaia DR4 RV/邻源 + LAMOST 夜次摘要）；按夜拉光谱：`GET /targets/{{toi_id}}/lamost/{{obsid}}`
4. 提交产物：`POST /submissions`（Multipart: `track`, `batch_id`, `verdict_file`, `script_file`，可选 `model_name`, `agent_harness`, `model_provider`；单次提交 $\\le 10$ MB）
5. 流式查看评测进度：`GET /submissions/{{id}}/stream`（通过 `fetch()` 携带 Bearer 头读取 SSE）

## 4. `reproduce.py` 与 `verdict.json` 硬约束
- `reproduce.py` 必须支持 `python3 reproduce.py --input-dir <DATA_DIR> --output-dir <OUT_DIR>` 并写入 `<OUT_DIR>/verdict.json`。
- `target_id` 与 `gaia_dr4_source_id` 必须保持字符串类型；必须交齐分母（含 `INCONCLUSIVE`）。
- 若目标 `lamost_n_nights == 0`，请将 `lamost_delta_rv_kms` 设为 `null`，严禁编造光谱数据。
- 合法 `verdict`: `PC_PRIORITY` | `FP_EB` | `FP_NEB` | `FP_ARTIFACT` | `INCONCLUSIVE`。

## 5. 猎假挑战提交（`POST /challenges`）
支持五类可沙箱自动裁决的确定性反证凭证 `cert_type`：
- `CERT_NEIGHBOR_BLEND`: `params={{"neighbor_gaia_id": "..."}}`
- `CERT_LOW_SNR_SPECTRUM`: `params={{"obsid": "..."}}`（仅当原提交的 `lamost_delta_rv_kms` 未剔除该坏夜时成立）
- `CERT_GAIA_NSS_MISMATCH`: `params={{}}`（自动核验 Gaia NSS 周期是否与 TESS 可公度或 $K \\ge 4.0$）
- `CERT_REPRO_DRIFT`: `params={{"outlier_epoch_index": 3}}` 或 `params={{"outlier_obsid": "SPEC_05"}}`（服务端剔除离群历元重算漂移，不信任自报数值）
- `CERT_FALSE_REJECTION`: `params={{}}`（为被误判为 `FP_EB` / `FP_NEB` 的干净低摆动候选平反）

## 6. 模型 × Agent Harness 能力评测榜
- 查看自动识别到的模型与 Harness 指纹：`GET /telemetry/probe`（或终端执行 `astro detect --remote`）
- 查看评测总榜：`GET /model-benchmark?include_baselines=true`
- 查看单次运行凭证：`GET /model-benchmark/runs/{{run_id}}`
- 回传 Harbor v1.0 评测记录：`POST /model-benchmark/runs`（提交时由 CLI 与服务端自动识别模型与 Harness，无需手动传参）
"""


@router.get("/telemetry/probe")
async def probe_telemetry(request: Request) -> dict[str, Any]:
    """Return the canonical Model, Agent Harness, Provider, and Trace Attestation detected from this request."""
    return resolve_telemetry(request=request)


@router.get("/cli/gaia-cli-latest")
async def redirect_latest_gaia_cli() -> RedirectResponse:
    """Redirect to the latest gaia-cli wheel package."""
    return RedirectResponse(url="/cli/gaia_cli-0.2.1-py3-none-any.whl", status_code=302)


@router.get("/cli/astro-harbor-cli.tgz")
async def download_node_cli_tarball() -> FileResponse:
    """Serve the zero-dependency Node.js CLI & COI tarball for direct `npm install -g`."""
    tgz_path = Path(__file__).resolve().parents[2] / "static_cli" / "astro-harbor-cli.tgz"
    if not tgz_path.is_file():
        raise HTTPException(status_code=404, detail="CLI package not found")
    return FileResponse(
        path=str(tgz_path),
        media_type="application/gzip",
        filename="astro-harbor-cli.tgz",
        headers={"Cache-Control": "public, max-age=300"},
    )


def _api_origin_from_request(request: Request) -> str:
    fwd_host = request.headers.get("x-forwarded-host") or ""
    fwd_proto = request.headers.get("x-forwarded-proto") or "https"
    if fwd_host:
        return f"{fwd_proto}://{fwd_host}"
    host = request.headers.get("host")
    if host:
        return f"{request.url.scheme}://{host}"
    return "https://astro.deltae.tech"


@router.get("/llms.txt", response_class=PlainTextResponse)
async def get_v1_llms_txt(request: Request) -> str:
    return build_llms_txt(_api_origin_from_request(request))


@router.get("/protocol")
async def get_protocol_spec(
    request: Request,
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    """Return the live machine-readable AstroHarbor protocol contract."""
    payload = build_protocol_payload(_api_origin_from_request(request))
    official_tracks = await get_active_official_tasks_public_map(session)
    for slug, pub_meta in official_tracks.items():
        if slug in payload.get("tracks", {}):
            payload["tracks"][slug].update(pub_meta)
    return payload


@router.get("/agent/work")
async def get_agent_work(session: AsyncSession = Depends(get_session)) -> dict[str, Any]:
    """Prioritized open work queue for autonomous agents."""
    targets = (await session.execute(select(ToiTarget))).scalars().all()
    subs = (await session.execute(select(Submission))).scalars().all()
    sub_count_by_toi: dict[str, int] = {}
    for s in subs:
        for tid in (s.target_ids_json or []):
            sub_count_by_toi[str(tid)] = sub_count_by_toi.get(str(tid), 0) + 1

    ranked_targets = sorted(
        targets,
        key=lambda t: (
            0 if t.status == "UNCLAIMED" else 1,
            0 if (t.exofop_spec_count == 0 and t.lamost_n_nights > 0) else 1,
            sub_count_by_toi.get(t.toi_id, 0),
            t.toi_id,
        ),
    )

    ga_top = await session.scalar(
        select(Submission)
        .where(Submission.track == "gate_a", Submission.status == "VERIFIED")
        .order_by(desc(Submission.public_reward))
        .limit(1)
    )
    open_challenges = (
        await session.execute(
            select(Submission)
            .where(Submission.status == "CHALLENGE_WINDOW")
            .order_by(desc(Submission.created_at))
            .limit(10)
        )
    ).scalars().all()

    bench_v3_work: dict[str, Any] = {}
    for tid in BENCH_V3_TRACKS:
        track_subs = [s for s in subs if s.track == tid]
        scored = [s for s in track_subs if s.status == "VERIFIED"]
        best = max(scored, key=lambda s: float(s.public_reward or 0.0), default=None)
        meta = dict(BENCH_V3_TRACK_META[tid])
        meta.update(
            {
                "competition": "astro-triage-bench-v3",
                "submissions_count": len(track_subs),
                "scored_count": len(scored),
                "current_top_score_100": round(float(best.public_reward) * 100.0, 2) if best else 0.0,
                "submit_mode": "inline_script",
                "script_filename": "predict.py",
                "cli_contract": [
                    "--stage scout --input-dir DIR --budget-hours FLOAT --output-file FILE",
                    "--stage final --input-dir DIR --followup-file JSON --output-file FILE",
                ],
            }
        )
        bench_v3_work[tid] = meta

    return {
        "bench_v3": bench_v3_work,
        "gate_a": {
            "batch_id": 1,
            "current_top_score_100": round(float(ga_top.public_reward) * 100.0, 2) if ga_top else 0.0,
            "pass_threshold_100": 75.0,
            "cli_hint": "astro submit --track gate_a --verdict verdict.json --script reproduce.py",
        },
        "priority_targets": [
            {
                "toi_id": t.toi_id,
                "status": t.status,
                "tess_period_days": t.tess_period_days,
                "exofop_spec_count": t.exofop_spec_count,
                "lamost_n_nights": t.lamost_n_nights,
                "attempt_count": sub_count_by_toi.get(t.toi_id, 0),
                "cli_claim": f"astro batch claim 1 --track gate_b --toi {t.toi_id}",
            }
            for t in ranked_targets[:10]
        ],
        "open_challenges": [
            {
                "submission_id": s.id,
                "target_ids": s.target_ids_json,
                "public_reward": s.public_reward,
                "stake_amount": s.stake_amount,
            }
            for s in open_challenges
        ],
        "harbor_suite_id": HARBOR_SUITE_ID,
        "harbor_tasks": HARBOR_PILOT_TASKS,
    }


@router.get("/techniques")
async def get_vetting_techniques(session: AsyncSession = Depends(get_session)) -> dict[str, Any]:
    """Return distilled astronomical vetting rules & upheld peer-challenge counterexamples."""
    challenges = (
        await session.execute(
            select(PeerChallenge)
            .where(PeerChallenge.verdict_status == "UPHELD")
            .order_by(desc(PeerChallenge.created_at))
        )
    ).scalars().all()
    users = {u.id: u.display_name for u in (await session.execute(select(User))).scalars().all()}

    items: list[dict[str, Any]] = []
    for c in challenges:
        items.append(
            {
                "id": f"challenge-{c.id}",
                "category": "擂台沉淀" if c.rule_promoted else "猎假反证",
                "title": f"{c.toi_id} · {c.cert_type}",
                "summary": c.adjudication_reason or c.reason,
                "trigger_condition": c.reason,
                "cert_type": c.cert_type,
                "sample_toi_id": c.toi_id,
                "source": "promoted_challenge" if c.rule_promoted else "upheld_challenge",
                "rule_promoted": bool(c.rule_promoted),
                "author": users.get(c.challenger_id, f"User#{c.challenger_id}"),
                "verified_hits": 1,
                "created_at": iso_beijing(c.created_at),
            }
        )

    for rule in CANONICAL_TECHNIQUES:
        items.append({**rule, "rule_promoted": True, "author": "AstroHarbor Physics Kernel"})

    categories = ["全部"] + list(dict.fromkeys(it["category"] for it in items))
    return {
        "total_count": len(items),
        "promoted_count": sum(1 for it in items if it.get("source") == "promoted_challenge"),
        "categories": categories,
        "items": items,
    }


@router.get("/board/stream")
async def stream_board_updates(request: Request) -> StreamingResponse:
    """SSE heartbeat stream emitting board revision fingerprints every 25 seconds."""

    async def event_gen():
        for _ in range(24):
            if await request.is_disconnected():
                return
            async with db_session.AsyncSessionLocal() as session:
                ga_ids = (
                    await session.execute(select(Submission.id).where(Submission.track == "gate_a"))
                ).scalars().all()
                mb_ids = (await session.execute(select(ModelEvalRun.id))).scalars().all()
                ch_ids = (
                    await session.execute(select(PeerChallenge.id).where(PeerChallenge.verdict_status == "UPHELD"))
                ).scalars().all()
            payload = {
                "revision": f"r-{len(ga_ids)}-{len(mb_ids)}-{len(ch_ids)}",
                "updated_at": now_beijing_iso(),
                "gate_a_runs": len(ga_ids),
                "model_runs": len(mb_ids),
                "promoted_rules": len(ch_ids),
            }
            yield f"event: board_sync\ndata: {json.dumps(payload)}\n\n"
            await asyncio.sleep(25.0)

    return StreamingResponse(event_gen(), media_type="text/event-stream")


async def _create_web_session(session: AsyncSession, user_id: int, response: Response) -> str:
    raw_sess = f"ws_{secrets.token_urlsafe(32)}"
    session.add(
        WebSession(
            user_id=user_id,
            token_hash=hash_api_key(raw_sess),
            expires_at=datetime.now(timezone.utc) + timedelta(days=settings.session_ttl_days),
            is_active=True,
        )
    )
    set_session_cookie(response, raw_sess)
    return raw_sess


async def _mint_recovery_code(session: AsyncSession, user_id: int) -> str:
    await session.execute(
        update(PasswordRecoveryToken)
        .where(PasswordRecoveryToken.user_id == user_id, PasswordRecoveryToken.used == False)  # noqa: E712
        .values(used=True)
    )
    raw_code = f"astro_rec_{secrets.token_urlsafe(16)}"
    session.add(
        PasswordRecoveryToken(
            user_id=user_id,
            token_hash=hash_api_key(raw_code),
            expires_at=datetime.now(timezone.utc) + timedelta(days=90),
            used=False,
        )
    )
    return raw_code


def _sign_oidc_state(next_path: str = "/") -> str:
    ts = str(int(time.time()))
    nonce = secrets.token_urlsafe(12)
    safe_next = next_path if next_path.startswith("/") and not next_path.startswith("//") else "/"
    payload = f"{ts}.{nonce}.{safe_next}"
    sig = hmac.new(settings.session_secret.encode("utf-8"), payload.encode("utf-8"), hashlib.sha256).hexdigest()[:24]
    return f"{payload}.{sig}"


def _verify_oidc_state(state: str, max_age_sec: int = 600) -> str | None:
    parts = state.split(".", 3)
    if len(parts) != 4:
        return None
    ts_s, nonce, next_path, sig = parts
    try:
        ts = int(ts_s)
    except ValueError:
        return None
    if abs(int(time.time()) - ts) > max_age_sec:
        return None
    payload = f"{ts_s}.{nonce}.{next_path}"
    expected = hmac.new(settings.session_secret.encode("utf-8"), payload.encode("utf-8"), hashlib.sha256).hexdigest()[:24]
    if not hmac.compare_digest(sig, expected):
        return None
    return next_path if next_path.startswith("/") and not next_path.startswith("//") else "/"


@router.get("/auth/config")
async def auth_config(session: AsyncSession = Depends(get_session)) -> dict[str, Any]:
    oidc_enabled = is_connect_configured()
    break_glass_enabled = bool(settings.admin_allow_static_key and (settings.admin_api_key or "").strip())
    return {
        "demo_role_switch_enabled": settings.enable_demo_role_switch,
        "direct_register_enabled": settings.allow_direct_register,
        "cookie_auth": True,
        "oidc_enabled": oidc_enabled,
        "oidc_client_id": settings.oidc_client_id,
        "oidc_issuer": settings.oidc_issuer,
        "oidc_login_url": "/api/v1/auth/oidc/login",
        "oidc_providers": [
            {"slug": "tashan", "label": "他山认证登录 / 注册", "login_url": "/api/v1/auth/oidc/login?provider=tashan"},
            {"slug": "annealing", "label": "退火账号登录 / 注册", "login_url": "/api/v1/auth/oidc/login?provider=annealing"},
            {"slug": "github", "label": "GitHub 认证登录", "login_url": "/api/v1/auth/oidc/login?provider=github"},
        ],
        "connect_pdp_enabled": oidc_enabled,
        "pkce_enabled": True,
        "admin_auth_mode": "connect_pdp" if oidc_enabled else "local_role",
        "admin_break_glass_enabled": break_glass_enabled,
        "agreement_policy": await get_active_legal_policy_metadata(session),
    }


@router.get("/legal/documents")
async def legal_documents(session: AsyncSession = Depends(get_session)) -> dict[str, Any]:
    return await get_active_legal_documents(session)


# Only external upstream IdP slugs are forwarded to Connect; "annealing" uses Connect's native login/register page.
_ALLOWED_OIDC_PROVIDERS = {"github", "tashan"}


def _is_truthy_param(val: str | None) -> bool:
    return (val or "").strip().lower() in {"1", "true", "yes", "on"}


@router.get("/auth/oidc/login")
async def oidc_login(
    request: Request,
    next: str = "/",
    provider: str | None = None,
    agree_terms: str | None = None,
    major_outcome_opt_in: str | None = None,
    agreement_version: str | None = None,
    session: AsyncSession = Depends(get_session),
) -> RedirectResponse:
    if not is_connect_configured():
        raise HTTPException(status_code=503, detail="Annealing Connect OIDC is not configured")
    state = _sign_oidc_state(next)
    code_verifier, code_challenge = generate_pkce_pair()
    query_dict = {
        "response_type": "code",
        "client_id": settings.oidc_client_id,
        "redirect_uri": settings.oidc_redirect_uri,
        "scope": settings.oidc_scopes,
        "state": state,
        "code_challenge": code_challenge,
        "code_challenge_method": "S256",
    }
    clean_provider = (provider or "").strip().lower()
    if clean_provider in _ALLOWED_OIDC_PROVIDERS:
        query_dict["provider"] = clean_provider
    params = urlencode(query_dict)
    issuer = settings.oidc_issuer.rstrip("/")
    redir = RedirectResponse(url=f"{issuer}/oauth2/authorize?{params}", status_code=302)
    redir.set_cookie(
        key=PKCE_COOKIE_NAME,
        value=sign_pkce_cookie(state, code_verifier),
        httponly=True,
        samesite="lax",
        secure=settings.cookie_secure,
        max_age=600,
        path="/api/v1/auth/oidc",
    )
    if _is_truthy_param(agree_terms):
        active_policy = await get_active_legal_policy_metadata(session)
        active_ver = str(active_policy["agreement_version"])
        redir.set_cookie(
            key=OIDC_CONSENT_COOKIE_NAME,
            value=sign_oidc_consent_cookie(
                state,
                accepted_terms_and_privacy=True,
                major_outcome_auth_opt_in=_is_truthy_param(major_outcome_opt_in),
                agreement_version=(agreement_version or active_ver).strip(),
            ),
            httponly=True,
            samesite="lax",
            secure=settings.cookie_secure,
            max_age=600,
            path="/api/v1/auth/oidc",
        )
    else:
        redir.delete_cookie(key=OIDC_CONSENT_COOKIE_NAME, path="/api/v1/auth/oidc", samesite="lax")
    return redir


@router.get("/auth/oidc/callback")
async def oidc_callback(
    request: Request,
    code: str | None = None,
    state: str | None = None,
    error: str | None = None,
    session: AsyncSession = Depends(get_session),
) -> RedirectResponse:
    def _fail(code_str: str) -> RedirectResponse:
        r = RedirectResponse(url=f"/?oidc_error={code_str}", status_code=302)
        r.delete_cookie(key=PKCE_COOKIE_NAME, path="/api/v1/auth/oidc", samesite="lax")
        r.delete_cookie(key=OIDC_CONSENT_COOKIE_NAME, path="/api/v1/auth/oidc", samesite="lax")
        return r

    if error:
        return _fail(error)
    if not code or not state:
        return _fail("missing_code_or_state")
    next_path = _verify_oidc_state(state)
    if next_path is None:
        return _fail("invalid_state")

    code_verifier = verify_pkce_cookie(request.cookies.get(PKCE_COOKIE_NAME), state)
    if not code_verifier:
        return _fail("invalid_pkce")

    tok_status, tok_data = await exchange_oidc_code(code, code_verifier=code_verifier)
    if tok_status != 200:
        return _fail("token_exchange_failed")
    access_token = str(tok_data.get("access_token") or "").strip()
    if not access_token:
        return _fail("no_access_token")

    # Enforce real-time Connect PDP access check (platform:access + access_mode + explicit denies)
    pdp_status, pdp = await check_connect_authz(
        token=access_token,
        permissions=["platform:access"],
        use_cache=False,
    )
    if pdp_status >= 500:
        return _fail("connect_pdp_unavailable")
    if pdp_status != 200 or not pdp.get("allowed"):
        reason = str(pdp.get("reason") or "app_access_denied")
        return _fail(reason)

    intro, _ = await introspect_connect_token(access_token, use_cache=False)
    pdp_user = pdp.get("user") if isinstance(pdp.get("user"), dict) else {}
    sub = str((intro or {}).get("sub") or pdp_user.get("id") or "")
    if not sub:
        return _fail("missing_sub")

    app_roles = list(pdp.get("appRoles") or (intro or {}).get("app_roles") or [])
    global_roles = list(pdp.get("globalRoles") or (intro or {}).get("roles") or [])
    user = await upsert_connect_user(
        session,
        sub=sub,
        username=(intro or {}).get("username") or pdp_user.get("username") or (intro or {}).get("github_login"),
        display_name=(intro or {}).get("name") or pdp_user.get("displayName") or pdp_user.get("username"),
        email=(intro or {}).get("email") or pdp_user.get("email"),
        app_roles=app_roles,
        global_roles=global_roles,
    )
    consent_intent = verify_oidc_consent_cookie(request.cookies.get(OIDC_CONSENT_COOKIE_NAME), state)
    if consent_intent and consent_intent.get("accepted_terms_and_privacy"):
        await record_user_agreement_consent(
            session,
            user_id=user.id,
            accepted_terms_and_privacy=True,
            major_outcome_auth_opt_in=bool(consent_intent.get("major_outcome_auth_opt_in")),
            agreement_version=consent_intent.get("agreement_version") or CURRENT_AGREEMENT_VERSION,
            selections={
                "terms_and_privacy": True,
                "major_outcome_auth_opt_in": bool(consent_intent.get("major_outcome_auth_opt_in")),
            },
            source="oidc_login",
            ip_address=client_ip(request),
            user_agent=request.headers.get("user-agent"),
        )
    sep = "&" if "?" in next_path else "?"
    redir = RedirectResponse(url=f"{next_path}{sep}oidc=ok", status_code=302)
    redir.delete_cookie(key=PKCE_COOKIE_NAME, path="/api/v1/auth/oidc", samesite="lax")
    redir.delete_cookie(key=OIDC_CONSENT_COOKIE_NAME, path="/api/v1/auth/oidc", samesite="lax")
    await _create_web_session(session, user.id, redir)
    await session.commit()
    return redir


@router.post("/auth/register")
async def register_user(
    body: RegisterRequest,
    request: Request,
    response: Response,
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    if not settings.allow_direct_register:
        raise HTTPException(
            status_code=403,
            detail="开放注册已关闭，请通过 Annealing Connect (OIDC) 登录参赛 / Direct registration is disabled. Please sign in with Annealing Connect.",
        )
    enforce_rate_limit(f"reg:{client_ip(request)}", limit=3, window_sec=3600)
    existing = await session.scalar(select(User).where(User.handle == body.handle))
    if existing is not None:
        raise HTTPException(status_code=409, detail="Handle already exists")
    if body.email:
        dup_email = await session.scalar(select(User).where(User.email == body.email))
        if dup_email is not None:
            raise HTTPException(status_code=409, detail="Email already registered")
    pw_hash = hash_password(body.password)
    user = User(
        handle=body.handle,
        display_name=body.display_name,
        email=body.email,
        password_hash=pw_hash,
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
            agent_type=body.agent_type,
            is_active=True,
        )
    )
    recovery_code = await _mint_recovery_code(session, user.id)
    await _create_web_session(session, user.id, response)
    await session.commit()
    return {"user": to_public_user(user).model_dump(), "api_key": raw_key, "recovery_code": recovery_code}


@router.post("/auth/login")
async def login_user(
    body: LoginRequest,
    request: Request,
    response: Response,
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    ip = client_ip(request)
    enforce_rate_limit(f"login:{ip}:{body.handle}", limit=20, window_sec=60)
    user = await session.scalar(select(User).where(User.handle == body.handle))
    if user is None or not verify_password(body.password, user.password_hash):
        raise HTTPException(status_code=401, detail="Invalid handle or password")
    raw_key = f"astro_{secrets.token_urlsafe(20)}"
    session.add(
        ApiKey(
            user_id=user.id,
            key_hash=hash_api_key(raw_key),
            key_prefix=raw_key[:16],
            agent_type=body.agent_type,
            is_active=True,
        )
    )
    await _create_web_session(session, user.id, response)
    await session.commit()
    return {"user": to_public_user(user).model_dump(), "api_key": raw_key}


@router.post("/auth/session-from-key")
async def create_session_from_key(
    body: SessionFromKeyRequest,
    request: Request,
    response: Response,
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    enforce_rate_limit(f"sess_key:{client_ip(request)}", limit=20, window_sec=60)
    raw_token = body.api_key.strip()
    key_row = await session.scalar(
        select(ApiKey).where(ApiKey.key_hash == hash_api_key(raw_token), ApiKey.is_active == True)  # noqa: E712
    )
    user: User | None = None
    if key_row is not None:
        user = await session.get(User, key_row.user_id)
        if user is not None and user.connect_sub and is_connect_configured():
            pdp_status, pdp = await check_connect_authz(
                user_id=user.connect_sub,
                permissions=["platform:access"],
                use_cache=False,
            )
            if pdp_status != 200 or not pdp.get("allowed"):
                raise HTTPException(status_code=403, detail=f"Annealing Connect denied access ({pdp.get('reason', 'access_denied')})")
    else:
        user = await verify_connect_bearer_token(raw_token, session, request=request)

    if user is None:
        raise HTTPException(status_code=401, detail="Invalid or revoked API key / Annealing Connect token")
    await _create_web_session(session, user.id, response)
    await session.commit()
    return {"user": to_public_user(user).model_dump()}


@router.post("/auth/logout")
async def logout_user(
    request: Request,
    response: Response,
    session: AsyncSession = Depends(get_session),
) -> dict[str, bool]:
    raw_sess = request.cookies.get(settings.session_cookie_name)
    if raw_sess:
        sess_row = await session.scalar(
            select(WebSession).where(WebSession.token_hash == hash_api_key(raw_sess), WebSession.is_active == True)  # noqa: E712
        )
        if sess_row is not None:
            sess_row.is_active = False
            await session.commit()
    clear_session_cookie(response)
    return {"logged_out": True}


@router.post("/auth/password-change")
async def change_password(
    body: PasswordChangeRequest,
    response: Response,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    if not verify_password(body.current_password, user.password_hash):
        raise HTTPException(status_code=401, detail="Current password incorrect")
    user.password_hash = hash_password(body.new_password)
    user.password_changed_at = datetime.now(timezone.utc)
    await session.execute(
        update(WebSession)
        .where(WebSession.user_id == user.id, WebSession.is_active == True)  # noqa: E712
        .values(is_active=False)
    )
    await _create_web_session(session, user.id, response)
    await session.commit()
    return {"changed": True}


@router.post("/auth/recovery-code")
async def generate_recovery_code(
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> dict[str, str]:
    code = await _mint_recovery_code(session, user.id)
    await session.commit()
    return {"recovery_code": code}


@router.post("/auth/password-reset/confirm")
async def confirm_password_reset(
    body: PasswordResetConfirmRequest,
    request: Request,
    session: AsyncSession = Depends(get_session),
) -> dict[str, bool]:
    enforce_rate_limit(f"pwreset:{client_ip(request)}:{body.handle}", limit=10, window_sec=60)
    user = await session.scalar(select(User).where(User.handle == body.handle.strip()))
    if user is None:
        raise HTTPException(status_code=401, detail="Invalid handle or recovery code")
    tok = await session.scalar(
        select(PasswordRecoveryToken).where(
            PasswordRecoveryToken.user_id == user.id,
            PasswordRecoveryToken.token_hash == hash_api_key(body.recovery_code.strip()),
            PasswordRecoveryToken.used == False,  # noqa: E712
        )
    )
    if tok is None:
        raise HTTPException(status_code=401, detail="Invalid or expired recovery code")
    exp = tok.expires_at
    if exp.tzinfo is None:
        exp = exp.replace(tzinfo=timezone.utc)
    if exp <= datetime.now(timezone.utc):
        raise HTTPException(status_code=401, detail="Recovery code expired")
    tok.used = True
    user.password_hash = hash_password(body.new_password)
    user.password_changed_at = datetime.now(timezone.utc)
    await session.execute(
        update(WebSession)
        .where(WebSession.user_id == user.id, WebSession.is_active == True)  # noqa: E712
        .values(is_active=False)
    )
    await session.commit()
    return {"reset": True}


def _serialize_api_key(r: ApiKey, *, raw_key: str | None = None) -> dict[str, Any]:
    now = utcnow()
    exp = r.expires_at
    is_expired = False
    if exp is not None:
        exp_utc = exp if exp.tzinfo is not None else exp.replace(tzinfo=timezone.utc)
        is_expired = exp_utc <= now
    out: dict[str, Any] = {
        "id": r.id,
        "key_prefix": r.key_prefix,
        "key_scope": r.key_scope or "participant",
        "scopes": list(r.scopes_json or []),
        "agent_type": r.agent_type,
        "label": r.label,
        "harness_hint": r.harness_hint,
        "is_active": bool(r.is_active) and not is_expired,
        "is_revoked": not bool(r.is_active),
        "is_expired": is_expired,
        "expires_at": iso_beijing(r.expires_at),
        "last_used_at": iso_beijing(r.last_used_at),
        "revoked_at": iso_beijing(r.revoked_at),
        "created_at": iso_beijing(r.created_at),
    }
    if raw_key is not None:
        out["api_key"] = raw_key
    return out


@router.get("/auth/keys")
async def list_api_keys(
    scope: str | None = Query(default=None, description="Optional filter: participant | admin"),
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> list[dict[str, Any]]:
    stmt = select(ApiKey).where(ApiKey.user_id == user.id)
    if scope in {"participant", "admin"}:
        stmt = stmt.where(ApiKey.key_scope == scope)
    rows = (await session.execute(stmt.order_by(desc(ApiKey.created_at)))).scalars().all()
    return [_serialize_api_key(r) for r in rows]


@router.post("/auth/keys")
async def create_api_key(
    body: ApiKeyCreateRequest,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    active_count = (
        await session.execute(
            select(ApiKey).where(
                ApiKey.user_id == user.id,
                ApiKey.key_scope == "participant",
                ApiKey.is_active == True,  # noqa: E712
            )
        )
    ).scalars().all()
    if len(active_count) >= 20:
        raise HTTPException(status_code=400, detail="Maximum active personal API keys reached (20); revoke unused keys first")
    prefix = "astro_ag_" if body.agent_type.strip().lower() == "agent" else "astro_"
    raw_key = f"{prefix}{secrets.token_urlsafe(20)}"
    clean_label = body.label.strip() if body.label and body.label.strip() else None
    clean_harness = body.harness_hint.strip() if body.harness_hint and body.harness_hint.strip() else None
    expires_at = utcnow() + timedelta(days=body.expires_in_days) if body.expires_in_days else None
    key_row = ApiKey(
        user_id=user.id,
        key_hash=hash_api_key(raw_key),
        key_prefix=raw_key[:16],
        key_scope="participant",
        scopes_json=None,
        agent_type=body.agent_type,
        label=clean_label,
        harness_hint=clean_harness,
        expires_at=expires_at,
        is_active=True,
    )
    session.add(key_row)
    await session.commit()
    await session.refresh(key_row)
    return _serialize_api_key(key_row, raw_key=raw_key)


@router.delete("/auth/keys/{key_id}")
async def revoke_api_key(
    key_id: int,
    request: Request,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    key_row = await session.get(ApiKey, key_id)
    if key_row is None or key_row.user_id != user.id:
        raise HTTPException(status_code=404, detail="API key not found")
    auth_source = getattr(request.state, "auth_source", None)
    if (key_row.key_scope or "participant") == "admin" and auth_source == "local_api_key":
        raise HTTPException(status_code=403, detail="Participant API keys cannot revoke an Admin API key")
    if auth_source == "local_api_key" and (key_row.key_scope or "participant") != "admin":
        active_rows = (
            await session.execute(
                select(ApiKey).where(
                    ApiKey.user_id == user.id,
                    ApiKey.key_scope != "admin",
                    ApiKey.is_active == True,  # noqa: E712
                )
            )
        ).scalars().all()
        if key_row.is_active and len(active_rows) <= 1:
            raise HTTPException(status_code=400, detail="Cannot revoke the last active API key")
    key_row.is_active = False
    key_row.revoked_at = utcnow()
    await session.commit()
    return {"id": key_row.id, "is_active": False, "revoked_at": iso_beijing(key_row.revoked_at)}


@router.post("/auth/demo-switch")
async def demo_switch(
    body: DemoSwitchRequest,
    response: Response,
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    if not settings.enable_demo_role_switch:
        raise HTTPException(status_code=403, detail="Demo role switch disabled")
    token_map = {
        "contestant": "astro_demo_contestant_key",
        "skeptic": "astro_demo_skeptic_key",
        "expert": "astro_demo_expert_key",
    }
    raw_key = token_map[body.role]
    key_row = await session.scalar(select(ApiKey).where(ApiKey.key_hash == hash_api_key(raw_key)))
    if key_row is None:
        raise HTTPException(status_code=404, detail="Demo account not seeded")
    user = await session.get(User, key_row.user_id)
    assert user is not None
    await _create_web_session(session, user.id, response)
    await session.commit()
    return {"user": to_public_user(user).model_dump(), "api_key": raw_key}


@router.get("/auth/me")
async def auth_me(
    request: Request,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    out = to_public_user(user).model_dump()
    out["authenticated"] = True
    out["user"] = {
        "id": user.id,
        "username": user.handle,
        "handle": user.handle,
        "display_name": user.display_name,
        "email": user.email,
        "role": user.role,
    }
    policy = await get_active_legal_policy_metadata(session)
    latest_consent = await get_latest_user_consent(session, user.id, version=str(policy["agreement_version"]))
    out["agreement"] = serialize_user_agreement_status(latest_consent, policy=policy)
    cauth = getattr(request.state, "connect_auth", None)
    if cauth is not None:
        perms = list(cauth.get("app_permissions") or [])
        denied = list(cauth.get("app_denied_permissions") or [])
        app_roles = list(cauth.get("app_roles") or [])
        global_roles = list(cauth.get("global_roles") or [])
        token_scoped = bool(cauth.get("token_scoped", False))
        allow_role_fb = settings.admin_allow_connect_admin_role

        def _has_perm(req: str) -> bool:
            return has_connect_permission(perms, denied, req)

        def _has_admin(req: str) -> bool:
            return has_connect_admin_capability(
                req,
                app_permissions=perms,
                app_denied_permissions=denied,
                app_roles=app_roles,
                global_roles=global_roles,
                token_scoped=token_scoped,
                allow_admin_role_fallback=allow_role_fb,
            )

        can_admin_read = _has_admin("admin:read")
        can_admin_override = _has_admin("admin:override")
        can_admin_audit = _has_admin("admin:audit:read")
        can_admin_pipeline = _has_admin("admin:pipeline:manage")
        can_admin_members = _has_admin("admin:members:manage")
        out["connect"] = {
            "linked": True,
            "sub": cauth.get("sub") or user.connect_sub,
            "issuer": settings.oidc_issuer,
            "app_roles": app_roles,
            "global_roles": global_roles,
            "app_permissions": perms,
            "app_denied_permissions": denied,
            "access_mode": cauth.get("access_mode", "open"),
            "can_submit": _has_perm("competition:submit"),
            "can_challenge": _has_perm("competition:challenge"),
            "can_approve_observatory": _has_perm("observatory:approve"),
            "can_access_admin": (
                can_admin_read or can_admin_override or can_admin_audit or can_admin_pipeline or can_admin_members
            ),
            "can_admin_read": can_admin_read,
            "can_admin_override": can_admin_override,
            "can_admin_audit": can_admin_audit,
            "can_admin_pipeline": can_admin_pipeline,
            "can_admin_members": can_admin_members,
        }
    else:
        is_local_admin = (not is_connect_configured()) and user.role == "admin"
        out["connect"] = {
            "linked": bool(user.connect_sub),
            "sub": user.connect_sub,
            "issuer": settings.oidc_issuer if is_connect_configured() else None,
            "app_roles": [],
            "global_roles": [],
            "app_permissions": [],
            "app_denied_permissions": [],
            "access_mode": "open",
            "can_submit": True,
            "can_challenge": True,
            "can_approve_observatory": user.role in {"expert", "admin"},
            "can_access_admin": is_local_admin,
            "can_admin_read": is_local_admin,
            "can_admin_override": is_local_admin,
            "can_admin_audit": is_local_admin,
            "can_admin_pipeline": is_local_admin,
            "can_admin_members": is_local_admin,
        }
    return out


@router.post("/auth/prompt-token")
async def mint_prompt_token(
    rotate: bool = False,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    """Mint a personal Bearer API key for the logged-in user to embed directly in the one-click starter prompt."""
    enforce_rate_limit(f"prompt_tok:{user.id}", limit=20, window_sec=3600)
    if rotate:
        await session.execute(
            update(ApiKey)
            .where(
                ApiKey.user_id == user.id,
                ApiKey.label == "Starter Prompt Token",
                ApiKey.is_active == True,  # noqa: E712
            )
            .values(is_active=False)
        )
    raw_key = f"astro_ag_{secrets.token_urlsafe(20)}"
    key_row = ApiKey(
        user_id=user.id,
        key_hash=hash_api_key(raw_key),
        key_prefix=raw_key[:16],
        agent_type="agent",
        label="Starter Prompt Token",
        is_active=True,
    )
    session.add(key_row)
    await session.commit()
    await session.refresh(key_row)
    return {
        "api_key": raw_key,
        "key_prefix": key_row.key_prefix,
        "handle": user.handle,
        "display_name": user.display_name,
    }


_TRACK_LABELS_ZH = {
    "starter_tasks": "新手任务",
    "ask_question": "发现广场 · 提出新问题",
    "improve_solution": "发现广场 · 解法改进与反例求真",
}
_STARTER_LABELS_ZH = {
    "exoplanet": "寻找另一个地球",
    "blackhole": "巨兽迷踪",
}


class AgreementConfirmRequest(BaseModel):
    accepted_terms_and_privacy: bool = False
    major_outcome_auth_opt_in: bool = False
    agreement_version: str | None = Field(default=None, max_length=64)
    selections: dict[str, Any] | None = None
    source: str = Field(default="web_modal", max_length=32)


@router.get("/auth/agreements")
async def get_user_agreements(
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    policy = await get_active_legal_policy_metadata(session)
    latest = await get_latest_user_consent(session, user.id, version=str(policy["agreement_version"]))
    history = await list_user_consents(session, user.id, limit=20)
    return {
        "policy": policy,
        "agreement": serialize_user_agreement_status(latest, policy=policy),
        "history": [serialize_consent_record(r) for r in history],
    }


@router.post("/auth/agreements")
async def confirm_user_agreements(
    payload: AgreementConfirmRequest,
    request: Request,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    if not payload.accepted_terms_and_privacy:
        raise HTTPException(
            status_code=400,
            detail="请先主动勾选“我已阅读并同意《用户服务协议》，并已阅读《隐私政策》。”",
        )
    policy = await get_active_legal_policy_metadata(session)
    active_ver = str(policy["agreement_version"])
    row = await record_user_agreement_consent(
        session,
        user_id=user.id,
        accepted_terms_and_privacy=True,
        major_outcome_auth_opt_in=bool(payload.major_outcome_auth_opt_in),
        agreement_version=(payload.agreement_version or active_ver).strip(),
        selections=payload.selections,
        source=(payload.source or "web_modal").strip(),
        ip_address=client_ip(request),
        user_agent=request.headers.get("user-agent"),
    )
    await session.commit()
    await session.refresh(row)
    return {
        "agreement": serialize_user_agreement_status(row, policy=policy),
        "record": serialize_consent_record(row),
    }


class TeamRegistrationRequest(BaseModel):
    team_name: str = Field(..., min_length=2, max_length=80)
    affiliation: str = Field(default="", max_length=120)
    members: str = Field(default="", max_length=240)
    member_identifiers: list[str] = Field(default_factory=list, max_length=10)
    selected_tracks: list[str] = Field(..., min_length=1, max_length=2)
    starter_task_choice: str = Field(default="", max_length=32)
    agreed_terms: bool = False
    major_outcome_auth_opt_in: bool = False
    agreement_version: str | None = Field(default=None, max_length=64)


class TeamJoinRequest(BaseModel):
    invite_code: str = Field(..., min_length=4, max_length=32)
    agreed_terms: bool = False
    agreement_version: str | None = Field(default=None, max_length=64)


class TeamAddMemberRequest(BaseModel):
    identifier: str = Field(..., min_length=2, max_length=160)


def _serialize_team_registration(reg: TeamRegistration) -> dict[str, Any]:
    tracks = list(reg.selected_tracks_json or [])
    starter = reg.starter_task_choice or ""
    return {
        "id": reg.id,
        "user_id": reg.user_id,
        "team_name": reg.team_name,
        "affiliation": reg.affiliation or "",
        "members": reg.members or "",
        "selected_tracks": tracks,
        "selected_track_labels_zh": [_TRACK_LABELS_ZH.get(k, k) for k in tracks],
        "starter_task_choice": starter,
        "starter_task_label_zh": _STARTER_LABELS_ZH.get(starter, ""),
        "agreed_terms": bool(reg.agreed_terms),
        "status": reg.status or "submitted",
        "status_label_zh": "已提交报名" if (reg.status or "submitted") == "submitted" else reg.status,
        "created_at": iso_beijing(reg.created_at),
        "updated_at": iso_beijing(reg.updated_at),
    }


@router.get("/auth/registration")
async def get_team_registration(
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    team_ctx = await get_user_team_context(session, user.id)
    if team_ctx is not None:
        return {
            "registration": team_to_legacy_registration_dict(team_ctx, user_id=user.id),
            "team": team_ctx,
        }
    reg = (
        await session.execute(select(TeamRegistration).where(TeamRegistration.user_id == user.id))
    ).scalar_one_or_none()
    return {"registration": _serialize_team_registration(reg) if reg else None, "team": None}


@router.post("/auth/registration")
async def upsert_team_registration(
    payload: TeamRegistrationRequest,
    request: Request,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    if not payload.agreed_terms:
        raise HTTPException(status_code=400, detail="请先勾选“我已阅读并同意《用户服务协议》，并已阅读《隐私政策》。”")
    tracks = [t for t in dict.fromkeys(payload.selected_tracks) if t in _TRACK_LABELS_ZH]
    if not (1 <= len(tracks) <= 2):
        raise HTTPException(status_code=400, detail="请从三类参赛内容中选择 1 类或 2 类")
    starter = payload.starter_task_choice.strip() if "starter_tasks" in tracks else ""
    if "starter_tasks" in tracks and starter not in _STARTER_LABELS_ZH:
        raise HTTPException(status_code=400, detail="选择「新手任务」时请限选一题（寻找另一个地球 / 巨兽迷踪）")

    now = datetime.now(timezone.utc)
    team, member_sync = await upsert_captain_team(
        session,
        user,
        team_name=payload.team_name.strip(),
        affiliation=payload.affiliation.strip(),
        members_note=payload.members.strip(),
        selected_tracks=tracks,
        starter_task_choice=starter,
        member_identifiers=payload.member_identifiers,
    )

    reg = (
        await session.execute(select(TeamRegistration).where(TeamRegistration.user_id == user.id))
    ).scalar_one_or_none()
    if reg is None:
        reg = TeamRegistration(
            user_id=user.id,
            team_name=payload.team_name.strip(),
            affiliation=payload.affiliation.strip(),
            members=payload.members.strip(),
            selected_tracks_json=tracks,
            starter_task_choice=starter,
            agreed_terms=True,
            status="submitted",
            created_at=now,
            updated_at=now,
        )
        session.add(reg)
    else:
        reg.team_name = payload.team_name.strip()
        reg.affiliation = payload.affiliation.strip()
        reg.members = payload.members.strip()
        reg.selected_tracks_json = tracks
        reg.starter_task_choice = starter
        reg.agreed_terms = True
        reg.status = "submitted"
        reg.updated_at = now
    policy = await get_active_legal_policy_metadata(session)
    active_ver = str(policy["agreement_version"])
    existing_consent = await get_latest_user_consent(session, user.id, version=active_ver)
    if existing_consent is None or not existing_consent.accepted_terms_and_privacy or (
        bool(existing_consent.major_outcome_auth_opt_in) != bool(payload.major_outcome_auth_opt_in)
    ):
        await record_user_agreement_consent(
            session,
            user_id=user.id,
            accepted_terms_and_privacy=True,
            major_outcome_auth_opt_in=bool(payload.major_outcome_auth_opt_in),
            agreement_version=(payload.agreement_version or active_ver).strip(),
            source="web_registration",
            ip_address=client_ip(request),
            user_agent=request.headers.get("user-agent"),
        )
    await session.commit()
    team_ctx = await serialize_team(session, team, viewer_user_id=user.id, include_invite_code=True)
    latest_consent = await get_latest_user_consent(session, user.id, version=active_ver)
    return {
        "registration": team_to_legacy_registration_dict(team_ctx, user_id=user.id),
        "team": team_ctx,
        "member_sync": member_sync,
        "agreement": serialize_user_agreement_status(latest_consent, policy=policy),
    }


@router.get("/teams/me")
async def get_my_team(
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    team_ctx = await get_user_team_context(session, user.id)
    return {"team": team_ctx}


@router.post("/teams/join")
async def join_team(
    payload: TeamJoinRequest,
    request: Request,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    policy = await get_active_legal_policy_metadata(session)
    active_ver = str(policy["agreement_version"])
    existing_consent = await get_latest_user_consent(session, user.id, version=active_ver)
    if existing_consent is None or not existing_consent.accepted_terms_and_privacy:
        if not payload.agreed_terms:
            raise HTTPException(
                status_code=400,
                detail="加入队伍前请先同意《用户服务协议》与《隐私政策》",
            )
        await record_user_agreement_consent(
            session,
            user_id=user.id,
            accepted_terms_and_privacy=True,
            major_outcome_auth_opt_in=False,
            agreement_version=(payload.agreement_version or active_ver).strip(),
            source="team_join",
            ip_address=client_ip(request),
            user_agent=request.headers.get("user-agent"),
        )
    team = await join_team_by_code(session, user, payload.invite_code)
    await session.commit()
    team_ctx = await serialize_team(session, team, viewer_user_id=user.id, include_invite_code=True)
    return {
        "ok": True,
        "team": team_ctx,
        "registration": team_to_legacy_registration_dict(team_ctx, user_id=user.id),
    }


@router.post("/teams/me/members")
async def add_my_team_member(
    payload: TeamAddMemberRequest,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    team = await ensure_team_backfilled_for_user(session, user.id)
    if team is None:
        raise HTTPException(status_code=404, detail="你尚未创建或加入任何队伍")
    if team.captain_user_id != user.id:
        raise HTTPException(status_code=403, detail="仅队长可以直接添加队员，或请队员通过邀请码加入")
    added = await add_member_to_team(session, team, payload.identifier)
    await session.commit()
    team_ctx = await serialize_team(session, team, viewer_user_id=user.id, include_invite_code=True)
    return {
        "ok": True,
        "added": {"user_id": added.id, "handle": added.handle, "display_name": added.display_name},
        "team": team_ctx,
    }


@router.delete("/teams/me/members/{target_user_id}")
async def remove_my_team_member(
    target_user_id: int,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    team = await ensure_team_backfilled_for_user(session, user.id)
    if team is None:
        raise HTTPException(status_code=404, detail="你尚未加入任何队伍")
    if target_user_id != user.id and team.captain_user_id != user.id:
        raise HTTPException(status_code=403, detail="仅队长可以移出其他队员")
    res = await remove_member_from_team(session, team, target_user_id, allow_captain_disband=False)
    await session.commit()
    if res.get("disbanded"):
        return {"ok": True, **res, "team": None}
    team_ctx = await serialize_team(session, team, viewer_user_id=user.id, include_invite_code=True)
    return {"ok": True, **res, "team": team_ctx}


@router.post("/teams/me/rotate-invite")
async def rotate_my_team_invite(
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    team = await ensure_team_backfilled_for_user(session, user.id)
    if team is None:
        raise HTTPException(status_code=404, detail="你尚未创建或加入任何队伍")
    if team.captain_user_id != user.id:
        raise HTTPException(status_code=403, detail="仅队长可以重置邀请码")
    code = await rotate_team_invite(session, team)
    await session.commit()
    return {"ok": True, "invite_code": code}


@router.get("/teams/me/submissions")
async def list_my_team_submissions(
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    team_ctx = await get_user_team_context(session, user.id)
    if team_ctx is None:
        member_ids = [user.id]
        member_map = {user.id: user.handle}
    else:
        member_ids = [int(m["user_id"]) for m in team_ctx["members"]]
        member_map = {int(m["user_id"]): str(m["handle"]) for m in team_ctx["members"]}

    solve_rows = (
        await session.execute(
            select(Submission)
            .where(Submission.user_id.in_(member_ids))
            .order_by(desc(Submission.created_at))
            .limit(80)
        )
    ).scalars().all()
    author_rows = (
        await session.execute(
            select(TaskPackageSubmission)
            .where(TaskPackageSubmission.user_id.in_(member_ids))
            .order_by(desc(TaskPackageSubmission.created_at))
            .limit(50)
        )
    ).scalars().all()

    best_by_track: dict[str, float] = {}
    for s in solve_rows:
        if s.status == "VERIFIED":
            sc = round(float(s.public_reward or 0.0) * (100.0 if float(s.public_reward or 0.0) <= 1.0 else 1.0), 2)
            best_by_track[s.track] = max(best_by_track.get(s.track, 0.0), sc)

    return {
        "team": team_ctx,
        "best_by_track": best_by_track,
        "solve_submissions": [
            {
                "id": s.id,
                "user_id": s.user_id,
                "submitted_by": member_map.get(s.user_id, f"uid:{s.user_id}"),
                "track": s.track,
                "status": s.status,
                "eval_state": s.eval_state,
                "public_reward": s.public_reward,
                "model_name": s.model_name,
                "created_at": iso_beijing(s.created_at),
            }
            for s in solve_rows
        ],
        "author_submissions": [
            {
                "id": p.id,
                "user_id": p.user_id,
                "submitted_by": member_map.get(p.user_id, f"uid:{p.user_id}"),
                "title": p.title,
                "task_slug": p.task_slug,
                "target_track": p.target_track,
                "status": p.status,
                "score": None if _is_pending_review(p.review_json) else p.score,
                "grade": "待复核" if _is_pending_review(p.review_json) else p.grade,
                "passed": False if _is_pending_review(p.review_json) else p.passed,
                "pending_review": _is_pending_review(p.review_json),
                "created_at": iso_beijing(p.created_at),
            }
            for p in author_rows
        ],
    }


@router.get("/overview/funnel")
async def overview_funnel(session: AsyncSession = Depends(get_session)) -> dict[str, Any]:
    targets = (await session.execute(select(ToiTarget))).scalars().all()
    slots = (await session.execute(select(ObservatorySlot))).scalars().all()
    challenges = (await session.execute(select(PeerChallenge))).scalars().all()

    by_status: dict[str, int] = {}
    for t in targets:
        by_status[t.status] = by_status.get(t.status, 0) + 1

    return {
        "macro_tess_total": 5322,
        "auto_screened_10pct": 538,
        "longtail_complex_pool": 3840,
        "gaia_dr4_new_clues": 146,
        "lamost_dr11_covered": 821,
        "exofop_zero_spec_in_lamost": 282,
        "xinglong_weekly_stars": len({s.toi_id for s in slots}),
        "xinglong_weekly_windows": len(slots),
        "batch_status_breakdown": by_status,
        "open_challenges_count": sum(1 for c in challenges if c.verdict_status == "PENDING"),
        "upheld_challenges_count": sum(1 for c in challenges if c.verdict_status == "UPHELD"),
    }


@router.get("/tasks")
async def list_tasks(session: AsyncSession = Depends(get_session)) -> list[dict[str, Any]]:
    rows = (await session.execute(select(Task).where(Task.is_active == True))).scalars().all()  # noqa: E712
    official_tracks = await get_active_official_tasks_public_map(session)
    out: list[dict[str, Any]] = []
    for r in rows:
        item = {
            "id": r.id,
            "slug": r.slug,
            "title": r.title,
            "harbor_config": r.harbor_toml_json,
            "data_version_sha256": r.data_version_sha256,
        }
        if r.slug == "astro-triage-bench-v3":
            item["official_tracks"] = official_tracks
        out.append(item)
    return out


_GAIA_TOI_WEAK_BASELINE_SCRIPT = '''"""Minimal weak baseline template for gaia-toi-vetting-v1 (Gate A / Gate B).

Demonstrates the exact CLI (--input-dir / --output-dir) and verdict.json schema
without revealing any reference oracle logic.
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path


def main() -> None:
    parser = argparse.ArgumentParser(description="Minimal weak baseline for gaia-toi-vetting-v1")
    parser.add_argument("--input-dir", type=Path, required=True)
    parser.add_argument("--output-dir", type=Path, required=True)
    args = parser.parse_args()

    catalog_path = args.input_dir / "targets.json"
    targets = json.loads(catalog_path.read_text(encoding="utf-8")) if catalog_path.is_file() else []
    items = []
    for row in targets:
        items.append(
            {
                "target_id": str(row.get("target_id", "")),
                "gaia_dr4_source_id": str(row.get("gaia_dr4_source_id", "")),
                "verdict": "INCONCLUSIVE",
                "confidence": 0.5,
                "fp_reason": None,
                "lamost_delta_rv_kms": None,
                "evidence_summary": "minimal weak baseline placeholder",
            }
        )
    args.output_dir.mkdir(parents=True, exist_ok=True)
    (args.output_dir / "verdict.json").write_text(
        json.dumps({"algorithm_name": "weak-baseline-template", "items": items}, indent=2, ensure_ascii=False),
        encoding="utf-8",
    )


if __name__ == "__main__":
    main()
'''

_BENCH_V3_WEAK_BASELINE_SCRIPT = '''"""Minimal weak baseline template for astro-triage-bench-v3 (Track A & Track B).

Demonstrates the exact two-stage CLI (--stage scout / --stage final),
--input-dir file layout, --followup-file schema, and JSON output contract.
Replace the naive scoring logic with your own scientific algorithm.
"""

from __future__ import annotations

import argparse
import csv
import json
from pathlib import Path


def _load_csv(path: Path) -> list[dict[str, str]]:
    if not path.is_file():
        return []
    with path.open(encoding="utf-8") as fh:
        return list(csv.DictReader(fh))


def main() -> None:
    parser = argparse.ArgumentParser(description="Weak baseline template for astro-triage-bench-v3")
    parser.add_argument("--input-dir", type=Path, required=True)
    parser.add_argument("--output-file", type=Path, required=True)
    parser.add_argument("--stage", choices=["scout", "final"], required=True)
    parser.add_argument("--budget-hours", type=float, default=4.0)
    parser.add_argument("--followup-file", type=Path, default=None)
    args = parser.parse_args()

    cfg = json.loads((args.input_dir / "observatory_constraints.json").read_text(encoding="utf-8"))
    is_track_a = cfg.get("track") == "A"
    top_k = int(cfg.get("top_k", 12 if is_track_a else 5))
    targets = _load_csv(args.input_dir / "targets.csv")
    # Track A also provides gaia_neighbors.csv & lightcurves/<target_id>.csv
    # Track B also provides astrometry/<target_id>.csv
    followup = (
        json.loads(args.followup_file.read_text(encoding="utf-8")).get("observations", {})
        if args.followup_file and args.followup_file.is_file()
        else {}
    )

    probs: dict[str, float] = {}
    costs: dict[str, float] = {}
    physics: dict[str, dict[str, float]] = {}

    for row in targets:
        if not int(row.get("feasible", 0)):
            continue
        tid = row["target_id"]
        costs[tid] = float(row.get("exposure_hours", 1.0) or 1.0)
        # Weak placeholder: constant 0.5 probability (slightly bumped if followup exists)
        probs[tid] = 0.55 if tid in followup else 0.50
        physics[tid] = {"radius_rearth": 10.0} if is_track_a else {"fm_msun": 1.0}

    result: dict[str, object] = {"algorithm_name": "weak-baseline-template"}
    if args.stage == "scout":
        # Request feasible targets in ascending exposure-cost order within budget
        ordered = sorted(costs, key=lambda k: costs[k])
        result["requested_targets"] = ordered[:top_k]
    else:
        ranking = sorted(probs, key=lambda k: (-probs[k], costs[k]))
        result["probabilities"] = probs
        result["ranked_targets"] = [
            {"target_id": tid, **physics[tid]} for tid in ranking[:top_k]
        ]

    args.output_file.parent.mkdir(parents=True, exist_ok=True)
    args.output_file.write_text(json.dumps(result, allow_nan=False), encoding="utf-8")


if __name__ == "__main__":
    main()
'''


@router.get("/tasks/gaia-toi-vetting-v1/starter-kit")
async def get_starter_kit() -> dict[str, Any]:
    return {
        "task_id": "gaia-toi-vetting-v1",
        "kind": "weak_baseline_template",
        "script": _GAIA_TOI_WEAK_BASELINE_SCRIPT,
        "notes": "Minimal weak baseline template demonstrating CLI & verdict.json contract (no oracle solution).",
    }


@router.get("/tasks/astro-triage-bench-v3/starter-kit")
async def get_bench_v3_starter_kit() -> dict[str, Any]:
    return {
        "task_id": "astro-triage-bench-v3",
        "kind": "weak_baseline_template",
        "script": _BENCH_V3_WEAK_BASELINE_SCRIPT,
        "tracks": list(BENCH_V3_TRACKS),
        "input_schema": {
            "common": ["observatory_constraints.json", "targets.csv"],
            "exoplanet-triage": {
                "files": ["gaia_neighbors.csv", "lightcurves/<target_id>.csv"],
                "targets_columns": [
                    "target_id", "crowdsap", "st_rad_rsun", "tmag",
                    "cand_period_hint_days", "cand_epoch_hint_bjd_shifted", "exposure_hours", "feasible",
                ],
                "physics_key": "radius_rearth",
            },
            "compact-object-triage": {
                "files": ["astrometry/<target_id>.csv"],
                "targets_columns": [
                    "target_id", "phot_g_mean_mag", "bp_rp", "parallax_mas",
                    "parallax_error_mas", "host_mass_msun", "period_hint_days", "exposure_hours", "feasible",
                ],
                "physics_key": "fm_msun",
            },
        },
        "notes": "Minimal weak baseline template demonstrating two-stage CLI & data contract (no reference solution).",
    }


@router.get("/tasks/{slug}/batches")
async def list_batches(slug: str, session: AsyncSession = Depends(get_session)) -> list[dict[str, Any]]:
    task = await session.scalar(select(Task).where(Task.slug == slug))
    if task is None:
        raise HTTPException(status_code=404, detail="Task not found")
    batches = (await session.execute(select(WeeklyBatch).where(WeeklyBatch.task_id == task.id))).scalars().all()
    return [
        {
            "id": b.id,
            "batch_code": b.batch_code,
            "title": b.title,
            "release_at": iso_beijing(b.release_at),
            "challenge_close_at": iso_beijing(b.challenge_close_at),
            "target_count": b.target_count,
        }
        for b in batches
    ]


@router.post("/batches/{batch_id}/claim")
async def claim_batch(
    batch_id: int,
    body: ClaimBatchRequest,
    user: User = Depends(require_connect_permission("competition:submit", required_scope="competition:submit")),
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    await require_user_agreement_confirmed(session, user)
    batch = await session.get(WeeklyBatch, batch_id)
    if batch is None:
        raise HTTPException(status_code=404, detail="Batch not found")

    if body.track == "gate_b" and not user.gate_a_certified:
        raise HTTPException(status_code=403, detail="Gate A certification required before claiming Gate B targets")

    targets = (await session.execute(select(ToiTarget).where(ToiTarget.batch_id == batch.id))).scalars().all()
    if body.track == "gate_a":
        selected = targets
    elif body.toi_ids:
        wanted = set(body.toi_ids)
        selected = [t for t in targets if t.toi_id in wanted]
    else:
        unclaimed = [t for t in targets if t.status == "UNCLAIMED"]
        selected = (unclaimed or targets)[: body.limit]

    return {
        "batch_id": batch.id,
        "batch_code": batch.batch_code,
        "track": body.track,
        "claimed_targets": [
            {
                "toi_id": t.toi_id,
                "gaia_dr4_source_id": t.gaia_dr4_source_id,
                "available_sources": t.available_sources,
                "lamost_n_nights": t.lamost_n_nights,
            }
            for t in selected
        ],
        "data_version_sha256": "1.0.0-demo",
    }


@router.get("/targets")
async def list_targets(
    status: str | None = None,
    session: AsyncSession = Depends(get_session),
) -> list[dict[str, Any]]:
    stmt = select(ToiTarget).order_by(desc(ToiTarget.is_demo_benchmark), ToiTarget.toi_id)
    if status:
        stmt = stmt.where(ToiTarget.status == status)
    rows = (await session.execute(stmt)).scalars().all()
    return [
        {
            "toi_id": r.toi_id,
            "gaia_dr4_source_id": r.gaia_dr4_source_id,
            "ra_deg": r.ra_deg,
            "dec_deg": r.dec_deg,
            "tess_period_days": r.tess_period_days,
            "tess_depth_ppm": r.tess_depth_ppm,
            "tmag": r.tmag,
            "gaia_gmag": r.gaia_gmag,
            "exofop_spec_count": r.exofop_spec_count,
            "lamost_n_nights": r.lamost_n_nights,
            "available_sources": r.available_sources,
            "is_demo_benchmark": r.is_demo_benchmark,
            "status": r.status,
        }
        for r in rows
    ]


@router.get("/targets/{toi_id}/dossier")
async def get_target_dossier(toi_id: str, session: AsyncSession = Depends(get_session)) -> dict[str, Any]:
    target = await session.get(ToiTarget, toi_id)
    if target is None:
        raise HTTPException(status_code=404, detail="TOI target not found")

    pub_dir = settings.dataset_dir / "public"
    lc_df = pd.read_parquet(pub_dir / "tess_lightcurves" / f"{toi_id}.parquet")
    epoch = np.round((lc_df["bjd_tdb"].to_numpy() - target.tess_t0_bjd) / target.tess_period_days).astype(int)
    phase = ((lc_df["bjd_tdb"].to_numpy() - target.tess_t0_bjd) / target.tess_period_days) - epoch
    lc_df = lc_df.assign(phase=phase, is_odd=(np.abs(epoch) % 2) == 1).sort_values("phase")

    odd_df = lc_df[lc_df["is_odd"]]
    even_df = lc_df[~lc_df["is_odd"]]
    ox, oy = lttb_downsample(odd_df["phase"].to_numpy(), odd_df["flux"].to_numpy(), threshold=300)
    ex, ey = lttb_downsample(even_df["phase"].to_numpy(), even_df["flux"].to_numpy(), threshold=300)

    gaia_df = pd.read_parquet(pub_dir / "gaia_dr4_astrometry_nss.parquet")
    gaia_row = gaia_df[gaia_df["toi_id"].astype(str) == toi_id]
    gaia_meta = gaia_row.iloc[0].to_dict() if not gaia_row.empty else {}
    if "nss_period_days" in gaia_meta and pd.isna(gaia_meta["nss_period_days"]):
        gaia_meta["nss_period_days"] = None
    if "rv_semi_amp_kms" in gaia_meta and pd.isna(gaia_meta["rv_semi_amp_kms"]):
        gaia_meta["rv_semi_amp_kms"] = None

    rv_df = pd.read_parquet(pub_dir / "gaia_dr4_rv_epochs.parquet")
    rv_sub = rv_df[rv_df["toi_id"].astype(str) == toi_id].copy()
    rv_sub["phase"] = (((rv_sub["mjd"] + 2400000.5 - target.tess_t0_bjd) / target.tess_period_days) % 1.0)
    rv_points = [
        {"mjd": float(r["mjd"]), "phase": round(float(r["phase"]), 4), "rv_kms": float(r["rv_kms"]), "rv_err_kms": float(r["rv_err_kms"])}
        for _, r in rv_sub.iterrows()
    ]

    nb_df = pd.read_parquet(pub_dir / "gaia_dr4_neighbors.parquet")
    nb_sub = nb_df[nb_df["toi_id"].astype(str) == toi_id]
    neighbors = [
        {
            "neighbor_gaia_id": str(r["neighbor_gaia_id"]),
            "sep_arcsec": float(r["sep_arcsec"]),
            "delta_gmag": float(r["delta_gmag"]),
        }
        for _, r in nb_sub.iterrows()
    ]

    lam_path = pub_dir / "lamost_dr11_epochs.parquet"
    lam_nights = []
    if lam_path.exists():
        lam_df = pd.read_parquet(lam_path)
        lam_sub = lam_df[lam_df["toi_id"].astype(str) == toi_id]
        for _, r in lam_sub.iterrows():
            phase_l = ((float(r["mjd"]) + 2400000.5 - target.tess_t0_bjd) / target.tess_period_days) % 1.0
            lam_nights.append(
                {
                    "obsid": str(r["obsid"]),
                    "mjd": float(r["mjd"]),
                    "phase": round(phase_l, 4),
                    "rv_kms": float(r["rv_kms"]),
                    "rv_err_kms": float(r["rv_err_kms"]),
                    "snr": float(r["snr"]),
                    "quality_flag": str(r["quality_flag"]),
                }
            )

    all_subs = (await session.execute(select(Submission).order_by(desc(Submission.created_at)))).scalars().all()
    subs = [s for s in all_subs if toi_id in (s.target_ids_json or [])]

    slots = (await session.execute(select(ObservatorySlot).where(ObservatorySlot.toi_id == toi_id))).scalars().all()

    return {
        "target": {
            "toi_id": target.toi_id,
            "gaia_dr4_source_id": target.gaia_dr4_source_id,
            "ra_deg": target.ra_deg,
            "dec_deg": target.dec_deg,
            "tess_period_days": target.tess_period_days,
            "tess_t0_bjd": target.tess_t0_bjd,
            "tess_depth_ppm": target.tess_depth_ppm,
            "tmag": target.tmag,
            "gaia_gmag": target.gaia_gmag,
            "exofop_spec_count": target.exofop_spec_count,
            "lamost_n_nights": target.lamost_n_nights,
            "available_sources": target.available_sources,
            "is_demo_benchmark": target.is_demo_benchmark,
            "status": target.status,
        },
        "tess_folded": {
            "odd": [[round(float(px), 4), round(float(py), 6)] for px, py in zip(ox, oy)],
            "even": [[round(float(px), 4), round(float(py), 6)] for px, py in zip(ex, ey)],
        },
        "gaia_dr4": {
            "meta": gaia_meta,
            "rv_epochs": rv_points,
            "neighbors": neighbors,
        },
        "lamost_nights": lam_nights,
        "submissions": [
            {
                "id": s.id,
                "user_id": s.user_id,
                "track": s.track,
                "submission_type": s.submission_type,
                "status": s.status,
                "public_reward": s.public_reward,
                "verdict_item": next((it for it in s.verdict_json.get("items", []) if it.get("target_id") == toi_id), None),
                "created_at": iso_beijing(s.created_at),
            }
            for s in subs
        ],
        "observatory_slots": [
            {
                "slot_id": sl.slot_id,
                "window_start_utc": sl.window_start_utc,
                "window_end_utc": sl.window_end_utc,
                "min_airmass": sl.min_airmass,
                "max_alt_deg": sl.max_alt_deg,
                "obs_status": sl.obs_status,
            }
            for sl in slots
        ],
    }


@router.get("/targets/{toi_id}/lamost/{obsid}")
async def get_lamost_spectrum(toi_id: str, obsid: str, session: AsyncSession = Depends(get_session)) -> dict[str, Any]:
    target = await session.get(ToiTarget, toi_id)
    if target is None:
        raise HTTPException(status_code=404, detail="TOI target not found")
    safe_obsid = Path(obsid).name
    spec_path = settings.dataset_dir / "public" / "lamost_dr11_spectra" / f"{safe_obsid}.parquet"
    if not spec_path.exists():
        raise HTTPException(status_code=404, detail="LAMOST spectrum not found")
    df = pd.read_parquet(spec_path)
    return {
        "toi_id": toi_id,
        "obsid": safe_obsid,
        "points": [
            [round(float(w), 2), round(float(fl), 4)]
            for w, fl in zip(df["wavelength_angstrom"], df["flux_norm"])
        ],
    }


def _diagnose_bench_v3_rejection(script_path: Path, track: str, report: dict[str, Any]) -> dict[str, Any]:
    """Produce safe, non-leaky diagnostics using ONLY syntax checks & public dev data."""
    import ast
    import subprocess
    import sys
    import tempfile

    for key in ("reason", "error", "detail", "message"):
        val = report.get(key)
        if isinstance(val, str) and val.strip():
            return {"source": "evaluator", "summary": val.strip()[:300]}

    try:
        src = script_path.read_text(encoding="utf-8", errors="replace")
    except Exception as exc:
        return {"source": "preflight", "summary": f"Failed to read script: {exc}"}

    try:
        tree = ast.parse(src)
    except SyntaxError as exc:
        return {"source": "preflight_ast", "summary": f"Python SyntaxError at line {exc.lineno}: {exc.msg}"}

    forbidden_mods = {"socket", "urllib", "requests", "httpx", "subprocess", "multiprocessing", "ctypes"}
    found_forbidden: list[str] = []
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            for alias in node.names:
                root = alias.name.split(".")[0]
                if root in forbidden_mods:
                    found_forbidden.append(root)
        elif isinstance(node, ast.ImportFrom) and node.module:
            root = node.module.split(".")[0]
            if root in forbidden_mods:
                found_forbidden.append(root)
    if found_forbidden:
        return {
            "source": "preflight_ast",
            "summary": f"Disallowed network/subprocess module import(s): {', '.join(sorted(set(found_forbidden)))}",
        }

    pub_dir = settings.bench_v3_dir / track / "environment" / "data"
    if not pub_dir.is_dir():
        return {
            "source": "preflight",
            "summary": "Rejected by blind verifier; check --stage scout/final CLI & JSON schema via GET /api/v1/tasks/astro-triage-bench-v3/starter-kit",
        }

    physics_key = "radius_rearth" if track == "exoplanet-triage" else "fm_msun"
    with tempfile.TemporaryDirectory(prefix="bench_v3_diag_") as tmp:
        scout_out = Path(tmp) / "scout.json"
        final_out = Path(tmp) / "final.json"
        env_empty = pub_dir / "example_empty.json"
        for stage, cmd, out_path in [
            (
                "scout",
                [sys.executable, "-I", "-B", str(script_path), "--stage", "scout", "--input-dir", str(pub_dir), "--budget-hours", "2.0", "--output-file", str(scout_out)],
                scout_out,
            ),
            (
                "final",
                [sys.executable, "-I", "-B", str(script_path), "--stage", "final", "--input-dir", str(pub_dir), "--followup-file", str(env_empty), "--output-file", str(final_out)],
                final_out,
            ),
        ]:
            try:
                proc = subprocess.run(cmd, capture_output=True, text=True, timeout=12, check=False)
            except subprocess.TimeoutExpired:
                return {"source": f"public_{stage}", "summary": f"Script timed out (>12s) during public {stage} dry-run"}
            if proc.returncode != 0:
                err_tail = (proc.stderr or proc.stdout or "").strip().splitlines()[-3:]
                return {
                    "source": f"public_{stage}",
                    "summary": f"Public {stage} exited with code {proc.returncode}: {' | '.join(err_tail)[:260]}",
                }
            if not out_path.is_file():
                return {"source": f"public_{stage}", "summary": f"Public {stage} did not write --output-file JSON"}
            try:
                data = json.loads(out_path.read_text(encoding="utf-8"))
            except Exception as exc:
                return {"source": f"public_{stage}", "summary": f"Public {stage} output is not valid JSON: {exc}"}
            if not isinstance(data, dict):
                return {"source": f"public_{stage}", "summary": f"Public {stage} JSON root must be an object"}
            if stage == "scout":
                if not isinstance(data.get("requested_targets"), list):
                    return {"source": "public_scout", "summary": "Missing or non-list 'requested_targets' in scout output JSON"}
            else:
                if not isinstance(data.get("probabilities"), dict):
                    return {"source": "public_final", "summary": "Missing or non-dict 'probabilities' in final output JSON"}
                rt = data.get("ranked_targets")
                if not isinstance(rt, list) or not rt:
                    return {"source": "public_final", "summary": "Missing or empty 'ranked_targets' list in final output JSON"}
                first = rt[0] if isinstance(rt[0], dict) else {}
                if "target_id" not in first or physics_key not in first:
                    return {
                        "source": "public_final",
                        "summary": f"ranked_targets items must contain 'target_id' and '{physics_key}' (got keys: {sorted(first.keys())})",
                    }
    return {
        "source": "evaluator",
        "summary": "Passed public dev smoke check but rejected on blind split (check NaN/Inf, missing feasible targets, runtime >110s, or sandbox policy)",
    }


async def _run_bench_v3_verification_job(session: AsyncSession, sub: Submission, user: User | None) -> None:
    """Evaluate an astro-triage-bench v3 two-stage predict.py in the real isolated sandbox."""
    script_path = Path(sub.script_uri)
    try:
        use_remote = settings.eval_backend == "remote" and bool(settings.eval_remote_url)
        report = await asyncio.to_thread(
            run_bench_v3_evaluation,
            script_path,
            sub.track,
            settings.bench_v3_dir,
            settings.bench_v3_timeout_sec,
            None,
            settings.eval_remote_url if use_remote else None,
            settings.eval_remote_token if use_remote else None,
        )
    except Exception as exc:
        sub.status = "FAILED"
        sub.eval_state = "EVAL_FAILED"
        sub.counts_toward_quota = False
        sub.zero_reason = f"Bench v3 evaluator runtime error: {type(exc).__name__}"
        await session.commit()
        return

    valid = report.get("gate_a") is True and report.get("gate_b") is True
    reward_val = float(report.get("reward", 0.0) or 0.0) if valid else 0.0
    rejected_status = str(report.get("status") or "rejected")
    diagnostics: dict[str, Any] | None = None
    if not valid:
        try:
            diagnostics = await asyncio.to_thread(_diagnose_bench_v3_rejection, script_path, sub.track, report)
        except Exception:
            diagnostics = None
    flags = [] if valid else [f"BENCH_V3_{rejected_status.upper()}"]
    atif_uri = f"atif/sub_{sub.id}_bench_v3.json"
    _store.save_bytes(atif_uri, json.dumps(report, ensure_ascii=False, indent=2).encode("utf-8"))

    session.add(
        VerificationRun(
            submission_id=sub.id,
            sandbox_mode="remote_seccomp_bench_v3" if (settings.eval_backend == "remote" and settings.eval_remote_url) else "seccomp_nobody_bench_v3",
            l0_passed=valid,
            l1_score=reward_val,
            l2_flags=flags,
            reward_json=report,
            atif_log_uri=atif_uri,
            duration_sec=float(report.get("seconds") or 0.0),
        )
    )
    verdict_payload: dict[str, Any] = {"bench_v3_report": report}
    if diagnostics:
        verdict_payload["diagnostics"] = diagnostics
    sub.verdict_json = verdict_payload
    sub.public_reward = reward_val
    if valid:
        sub.status = "VERIFIED"
        sub.eval_state = "SCORED"
        sub.zero_reason = None
    else:
        sub.status = "FAILED"
        sub.eval_state = "ZEROED"
        diag_msg = (diagnostics or {}).get("summary")
        sub.zero_reason = (
            f"Bench v3 verifier rejected submission ({rejected_status[:40]}): {diag_msg[:260]}"
            if diag_msg
            else f"Bench v3 verifier rejected submission ({rejected_status[:80]})"
        )
    await session.commit()


async def _run_verification_job(submission_id: int) -> None:
    async with db_session.AsyncSessionLocal() as session:
        sub = await session.get(Submission, submission_id)
        if sub is None:
            return
        sub.status = "RUNNING"
        sub.eval_state = "EVALUATING"
        await session.commit()

        user = await session.get(User, sub.user_id)
        script_path = Path(sub.script_uri)
        if sub.track in BENCH_V3_TRACKS:
            await _run_bench_v3_verification_job(session, sub, user)
            return
        track = SubmissionTrack(sub.track)
        try:
            # Plan C inline_script support: if public_predictions was omitted, run script on public split first
            verdict_obj = sub.verdict_json if isinstance(sub.verdict_json, dict) else {}
            if not verdict_obj.get("items") and script_path.exists():
                sb = RestrictedSubprocessSandbox()
                pub_res = await asyncio.to_thread(sb.run_reproduce, script_path, settings.dataset_dir / "public", 45)
                if not pub_res.success or not pub_res.verdict_data:
                    sub.status = "FAILED"
                    sub.eval_state = "ZEROED"
                    sub.zero_reason = f"Public sandbox execution failed: {(pub_res.stderr or 'no verdict.json')[:200]}"
                    await session.commit()
                    return
                verdict_obj = pub_res.verdict_data
                sub.verdict_json = verdict_obj
                sub.target_ids_json = [str(it.get("target_id")) for it in verdict_obj.get("items", [])]
                await session.commit()

            verdict_bytes = json.dumps(verdict_obj).encode("utf-8")
            expected_ids = None
            if track == SubmissionTrack.GATE_A:
                cat_df = pd.read_parquet(settings.dataset_dir / "public" / "toi_catalog_batch_01.parquet")
                expected_ids = [str(x) for x in cat_df["toi_id"].tolist()]

            report = await asyncio.to_thread(
                evaluate_submission,
                verdict_json_bytes=verdict_bytes,
                script_path=script_path,
                track=track,
                dataset_dir=settings.dataset_dir,
                expected_batch_ids=expected_ids,
                prefer_docker=settings.prefer_docker_sandbox,
            )
            sub.eval_state = "PROVISIONAL"
        except Exception as exc:
            sub.status = "FAILED"
            sub.eval_state = "EVAL_FAILED"
            sub.counts_toward_quota = False
            sub.zero_reason = f"Evaluator runtime error: {type(exc).__name__}"
            if user is not None and sub.stake_amount > 0:
                user.public_score += sub.stake_amount
            await session.commit()
            return

        atif_uri = f"atif/sub_{sub.id}.json"
        _store.save_bytes(atif_uri, report.model_dump_json(indent=2).encode("utf-8"))

        run = VerificationRun(
            submission_id=sub.id,
            sandbox_mode=report.sandbox_mode,
            l0_passed=bool(report.metrics.get("l0_repro_consistency", 0.0) >= 1.0),
            l1_score=float(report.reward),
            l2_flags=report.flags,
            reward_json=report.model_dump(),
            atif_log_uri=atif_uri,
            duration_sec=report.execution_time_sec,
        )
        session.add(run)

        sub.public_reward = report.reward
        if not report.passed:
            sub.status = "FAILED"
            sub.eval_state = "ZEROED"
            reason_parts = [f for f in (report.flags or []) if f]
            sub.zero_reason = ", ".join(reason_parts[:3]) if reason_parts else report.tier
            if user is not None and report.tier == "L2_HARD_CHEAT_VIOLATION":
                user.hidden_trust_alpha, user.hidden_trust_beta = HiddenTrustEngine.on_tracescore_flag(
                    user.hidden_trust_alpha, user.hidden_trust_beta, severity="high"
                )
        else:
            sub.eval_state = "SCORED"
            sub.zero_reason = None
            if track == SubmissionTrack.GATE_A:
                sub.status = "VERIFIED"
                if user is not None:
                    user.gate_a_certified = True
                    user.public_score += round(100.0 * report.reward, 1)
                    user.hidden_trust_alpha, user.hidden_trust_beta = HiddenTrustEngine.on_gate_a_result(
                        user.hidden_trust_alpha, user.hidden_trust_beta, report.reward, True
                    )
            else:
                sub.status = "CHALLENGE_WINDOW"
                if user is not None:
                    user.public_score += 50.0
                for tid in sub.target_ids_json:
                    t = await session.get(ToiTarget, tid)
                    if t is not None and t.status == "UNCLAIMED":
                        t.status = "CHALLENGE_WINDOW"
                # Check cross-team agreement if another primary submission exists
                if sub.submission_type == "CROSS_REPRO":
                    sub.status = "CROSS_CONFIRMED"
                    for tid in sub.target_ids_json:
                        t = await session.get(ToiTarget, tid)
                        if t is not None:
                            t.status = "CROSS_CONFIRMED"
                    if user is not None:
                        user.hidden_trust_alpha, user.hidden_trust_beta = HiddenTrustEngine.on_cross_repro_agreement(
                            user.hidden_trust_alpha, user.hidden_trust_beta, True
                        )

        if track == SubmissionTrack.GATE_A and (sub.model_name or sub.agent_harness):
            resolved_model = sub.model_name or "Unspecified Model"
            resolved_harness = sub.agent_harness or "Unspecified Harness"
            detail_payload = report.model_dump()
            detail_payload["detected_telemetry"] = {
                "model_name": resolved_model,
                "agent_harness": resolved_harness,
                "model_provider": sub.model_provider or infer_provider(resolved_model),
            }
            if sub.trace_attestation_json:
                detail_payload["trace_attestation"] = sub.trace_attestation_json
            session.add(
                ModelEvalRun(
                    user_id=sub.user_id,
                    suite_id=HARBOR_SUITE_ID,
                    task_id="t3-batch-vet-0001",
                    tier="T3",
                    model_name=resolved_model,
                    agent_harness=resolved_harness,
                    model_provider=infer_provider(resolved_model, sub.model_provider),
                    passed=bool(report.passed),
                    reward=float(report.reward),
                    score_100=round(float(report.reward) * 100.0, 2),
                    l1_class_f1=report.metrics.get("l1_class_f1"),
                    l1_trap_rejection_rate=report.metrics.get("l1_trap_rejection_rate"),
                    l1_rv_amp_mae_kms=report.metrics.get("l1_rv_amp_mae_kms"),
                    wall_time_sec=float(report.execution_time_sec),
                    is_reference_baseline=False,
                    eval_mode="gate_a_sandbox",
                    trust_tier=sub.trust_tier or "CLI-Inferred",
                    trace_attestation_json=sub.trace_attestation_json,
                    verifier_flags_json=report.flags,
                    reward_detail_json=detail_payload,
                    script_snippet=script_path.read_text(encoding="utf-8", errors="replace")[:4000] if script_path.exists() else None,
                )
            )
        await session.commit()


_LIGHT_TRACK_ALIASES = {
    # astro-triage-bench v3 canonical track IDs
    "exoplanet-triage": "exoplanet-triage",
    "compact-object-triage": "compact-object-triage",
    # legacy / UI aliases mapped to v3 tracks
    "xinglong-exoplanet-triage": "exoplanet-triage",
    "gaia-bh-triage": "compact-object-triage",
    # legacy single-stage competition remains available
    "gate_a": "gate_a",
    "astro-triage-bench-v2": "gate_a",
    "gate_b": "gate_b",
}


async def _handle_plan_c_json_submission(
    request: Request,
    user: User,
    session: AsyncSession,
) -> JSONResponse:
    raw_body = await request.body()
    if len(raw_body) > settings.light_submit_max_bytes:
        raise HTTPException(status_code=413, detail="Plan C submission exceeds 1 MB hard limit")
    try:
        payload = json.loads(raw_body.decode("utf-8"))
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Invalid JSON payload: {exc}") from exc
    if not isinstance(payload, dict):
        raise HTTPException(status_code=400, detail="Submission body must be a JSON object")

    raw_track = str(payload.get("track") or "exoplanet-triage").strip()
    internal_track = _LIGHT_TRACK_ALIASES.get(raw_track)
    if internal_track is None:
        raise HTTPException(
            status_code=400,
            detail=f"Unsupported track '{raw_track}'. Allowed: {sorted(_LIGHT_TRACK_ALIASES.keys())}",
        )
    is_v3 = internal_track in BENCH_V3_TRACKS
    competition = (
        "astro-triage-bench-v3"
        if is_v3
        else str(payload.get("competition") or "astro-triage-bench-v2").strip()[:64]
    )
    if internal_track == "gate_b" and not user.gate_a_certified:
        raise HTTPException(status_code=403, detail="Pass Gate A certification first")

    mode = str(payload.get("mode") or "inline_script").strip()
    if mode not in {"inline_script", "github_ref"}:
        raise HTTPException(status_code=400, detail="Unsupported mode; expected inline_script or github_ref")
    if is_v3 and mode == "github_ref":
        raise HTTPException(status_code=400, detail="github_ref is not supported for astro-triage-bench-v3; use inline_script predict.py")

    agent_meta = payload.get("agent_metadata") if isinstance(payload.get("agent_metadata"), dict) else {}
    model_name = str(agent_meta.get("model") or payload.get("model_name") or "").strip() or None
    agent_harness = str(agent_meta.get("framework") or payload.get("agent_harness") or "").strip() or None
    model_provider = str(agent_meta.get("provider") or payload.get("model_provider") or "").strip() or None

    task_slug = "astro-triage-bench-v3" if is_v3 else "gaia-toi-vetting-v1"
    task = await session.scalar(select(Task).where(Task.slug == task_slug))
    if task is None:
        raise HTTPException(status_code=404, detail="Task not found")

    if mode == "github_ref":
        repo = str(payload.get("repo") or "").strip()
        commit_sha = str(payload.get("commit_sha") or "").strip()
        entrypoint = str(payload.get("entrypoint") or "predict.py").strip()
        if not repo or "/" not in repo or len(commit_sha) < 7:
            raise HTTPException(status_code=400, detail="github_ref requires valid repo ('owner/repo') and commit_sha")
        content_sha = hashlib.sha256(f"{competition}\n{internal_track}\ngithub_ref:{repo}@{commit_sha}:{entrypoint}".encode("utf-8")).hexdigest()
        sub = Submission(
            task_id=task.id,
            batch_id=1,
            user_id=user.id,
            track=internal_track,
            submission_type="PRIMARY",
            model_name=model_name,
            agent_harness=agent_harness,
            model_provider=model_provider,
            target_ids_json=[],
            verdict_json={"github_ref": {"repo": repo, "commit_sha": commit_sha, "entrypoint": entrypoint}},
            script_uri=f"github://{repo}@{commit_sha}/{entrypoint}",
            stake_amount=0.0,
            status="QUEUED",
            eval_state="QUEUED",
            counts_toward_quota=True,
            trust_tier="GitHub-Ref-Queued",
            content_sha256=content_sha,
            competition=competition,
            submission_mode="github_ref",
            public_reward=0.0,
        )
        session.add(sub)
        await session.commit()
        await session.refresh(sub)
        return JSONResponse(
            status_code=202,
            content={
                "submission_id": sub.id,
                "status": "queued",
                "eval_state": sub.eval_state,
                "competition": competition,
                "track": internal_track,
                "mode": "github_ref",
                "content_sha256": content_sha,
                "deduplicated": False,
                "poll_url": f"/api/v1/submissions/{sub.id}",
            },
        )

    # Track 1: inline_script (<= 512 KB script + optional <= 512 KB public_predictions)
    script_content = payload.get("script_content")
    if not isinstance(script_content, str) or not script_content.strip():
        raise HTTPException(status_code=400, detail="script_content (UTF-8 Python source) is required")
    script_bytes = script_content.encode("utf-8")
    if len(script_bytes) > 512 * 1024:
        raise HTTPException(status_code=413, detail="script_content exceeds 512 KB limit")

    public_preds = payload.get("public_predictions")
    verdict_obj: dict[str, Any] = {}
    if public_preds is not None:
        if not isinstance(public_preds, dict):
            raise HTTPException(status_code=400, detail="public_predictions must be a JSON object")
        if len(json.dumps(public_preds).encode("utf-8")) > 512 * 1024:
            raise HTTPException(status_code=413, detail="public_predictions exceeds 512 KB limit")
        verdict_obj = public_preds

    content_sha = hashlib.sha256(f"{competition}\n{internal_track}\n{script_content}".encode("utf-8")).hexdigest()

    # Content-addressed deduplication: reuse prior scored submission for identical track + script
    existing = await session.scalar(
        select(Submission)
        .where(
            Submission.content_sha256 == content_sha,
            Submission.track == internal_track,
            Submission.status.in_(["VERIFIED", "FAILED", "CHALLENGE_WINDOW", "CROSS_CONFIRMED"]),
        )
        .order_by(desc(Submission.created_at))
        .limit(1)
    )
    if existing is not None:
        prev_run = await session.scalar(
            select(VerificationRun)
            .where(VerificationRun.submission_id == existing.id)
            .order_by(desc(VerificationRun.created_at))
            .limit(1)
        )
        if existing.user_id == user.id:
            return JSONResponse(
                status_code=202,
                content={
                    "submission_id": existing.id,
                    "status": existing.status.lower(),
                    "eval_state": existing.eval_state,
                    "competition": competition,
                    "track": internal_track,
                    "content_sha256": content_sha,
                    "deduplicated": True,
                    "public_reward": existing.public_reward,
                    "poll_url": f"/api/v1/submissions/{existing.id}",
                },
            )
        # Different user submitting identical script: record deduplicated submission reusing cached score
        dup_sub = Submission(
            task_id=task.id,
            batch_id=1,
            user_id=user.id,
            track=internal_track,
            submission_type="PRIMARY",
            model_name=model_name or existing.model_name,
            agent_harness=agent_harness or existing.agent_harness,
            model_provider=model_provider or existing.model_provider,
            target_ids_json=existing.target_ids_json,
            verdict_json=existing.verdict_json,
            script_uri=existing.script_uri,
            stake_amount=0.0,
            status=existing.status,
            eval_state=existing.eval_state,
            zero_reason=existing.zero_reason,
            counts_toward_quota=True,
            trust_tier="PlanC-Dedup-Cached",
            content_sha256=content_sha,
            competition=competition,
            submission_mode="inline_script",
            public_reward=existing.public_reward,
        )
        session.add(dup_sub)
        await session.flush()
        if prev_run is not None:
            session.add(
                VerificationRun(
                    submission_id=dup_sub.id,
                    sandbox_mode=f"{prev_run.sandbox_mode}:dedup",
                    l0_passed=prev_run.l0_passed,
                    l1_score=prev_run.l1_score,
                    l2_flags=prev_run.l2_flags,
                    reward_json=prev_run.reward_json,
                    atif_log_uri=prev_run.atif_log_uri,
                    duration_sec=0.0,
                )
            )
        if existing.status == "VERIFIED" and internal_track == "gate_a":
            user.gate_a_certified = True
            user.public_score += round(100.0 * float(existing.public_reward), 1)
        await session.commit()
        await session.refresh(dup_sub)
        return JSONResponse(
            status_code=202,
            content={
                "submission_id": dup_sub.id,
                "status": dup_sub.status.lower(),
                "eval_state": dup_sub.eval_state,
                "competition": competition,
                "track": internal_track,
                "content_sha256": content_sha,
                "deduplicated": True,
                "public_reward": dup_sub.public_reward,
                "poll_url": f"/api/v1/submissions/{dup_sub.id}",
            },
        )

    script_filename = Path(str(payload.get("script_filename") or "predict.py")).name
    if not script_filename.endswith(".py"):
        script_filename = "predict.py"
    script_rel = f"submissions/{user.id}_{secrets.token_hex(6)}_{script_filename}"
    saved_script = _store.save_bytes(script_rel, script_bytes)

    raw_trace = payload.get("trace_summary") if isinstance(payload.get("trace_summary"), dict) else None
    if raw_trace is not None and agent_meta.get("trace_sha256") and not raw_trace.get("trace_sha256"):
        raw_trace = {**raw_trace, "trace_sha256": agent_meta.get("trace_sha256")}

    telemetry = resolve_telemetry(
        request=request,
        explicit_model=model_name,
        explicit_harness=agent_harness,
        explicit_provider=model_provider,
        verdict_obj=verdict_obj if verdict_obj else None,
        script_text=script_content,
        trace_summary=raw_trace,
        eval_mode="bench_v3_sandbox" if is_v3 else "gate_a_sandbox",
    )

    sub = Submission(
        task_id=task.id,
        batch_id=1,
        user_id=user.id,
        track=internal_track,
        submission_type="PRIMARY",
        model_name=telemetry["model_name"],
        agent_harness=telemetry["agent_harness"],
        model_provider=telemetry["model_provider"],
        target_ids_json=[str(it.get("target_id")) for it in verdict_obj.get("items", [])] if verdict_obj else [],
        verdict_json=verdict_obj,
        script_uri=str(saved_script),
        stake_amount=0.0,
        status="QUEUED",
        eval_state="QUEUED",
        counts_toward_quota=True,
        trust_tier=telemetry["trust_tier"],
        trace_attestation_json=telemetry["trace_attestation"],
        content_sha256=content_sha,
        competition=competition,
        submission_mode="inline_script",
        public_reward=0.0,
    )
    session.add(sub)
    await session.commit()
    await session.refresh(sub)

    queue = request.app.state.task_queue
    await queue.enqueue(lambda sid=sub.id: _run_verification_job(sid))

    stream_tok = create_stream_token(user.id, sub.id, ttl_sec=120)
    return JSONResponse(
        status_code=202,
        content={
            "submission_id": sub.id,
            "status": "queued",
            "eval_state": sub.eval_state,
            "model_name": sub.model_name,
            "agent_harness": sub.agent_harness,
            "trust_tier": sub.trust_tier,
            "trace_score": int((sub.trace_attestation_json or {}).get("trace_score") or 0),
            "competition": competition,
            "track": internal_track,
            "content_sha256": content_sha,
            "deduplicated": False,
            "poll_url": f"/api/v1/submissions/{sub.id}",
            "stream_token": stream_tok,
        },
    )


@router.post("/submissions")
async def create_submission(
    request: Request,
    user: User = Depends(require_connect_permission("competition:submit", required_scope="competition:submit")),
    session: AsyncSession = Depends(get_session),
) -> Any:
    await require_user_agreement_confirmed(session, user)
    ctype = (request.headers.get("content-type") or "").lower()
    if "application/json" in ctype:
        return await _handle_plan_c_json_submission(request, user, session)

    form = await request.form()
    track = str(form.get("track") or "")
    batch_id = int(form.get("batch_id") or 1)
    submission_type = str(form.get("submission_type") or "PRIMARY")
    model_name = str(form.get("model_name")).strip() if form.get("model_name") else None
    agent_harness = str(form.get("agent_harness")).strip() if form.get("agent_harness") else None
    model_provider = str(form.get("model_provider")).strip() if form.get("model_provider") else None
    trace_summary = str(form.get("trace_summary")) if form.get("trace_summary") else None
    verdict_file = form.get("verdict_file")
    script_file = form.get("script_file")

    if track not in {"gate_a", "gate_b"}:
        raise HTTPException(status_code=400, detail="Invalid track")
    if track == "gate_b" and not user.gate_a_certified:
        raise HTTPException(status_code=403, detail="Pass Gate A certification first")
    if verdict_file is None or script_file is None or not hasattr(verdict_file, "read") or not hasattr(script_file, "read"):
        raise HTTPException(status_code=400, detail="Multipart submission requires verdict_file and script_file")

    verdict_bytes = await verdict_file.read()
    script_bytes = await script_file.read()
    if len(verdict_bytes) + len(script_bytes) > settings.max_upload_bytes:
        raise HTTPException(status_code=413, detail="Submission exceeds 10 MB limit")

    try:
        verdict_obj = json.loads(verdict_bytes.decode("utf-8"))
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Invalid verdict JSON: {exc}") from exc

    parsed_trace_summary: dict[str, Any] | None = None
    if trace_summary and trace_summary.strip():
        try:
            cand = json.loads(trace_summary)
            if isinstance(cand, dict):
                parsed_trace_summary = cand
        except Exception:
            parsed_trace_summary = None

    task = await session.scalar(select(Task).where(Task.slug == "gaia-toi-vetting-v1"))
    if task is None:
        raise HTTPException(status_code=404, detail="Task not found")

    target_ids = [str(it.get("target_id")) for it in verdict_obj.get("items", [])]
    stake = SUBMIT_STAKE if track == "gate_b" else 0.0
    if stake > 0 and user.public_score < stake:
        raise HTTPException(status_code=400, detail="Insufficient public score for Gate B stake")
    if stake > 0:
        user.public_score -= stake

    script_rel = f"submissions/{user.id}_{secrets.token_hex(6)}_reproduce.py"
    saved_script = _store.save_bytes(script_rel, script_bytes)
    content_sha = hashlib.sha256(f"{track}\n{script_bytes.decode('utf-8', errors='replace')}".encode("utf-8")).hexdigest()

    telemetry = resolve_telemetry(
        request=request,
        explicit_model=model_name,
        explicit_harness=agent_harness,
        explicit_provider=model_provider,
        verdict_obj=verdict_obj if isinstance(verdict_obj, dict) else None,
        script_text=script_bytes.decode("utf-8", errors="replace"),
        trace_summary=parsed_trace_summary,
        eval_mode="gate_a_sandbox",
    )
    resolved_model = telemetry["model_name"]
    resolved_harness = telemetry["agent_harness"]
    resolved_provider = telemetry["model_provider"]

    sub = Submission(
        task_id=task.id,
        batch_id=batch_id,
        user_id=user.id,
        track=track,
        submission_type=submission_type,
        model_name=resolved_model,
        agent_harness=resolved_harness,
        model_provider=resolved_provider,
        target_ids_json=target_ids,
        verdict_json=verdict_obj,
        script_uri=str(saved_script),
        stake_amount=stake,
        status="QUEUED",
        eval_state="QUEUED",
        counts_toward_quota=True,
        trust_tier=telemetry["trust_tier"],
        trace_attestation_json=telemetry["trace_attestation"],
        content_sha256=content_sha,
        competition="gaia-toi-vetting-v1",
        submission_mode="multipart",
        public_reward=0.0,
    )
    session.add(sub)
    await session.commit()
    await session.refresh(sub)

    queue = request.app.state.task_queue
    await queue.enqueue(lambda sid=sub.id: _run_verification_job(sid))

    stream_tok = create_stream_token(user.id, sub.id, ttl_sec=120)
    return {
        "submission_id": sub.id,
        "status": sub.status,
        "eval_state": sub.eval_state,
        "trust_tier": sub.trust_tier,
        "track": sub.track,
        "content_sha256": content_sha,
        "stream_token": stream_tok,
    }


@router.get("/submissions")
async def list_submissions(session: AsyncSession = Depends(get_session)) -> list[dict[str, Any]]:
    rows = (await session.execute(select(Submission).order_by(desc(Submission.created_at)).limit(40))).scalars().all()
    return [
        {
            "id": r.id,
            "user_id": r.user_id,
            "track": r.track,
            "submission_type": r.submission_type,
            "target_ids": r.target_ids_json,
            "status": r.status,
            "public_reward": r.public_reward,
            "created_at": iso_beijing(r.created_at),
        }
        for r in rows
    ]


@router.get("/submissions/{submission_id}")
async def get_submission(submission_id: int, session: AsyncSession = Depends(get_session)) -> dict[str, Any]:
    sub = await session.get(Submission, submission_id)
    if sub is None:
        raise HTTPException(status_code=404, detail="Submission not found")
    run = await session.scalar(
        select(VerificationRun).where(VerificationRun.submission_id == sub.id).order_by(desc(VerificationRun.created_at))
    )
    return {
        "id": sub.id,
        "user_id": sub.user_id,
        "track": sub.track,
        "competition": sub.competition,
        "submission_mode": sub.submission_mode,
        "content_sha256": sub.content_sha256,
        "submission_type": sub.submission_type,
        "target_ids": sub.target_ids_json,
        "status": sub.status,
        "eval_state": sub.eval_state,
        "zero_reason": sub.zero_reason,
        "public_reward": sub.public_reward,
        "verdict_json": sub.verdict_json,
        "verification": {
            "sandbox_mode": run.sandbox_mode,
            "l0_passed": run.l0_passed,
            "l1_score": run.l1_score,
            "l2_flags": run.l2_flags,
            "reward_json": run.reward_json,
            "duration_sec": run.duration_sec,
        }
        if run
        else None,
    }


@router.get("/submissions/{submission_id}/stream")
async def stream_submission(
    submission_id: int,
    user: User = Depends(get_stream_user),
) -> StreamingResponse:
    async def event_gen():
        for _ in range(90):
            async with db_session.AsyncSessionLocal() as session:
                sub = await session.get(Submission, submission_id)
                if sub is None:
                    yield f"data: {json.dumps({'error': 'not_found'})}\n\n"
                    return
                run = await session.scalar(
                    select(VerificationRun).where(VerificationRun.submission_id == sub.id).order_by(desc(VerificationRun.created_at))
                )
                score_delta = 0.0
                if sub.status == "VERIFIED" and sub.track == "gate_a":
                    score_delta = round(100.0 * float(sub.public_reward), 1)
                elif sub.status in {"CHALLENGE_WINDOW", "CROSS_CONFIRMED"} and sub.track == "gate_b":
                    score_delta = round(50.0 - float(sub.stake_amount), 1)
                elif sub.status == "FAILED" and sub.track == "gate_b":
                    score_delta = round(-float(sub.stake_amount), 1)
                payload = {
                    "submission_id": sub.id,
                    "track": sub.track,
                    "status": sub.status,
                    "stake_amount": sub.stake_amount,
                    "public_reward": sub.public_reward,
                    "score_delta": score_delta,
                    "verification": run.reward_json if run else None,
                }
                yield f"data: {json.dumps(payload, ensure_ascii=False)}\n\n"
                if sub.status not in {"QUEUED", "RUNNING"}:
                    return
            await asyncio.sleep(0.35)

    return StreamingResponse(event_gen(), media_type="text/event-stream")


@router.get("/challenges/open")
async def list_open_challenges(session: AsyncSession = Depends(get_session)) -> dict[str, Any]:
    subs = (
        await session.execute(
            select(Submission).where(Submission.status.in_(["CHALLENGE_WINDOW", "REFUTED", "CROSS_CONFIRMED"])).order_by(desc(Submission.created_at))
        )
    ).scalars().all()
    challenges = (await session.execute(select(PeerChallenge).order_by(desc(PeerChallenge.created_at)))).scalars().all()
    users = {u.id: u.display_name for u in (await session.execute(select(User))).scalars().all()}
    return {
        "candidates": [
            {
                "submission_id": s.id,
                "author": users.get(s.user_id, f"User#{s.user_id}"),
                "target_ids": s.target_ids_json,
                "status": s.status,
                "public_reward": s.public_reward,
                "stake_amount": s.stake_amount,
                "items": s.verdict_json.get("items", []),
                "created_at": iso_beijing(s.created_at),
            }
            for s in subs
        ],
        "challenges": [
            {
                "id": c.id,
                "target_submission_id": c.target_submission_id,
                "toi_id": c.toi_id,
                "challenger": users.get(c.challenger_id, f"User#{c.challenger_id}"),
                "cert_type": c.cert_type,
                "reason": c.reason,
                "verdict_status": c.verdict_status,
                "adjudication_reason": c.adjudication_reason,
                "rule_promoted": c.rule_promoted,
                "created_at": iso_beijing(c.created_at),
            }
            for c in challenges
        ],
    }


@router.post("/challenges")
async def submit_challenge(
    body: ChallengeCreateRequest,
    user: User = Depends(require_connect_permission("competition:challenge", required_scope="competition:submit")),
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    await require_user_agreement_confirmed(session, user)
    if not user.gate_a_certified:
        raise HTTPException(status_code=403, detail="Gate A certification required to launch peer challenge")
    target_sub = await session.get(Submission, body.target_submission_id)
    if target_sub is None:
        raise HTTPException(status_code=404, detail="Target submission not found")
    if target_sub.user_id == user.id:
        raise HTTPException(status_code=400, detail="Self-challenge on own submission is forbidden")
    if target_sub.status == "REFUTED":
        raise HTTPException(status_code=409, detail="Submission already refuted")
    if user.public_score < CHALLENGE_STAKE:
        raise HTTPException(status_code=400, detail="Insufficient score for challenge stake")

    matched_item = next((it for it in target_sub.verdict_json.get("items", []) if it.get("target_id") == body.toi_id), None)
    if matched_item is None:
        raise HTTPException(status_code=404, detail="TOI not present in target submission")

    try:
        cert = FalsificationCertificate(
            cert_type=CertType(body.cert_type),
            toi_id=body.toi_id,
            reason=body.reason,
            params=body.params,
        )
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Invalid falsification certificate: {exc}") from exc

    adj = adjudicate_certificate(
        cert,
        original_verdict=str(matched_item["verdict"]),
        dataset_dir=settings.dataset_dir,
        original_measurements=matched_item.get("measurements"),
    )
    author = await session.get(User, target_sub.user_id)
    target_obj = await session.get(ToiTarget, body.toi_id)

    # Apply negative-sum economics
    user.public_score += adj.challenger_delta
    user.skeptic_score += max(0.0, adj.challenger_delta)
    if author is not None:
        author.public_score = max(0.0, author.public_score + adj.submitter_delta)
        (author.hidden_trust_alpha, author.hidden_trust_beta), (user.hidden_trust_alpha, user.hidden_trust_beta) = (
            HiddenTrustEngine.on_peer_challenge_outcome(
                author.hidden_trust_alpha,
                author.hidden_trust_beta,
                user.hidden_trust_alpha,
                user.hidden_trust_beta,
                upheld=adj.upheld,
            )
        )

    if adj.upheld:
        target_sub.status = "REFUTED"
        if target_obj is not None:
            target_obj.status = "REFUTED"
        session.add(
            CreditLedger(
                toi_id=body.toi_id,
                user_id=user.id,
                contribution_role="SKEPTIC_HUNTER",
                weight=1.0,
                points_delta=adj.challenger_delta,
                evidence_hash=hashlib.sha256(f"{body.toi_id}:{cert.cert_type.value}".encode()).hexdigest()[:24],
                note=adj.reason,
            )
        )

    ch = PeerChallenge(
        target_submission_id=target_sub.id,
        toi_id=body.toi_id,
        challenger_id=user.id,
        cert_type=cert.cert_type.value,
        reason=body.reason,
        cert_params_json=body.params,
        stake_amount=CHALLENGE_STAKE,
        verdict_status="UPHELD" if adj.upheld else "REJECTED",
        adjudication_reason=adj.reason,
        rule_promoted=False,
    )
    session.add(ch)
    await session.commit()
    await session.refresh(ch)

    return {
        "challenge_id": ch.id,
        "upheld": adj.upheld,
        "verdict_status": ch.verdict_status,
        "adjudication_reason": adj.reason,
        "evidence_summary": adj.evidence_summary,
        "challenger_delta": adj.challenger_delta,
        "submitter_delta": adj.submitter_delta,
    }


@router.post("/challenges/{challenge_id}/promote-rule")
async def promote_challenge_rule(
    challenge_id: int,
    user: User = Depends(require_connect_permission("observatory:approve", local_roles={"expert", "admin"})),
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    ch = await session.get(PeerChallenge, challenge_id)
    if ch is None:
        raise HTTPException(status_code=404, detail="Challenge not found")
    if ch.verdict_status != "UPHELD":
        raise HTTPException(status_code=400, detail="Only upheld challenges can be promoted")
    ch.rule_promoted = True
    await session.commit()
    return {"challenge_id": ch.id, "rule_promoted": True}


@router.get("/observatory/xinglong/windows")
async def xinglong_windows(session: AsyncSession = Depends(get_session)) -> dict[str, Any]:
    slots = (await session.execute(select(ObservatorySlot).order_by(ObservatorySlot.window_start_utc))).scalars().all()
    targets = {t.toi_id: t.status for t in (await session.execute(select(ToiTarget))).scalars().all()}
    return {
        "observatory": "兴隆观测站 (2.16m / 施密特望远镜)",
        "unique_stars": len({s.toi_id for s in slots}),
        "total_windows": len(slots),
        "slots": [
            {
                "slot_id": s.slot_id,
                "toi_id": s.toi_id,
                "gaia_dr4_source_id": s.gaia_dr4_source_id,
                "target_status": targets.get(s.toi_id, "SCHEDULE_POOL"),
                "ra_deg": s.ra_deg,
                "dec_deg": s.dec_deg,
                "window_start_utc": s.window_start_utc,
                "window_end_utc": s.window_end_utc,
                "max_alt_deg": s.max_alt_deg,
                "min_airmass": s.min_airmass,
                "sun_alt_deg": s.sun_alt_deg,
                "transit_phase_hint": s.transit_phase_hint,
                "obs_status": s.obs_status,
                "followup_result": s.followup_result_json,
            }
            for s in slots
        ],
    }


@router.post("/observatory/approve/{toi_id}")
async def approve_observatory_slot(
    toi_id: str,
    user: User = Depends(require_connect_permission("observatory:approve", local_roles={"expert", "admin"})),
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    slot = await session.scalar(select(ObservatorySlot).where(ObservatorySlot.toi_id == toi_id))
    if slot is None:
        raise HTTPException(status_code=404, detail="No Xinglong slot found for TOI")
    dispatch_res = _xinglong.dispatch_observation(
        toi_id=toi_id,
        gaia_id=slot.gaia_dr4_source_id,
        slot_id=slot.slot_id,
        ra_deg=slot.ra_deg,
        dec_deg=slot.dec_deg,
    )
    slot.expert_approver_id = user.id
    slot.obs_status = "OBS_SCHEDULED"
    target = await session.get(ToiTarget, toi_id)
    if target is not None:
        target.status = "OBS_SCHEDULED"
    await session.commit()
    return dispatch_res


@router.post("/observatory/callback")
async def observatory_callback(
    body: ObservatoryCallbackRequest,
    user: User = Depends(require_connect_permission("observatory:approve", local_roles={"expert", "admin"})),
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    slot = await session.scalar(select(ObservatorySlot).where(ObservatorySlot.slot_id == body.slot_id))
    if slot is None:
        raise HTTPException(status_code=404, detail="Slot not found")
    slot.obs_status = "COMPLETED"
    slot.followup_result_json = {
        "confirmed_planet": body.confirmed_planet,
        "measured_rv_k_kms": body.measured_rv_k_kms,
        "notes": body.notes,
    }
    target = await session.get(ToiTarget, slot.toi_id)
    if target is not None:
        target.status = "VERIFIED_PHYSICAL"

    settled_points = 150.0 if body.confirmed_planet else 50.0
    beneficiary: str | None = None
    gate_b_subs = (
        await session.execute(
            select(Submission)
            .where(Submission.track == "gate_b", Submission.status.in_(["CHALLENGE_WINDOW", "CROSS_CONFIRMED", "EXPERT_APPROVED", "OBS_SCHEDULED", "VERIFIED_PHYSICAL"]))
            .order_by(desc(Submission.created_at))
        )
    ).scalars().all()
    matched_sub = next((s for s in gate_b_subs if slot.toi_id in (s.target_ids_json or [])), None)
    if matched_sub is not None:
        discoverer = await session.get(User, matched_sub.user_id)
        if discoverer is not None:
            discoverer.public_score += settled_points
            beneficiary = discoverer.display_name
            session.add(
                CreditLedger(
                    toi_id=slot.toi_id,
                    user_id=discoverer.id,
                    contribution_role="PHYSICAL_CONFIRMATION",
                    weight=1.0,
                    points_delta=settled_points,
                    evidence_hash=hashlib.sha256(f"{slot.slot_id}:{slot.toi_id}:obs".encode()).hexdigest()[:24],
                    note=f"兴隆观测站实拍回传（K={body.measured_rv_k_kms} km/s，{'确认行星候选' if body.confirmed_planet else '独立实测证伪'}）",
                )
            )
    await session.commit()
    return {
        "slot_id": slot.slot_id,
        "toi_id": slot.toi_id,
        "obs_status": slot.obs_status,
        "result": slot.followup_result_json,
        "settled_points": settled_points if beneficiary else 0.0,
        "beneficiary": beneficiary,
    }


@router.get("/leaderboard")
async def get_leaderboard(session: AsyncSession = Depends(get_session)) -> dict[str, Any]:
    users = (await session.execute(select(User).order_by(desc(User.public_score)))).scalars().all()
    skeptics = sorted(users, key=lambda u: u.skeptic_score, reverse=True)
    ledger = (await session.execute(select(CreditLedger).order_by(desc(CreditLedger.created_at)).limit(30))).scalars().all()
    user_map = {u.id: u for u in users}
    user_names = {u.id: u.display_name for u in users}
    team_by_user = await get_team_map_for_users(session)

    def _entity_key(uid: int) -> str:
        t = team_by_user.get(uid)
        if t and t["team_id"] > 0:
            return f"team:{t['team_id']}"
        return f"user:{uid}"

    all_ga_subs = (
        await session.execute(
            select(Submission)
            .where(Submission.track == "gate_a")
            .order_by(Submission.created_at, Submission.id)
        )
    ).scalars().all()

    all_ga_runs = (
        await session.execute(
            select(VerificationRun).where(VerificationRun.submission_id.in_([s.id for s in all_ga_subs]))
        )
    ).scalars().all() if all_ga_subs else []
    run_by_sub = {r.submission_id: r for r in all_ga_runs}

    # Build chronological frontier (Kept vs Discarded)
    frontier_points: list[dict[str, Any]] = []
    running_best = 0.0
    kept_count = 0
    for s in all_ga_subs:
        u = user_map.get(s.user_id)
        sc = round((float(s.public_reward) * 100.0 if float(s.public_reward) <= 1.0 else float(s.public_reward)), 2)
        kept = (s.status == "VERIFIED") and (sc >= running_best)
        if kept:
            running_best = max(running_best, sc)
            kept_count += 1
        frontier_points.append(
            {
                "id": s.id,
                "ts": iso_beijing(s.created_at),
                "author": u.display_name if u else f"User#{s.user_id}",
                "model_name": s.model_name,
                "agent_harness": s.agent_harness,
                "trust_tier": s.trust_tier or "CLI-Inferred",
                "score_100": sc,
                "running_best": round(running_best, 2),
                "kept": kept,
                "status": s.status,
                "eval_state": s.eval_state or ("SCORED" if s.status == "VERIFIED" else s.status),
                "zero_reason": s.zero_reason,
            }
        )

    best_ga_by_entity: dict[str, Submission] = {}
    ga_sub_count_by_entity: dict[str, int] = {}
    for s in all_ga_subs:
        ek = _entity_key(s.user_id)
        ga_sub_count_by_entity[ek] = ga_sub_count_by_entity.get(ek, 0) + 1
    for s in sorted(
        [x for x in all_ga_subs if x.status == "VERIFIED"],
        key=lambda x: (float(x.public_reward), x.created_at),
        reverse=True,
    ):
        ek = _entity_key(s.user_id)
        if ek not in best_ga_by_entity:
            best_ga_by_entity[ek] = s

    gate_a_board = []
    for ek, s in sorted(best_ga_by_entity.items(), key=lambda kv: kv[1].public_reward, reverse=True):
        uid = s.user_id
        u = user_map.get(uid)
        tinfo = team_by_user.get(uid)
        run = run_by_sub.get(s.id)
        metrics = (run.reward_json or {}).get("metrics", {}) if run else {}
        sc100 = round(float(s.public_reward) * 100.0, 2)
        pillars = compute_five_pillars(metrics, passed=(s.status == "VERIFIED"))
        team_name = tinfo["team_name"] if tinfo else None
        gate_a_board.append(
            {
                "user_id": uid,
                "handle": u.handle if u else f"user_{uid}",
                "submitted_by_handle": u.handle if u else f"user_{uid}",
                "display_name": team_name or (u.display_name if u else f"User#{uid}"),
                "team_id": tinfo["team_id"] if tinfo and tinfo["team_id"] > 0 else None,
                "team_name": team_name,
                "team_affiliation": tinfo["affiliation"] if tinfo else "",
                "team_member_count": int(tinfo["member_count"]) if tinfo else 1,
                "team_members": list(tinfo["member_handles"]) if tinfo else ([u.handle] if u else []),
                "team_submission_count": ga_sub_count_by_entity.get(ek, 1),
                "submission_id": s.id,
                "reward": round(float(s.public_reward), 4),
                "score_100": sc100,
                "delta_vs_baseline": round(sc100 - GATE_A_BASELINE_SCORE, 2),
                "pillars": pillars,
                "model_name": s.model_name,
                "agent_harness": s.agent_harness,
                "trust_tier": s.trust_tier or "CLI-Inferred",
                "trace_score": int((s.trace_attestation_json or {}).get("trace_score") or 0),
                "sandbox_mode": run.sandbox_mode if run else "restricted_subprocess",
                "duration_sec": round(float(run.duration_sec), 2) if run else 0.0,
                "l1_class_f1": round(float(metrics.get("l1_class_f1", 0.0)), 4),
                "l1_trap_rejection_rate": round(float(metrics.get("l1_trap_rejection_rate", 0.0)), 4),
                "l1_rv_amp_mae_kms": round(float(metrics.get("l1_rv_amp_mae_kms", 0.0)), 3),
                "created_at": iso_beijing(s.created_at),
            }
        )

    all_submissions = []
    for s in sorted(all_ga_subs, key=lambda x: (x.created_at, x.id), reverse=True)[:40]:
        u = user_map.get(s.user_id)
        run = run_by_sub.get(s.id)
        metrics = (run.reward_json or {}).get("metrics", {}) if run else {}
        sc100 = round(float(s.public_reward) * 100.0, 2)
        all_submissions.append(
            {
                "submission_id": s.id,
                "author": u.display_name if u else f"User#{s.user_id}",
                "handle": u.handle if u else f"user_{s.user_id}",
                "status": s.status,
                "eval_state": s.eval_state or ("SCORED" if s.status == "VERIFIED" else s.status),
                "zero_reason": s.zero_reason,
                "counts_toward_quota": bool(s.counts_toward_quota),
                "score_100": sc100,
                "pillars": compute_five_pillars(metrics, passed=(s.status == "VERIFIED")),
                "model_name": s.model_name,
                "agent_harness": s.agent_harness,
                "trust_tier": s.trust_tier or "CLI-Inferred",
                "trace_score": int((s.trace_attestation_json or {}).get("trace_score") or 0),
                "sandbox_mode": run.sandbox_mode if run else "pending",
                "duration_sec": round(float(run.duration_sec), 2) if run else 0.0,
                "created_at": iso_beijing(s.created_at),
            }
        )

    # astro-triage-bench v3 two-stage tracks (exoplanet-triage / compact-object-triage)
    all_v3_subs = (
        await session.execute(
            select(Submission)
            .where(Submission.track.in_(list(BENCH_V3_TRACKS)))
            .order_by(Submission.created_at, Submission.id)
        )
    ).scalars().all()
    all_v3_runs = (
        await session.execute(
            select(VerificationRun)
            .where(VerificationRun.submission_id.in_([s.id for s in all_v3_subs]))
            .order_by(VerificationRun.created_at, VerificationRun.id)
        )
    ).scalars().all() if all_v3_subs else []
    v3_run_by_sub = {r.submission_id: r for r in all_v3_runs}

    def _bench_entry(
        s: Submission,
        run: VerificationRun | None,
        *,
        include_pillars: bool = False,
        team_sub_count: int | None = None,
    ) -> dict[str, Any]:
        u = user_map.get(s.user_id)
        tinfo = team_by_user.get(s.user_id)
        team_name = tinfo["team_name"] if tinfo else None
        rj = (run.reward_json or {}) if run else {}
        initial_obj = rj.get("initial") if isinstance(rj.get("initial"), dict) else {}
        final_obj = rj.get("final") if isinstance(rj.get("final"), dict) else {}
        reward_val = float(s.public_reward or 0.0)
        entry = {
            "user_id": s.user_id,
            "handle": u.handle if u else f"user_{s.user_id}",
            "submitted_by_handle": u.handle if u else f"user_{s.user_id}",
            "display_name": team_name or (u.display_name if u else f"User#{s.user_id}"),
            "author": team_name or (u.display_name if u else f"User#{s.user_id}"),
            "team_id": tinfo["team_id"] if tinfo and tinfo["team_id"] > 0 else None,
            "team_name": team_name,
            "team_affiliation": tinfo["affiliation"] if tinfo else "",
            "team_member_count": int(tinfo["member_count"]) if tinfo else 1,
            "team_members": list(tinfo["member_handles"]) if tinfo else ([u.handle] if u else []),
            **({"team_submission_count": team_sub_count} if team_sub_count is not None else {}),
            "submission_id": s.id,
            "track": s.track,
            "competition": s.competition or "astro-triage-bench-v3",
            "status": s.status,
            "eval_state": s.eval_state or ("SCORED" if s.status == "VERIFIED" else s.status),
            "zero_reason": s.zero_reason,
            "reward": round(reward_val, 4),
            "score_100": round(reward_val * 100.0 if reward_val <= 1.0 else reward_val, 2),
            "initial_reward": round(float(initial_obj.get("reward", 0.0) or 0.0), 4),
            "final_reward": round(float(final_obj.get("reward", 0.0) or 0.0), 4),
            "delta": round(float(rj.get("delta", 0.0) or 0.0), 4),
            "used_hours": rj.get("used_hours"),
            "rank_score": round(float(final_obj.get("rank", initial_obj.get("rank", 0.0)) or 0.0), 4),
            "physics_score": round(float(final_obj.get("phys", initial_obj.get("phys", 0.0)) or 0.0), 4),
            "calibration_score": round(float(final_obj.get("cal", initial_obj.get("cal", 0.0)) or 0.0), 4),
            "model_name": s.model_name,
            "agent_harness": s.agent_harness,
            "trust_tier": s.trust_tier or "CLI-Inferred",
            "trace_score": int((s.trace_attestation_json or {}).get("trace_score") or 0),
            "sandbox_mode": run.sandbox_mode if run else "pending",
            "duration_sec": round(float(run.duration_sec), 2) if run else 0.0,
            "created_at": iso_beijing(s.created_at),
        }
        if include_pillars:
            entry["pillars"] = {}
        return entry

    bench_tracks: dict[str, Any] = {}
    for tid in BENCH_V3_TRACKS:
        track_subs = [s for s in all_v3_subs if s.track == tid]
        best_by_entity: dict[str, Submission] = {}
        sub_count_by_entity: dict[str, int] = {}
        for s in track_subs:
            ek = _entity_key(s.user_id)
            sub_count_by_entity[ek] = sub_count_by_entity.get(ek, 0) + 1
        for s in sorted(
            [x for x in track_subs if x.status == "VERIFIED"],
            key=lambda x: (float(x.public_reward or 0.0), x.created_at, x.id),
            reverse=True,
        ):
            ek = _entity_key(s.user_id)
            if ek not in best_by_entity:
                best_by_entity[ek] = s
        board = []
        for ek, s in sorted(
            best_by_entity.items(),
            key=lambda kv: (float(kv[1].public_reward or 0.0), kv[1].created_at),
            reverse=True,
        ):
            entry = _bench_entry(s, v3_run_by_sub.get(s.id), team_sub_count=sub_count_by_entity.get(ek, 1))
            entry["rank"] = len(board) + 1
            board.append(entry)
        recent = [
            _bench_entry(s, v3_run_by_sub.get(s.id))
            for s in sorted(track_subs, key=lambda x: (x.created_at, x.id), reverse=True)[:50]
        ]
        meta = dict(BENCH_V3_TRACK_META[tid])
        meta.update(
            {
                "competition": "astro-triage-bench-v3",
                "total_submissions": len(track_subs),
                "scored_submissions": sum(1 for x in track_subs if x.status == "VERIFIED"),
                "best_score_100": board[0]["score_100"] if board else None,
                "leaderboard": board,
                "submissions": recent,
            }
        )
        bench_tracks[tid] = meta

    latest_ts = iso_beijing(max(
        [s.created_at for s in all_ga_subs] + [s.created_at for s in all_v3_subs],
        default=datetime.now(timezone.utc),
    ))
    revision = f"ga-{len(all_ga_subs)}-v3-{len(all_v3_subs)}-{latest_ts}"

    return {
        "updated_at": now_beijing_iso(),
        "revision": revision,
        "baseline_score": GATE_A_BASELINE_SCORE,
        "pillar_defs": PILLAR_DEFS,
        "frontier": {
            "total_runs": len(frontier_points),
            "kept_count": kept_count,
            "discarded_count": max(0, len(frontier_points) - kept_count),
            "baseline_score": GATE_A_BASELINE_SCORE,
            "current_best": round(running_best, 2),
            "points": frontier_points,
        },
        "bench_tracks": bench_tracks,
        "gate_a_board": gate_a_board,
        "all_submissions": all_submissions,
        "main_board": [to_public_user(u).model_dump() for u in users],
        "skeptic_board": [to_public_user(u).model_dump() for u in skeptics],
        "credit_ledger": [
            {
                "id": c.id,
                "toi_id": c.toi_id,
                "contributor": user_names.get(c.user_id, f"User#{c.user_id}"),
                "role": c.contribution_role,
                "weight": c.weight,
                "points_delta": c.points_delta,
                "evidence_hash": c.evidence_hash,
                "note": c.note,
                "created_at": iso_beijing(c.created_at),
            }
            for c in ledger
        ],
    }


@router.get("/model-benchmark")
async def get_model_benchmark(
    suite_id: str = HARBOR_SUITE_ID,
    include_baselines: bool = True,
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    runs = (await session.execute(select(ModelEvalRun).where(ModelEvalRun.suite_id == suite_id))).scalars().all()
    users = (await session.execute(select(User))).scalars().all()
    user_map = {u.id: u for u in users}
    unlabeled_subs = (
        await session.execute(
            select(Submission.id).where(
                Submission.track == "gate_a",
                Submission.model_name.is_(None),
                Submission.agent_harness.is_(None),
            )
        )
    ).scalars().all()
    return aggregate_model_benchmark(
        runs=runs,
        user_map=user_map,
        suite_id=suite_id,
        include_baselines=include_baselines,
        unlabeled_submission_count=len(unlabeled_subs),
    )


@router.get("/model-benchmark/runs/{run_id}")
async def get_model_eval_run_detail(
    run_id: int,
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    run = await session.get(ModelEvalRun, run_id)
    if run is None:
        raise HTTPException(status_code=404, detail="Model evaluation run not found")
    author_user = await session.get(User, run.user_id)
    return {
        "id": run.id,
        "suite_id": run.suite_id,
        "task_id": run.task_id,
        "tier": run.tier,
        "model_name": run.model_name,
        "agent_harness": run.agent_harness,
        "model_provider": infer_provider(run.model_name, run.model_provider),
        "passed": run.passed,
        "reward": round(float(run.reward), 4),
        "score_100": round(float(run.score_100), 2),
        "l1_class_f1": run.l1_class_f1,
        "l1_trap_rejection_rate": run.l1_trap_rejection_rate,
        "l1_rv_amp_mae_kms": run.l1_rv_amp_mae_kms,
        "wall_time_sec": round(float(run.wall_time_sec), 2),
        "token_usage": run.token_usage,
        "is_reference_baseline": run.is_reference_baseline,
        "eval_mode": run.eval_mode,
        "trust_tier": getattr(run, "trust_tier", None) or ("Verified-Container" if run.eval_mode in {"harbor_docker", "harbor_container"} else "CLI-Inferred"),
        "trace_attestation": getattr(run, "trace_attestation_json", None),
        "verifier_flags": run.verifier_flags_json or [],
        "reward_detail": run.reward_detail_json or {},
        "script_snippet": run.script_snippet,
        "author": author_user.display_name if author_user else f"User#{run.user_id}",
        "created_at": iso_beijing(run.created_at),
    }


@router.post("/model-benchmark/runs")
async def upload_model_eval_runs(
    body: ModelEvalBatchUploadRequest,
    request: Request,
    user: User = Depends(require_connect_permission("benchmark:upload", required_scope="competition:submit")),
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    await require_user_agreement_confirmed(session, user)
    telemetry = resolve_telemetry(
        request=request,
        explicit_model=body.model_name,
        explicit_harness=body.agent_harness,
        explicit_provider=body.model_provider,
        trace_summary=body.trace_summary,
        eval_mode=body.eval_mode,
    )
    resolved_model = telemetry["model_name"] or "Unspecified Model"
    resolved_harness = telemetry["agent_harness"] or "Astro CLI (Terminal)"
    provider = telemetry["model_provider"] or infer_provider(resolved_model, body.model_provider)

    created: list[ModelEvalRun] = []
    for item in body.runs:
        score_100 = round(float(item.score_100 if item.score_100 is not None else item.reward * 100.0), 2)
        tier = item.tier or TASK_TIER_MAP.get(item.task_id, "T2")
        detail = dict(item.reward_detail or {"reward": round(float(item.reward), 4), "passed": 1 if item.passed else 0})
        detail["detected_telemetry"] = {
            "model_name": resolved_model,
            "agent_harness": resolved_harness,
            "model_provider": provider,
            "detection_source": telemetry["detection_source"],
            "signals": telemetry["signals"],
        }
        detail["trace_attestation"] = telemetry["trace_attestation"]
        row = ModelEvalRun(
            user_id=user.id,
            suite_id=body.suite_id,
            task_id=item.task_id,
            tier=tier,
            model_name=resolved_model,
            agent_harness=resolved_harness,
            model_provider=provider,
            passed=bool(item.passed),
            reward=round(float(item.reward), 4),
            score_100=score_100,
            l1_class_f1=item.l1_class_f1,
            l1_trap_rejection_rate=item.l1_trap_rejection_rate,
            l1_rv_amp_mae_kms=item.l1_rv_amp_mae_kms,
            wall_time_sec=round(float(item.wall_time_sec), 2),
            token_usage=item.token_usage,
            is_reference_baseline=False,
            eval_mode=body.eval_mode,
            trust_tier=telemetry["trust_tier"],
            trace_attestation_json=telemetry["trace_attestation"],
            verifier_flags_json=item.verifier_flags,
            reward_detail_json=detail,
            script_snippet=item.script_snippet,
        )
        session.add(row)
        created.append(row)
    await session.commit()
    for r in created:
        await session.refresh(r)
    return {
        "created_ids": [r.id for r in created],
        "count": len(created),
        "detected_telemetry": telemetry,
    }

