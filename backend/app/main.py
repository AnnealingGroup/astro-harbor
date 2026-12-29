"""FastAPI application entrypoint with lifespan DB initialization, WAL, queue recovery, and X-Request-ID."""

from __future__ import annotations

import asyncio
import re
import secrets
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import PlainTextResponse
from sqlalchemy import select

import backend.app.db.session as db_session
from backend.app.api.v1.authoring_routes import router as authoring_router
from backend.app.api.v1.authoring_routes import run_task_package_review
from backend.app.api.v1.admin_routes import admin_router
from backend.app.api.v1.review_routes import review_router
from backend.app.api.v1.routes import _run_verification_job, router as v1_router
from backend.app.config import settings
from backend.app.db.models import Submission, TaskPackageSubmission
from backend.app.services.protocol import build_llms_txt
from backend.app.services.queue import InProcessQueueBackend
from backend.app.services.review_governance import (
    daily_leaderboard_refresh_loop,
    ensure_default_rsi_rules,
)
from backend.app.services.seed import seed_initial_data

_REQ_ID_RE = re.compile(r"^[A-Za-z0-9_-]{4,64}$")


def _request_origin(request: Request) -> str:
    fwd_host = request.headers.get("x-forwarded-host") or ""
    fwd_proto = request.headers.get("x-forwarded-proto") or "https"
    if fwd_host:
        return f"{fwd_proto}://{fwd_host}"
    host = request.headers.get("host")
    if host:
        return f"{request.url.scheme}://{host}"
    return "https://astro.deltae.tech"


@asynccontextmanager
async def lifespan(app: FastAPI):
    await db_session.init_db()
    async with db_session.AsyncSessionLocal() as session:
        await seed_initial_data(session)
        await ensure_default_rsi_rules(session)
        await session.commit()
        stale_subs = (
            await session.execute(
                select(Submission.id).where(Submission.status.in_(["QUEUED", "RUNNING"]))
            )
        ).scalars().all()
        stale_packages = (
            await session.execute(
                select(TaskPackageSubmission.id).where(TaskPackageSubmission.status.in_(["QUEUED", "RUNNING"]))
            )
        ).scalars().all()
    queue = InProcessQueueBackend(max_workers=2)
    queue.ensure_started()
    app.state.task_queue = queue
    for sid in stale_subs:
        await queue.enqueue(lambda sub_id=sid: _run_verification_job(sub_id))
    for pid in stale_packages:
        await queue.enqueue(lambda pkg_id=pid: run_task_package_review(pkg_id))
    refresh_task = asyncio.create_task(daily_leaderboard_refresh_loop(db_session.AsyncSessionLocal))
    try:
        yield
    finally:
        refresh_task.cancel()
        try:
            await refresh_task
        except asyncio.CancelledError:
            pass
        await queue.shutdown()


OPENAPI_TAGS = [
    {"name": "admin", "description": "受控管理后台 API：提交审阅、人工复核、Pipeline 配置、官方两道题/私有 Pipeline/隐私协议版本发布与回滚、审计日志与权限管理。"},
    {"name": "authoring", "description": "出题赛道（Harbor 1.0 + L0–L5 科学评审）提交、查询与榜单接口。"},
]

app = FastAPI(
    title=f"{settings.app_name} · 后台评测服务 API",
    version="0.2.0",
    description=(
        "盖亚太空望远镜科学发现 AI 挑战赛后台评测服务 OpenAPI 文档。\n\n"
        "- **Base URL**：`https://astro.deltae.tech`\n"
        "- **参赛者鉴权**：`Authorization: Bearer <YOUR_API_KEY>`（PAT 或 `astro_` API Key）\n"
        "- **后台管理鉴权**：Connect 统一身份细粒度权限（`admin:read` / `admin:override` / `admin:pipeline:manage` / `admin:audit:read`）或运维应急 `X-Admin-Key`\n"
        "- **非公开资产发布管控**：`/api/v1/admin/official-tasks/*`、`/api/v1/admin/pipeline/*`、`/api/v1/admin/legal/*` 全量写入不可篡改 `admin_audit_logs`。"
    ),
    docs_url="/api/docs",
    redoc_url="/api/redoc",
    openapi_url="/api/openapi.json",
    openapi_tags=OPENAPI_TAGS,
    lifespan=lifespan,
)


@app.middleware("http")
async def attach_request_id(request: Request, call_next):
    incoming = request.headers.get("x-request-id", "").strip()
    req_id = incoming if _REQ_ID_RE.match(incoming) else f"req_{secrets.token_hex(6)}"
    request.state.request_id = req_id
    response = await call_next(request)
    response.headers["X-Request-ID"] = req_id
    return response


@app.get("/robots.txt", response_class=PlainTextResponse)
async def robots_txt(request: Request) -> str:
    origin = _request_origin(request)
    return (
        "User-agent: *\n"
        "Allow: /\n\n"
        f"# Agents: read {origin}/api/v1/llms.txt for the agent index, then {origin}/api/v1/protocol\n"
        f"# for the machine-readable contract and {origin}/api/v1/agent/work for open tasks.\n"
    )


@app.get("/llms.txt", response_class=PlainTextResponse)
async def root_llms_txt(request: Request) -> str:
    return build_llms_txt(_request_origin(request))


app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins_list,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)
app.include_router(v1_router)
app.include_router(admin_router)
app.include_router(authoring_router)
app.include_router(review_router)
