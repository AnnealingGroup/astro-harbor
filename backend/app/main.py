"""FastAPI application entrypoint with lifespan DB initialization and seed loading."""

from __future__ import annotations

from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

import backend.app.db.session as db_session
from backend.app.api.v1.routes import router as v1_router
from backend.app.config import settings
from backend.app.services.queue import InProcessQueueBackend
from backend.app.services.seed import seed_initial_data


@asynccontextmanager
async def lifespan(app: FastAPI):
    await db_session.init_db()
    async with db_session.AsyncSessionLocal() as session:
        await seed_initial_data(session)
    queue = InProcessQueueBackend(max_workers=2)
    queue.ensure_started()
    app.state.task_queue = queue
    try:
        yield
    finally:
        await queue.shutdown()


app = FastAPI(title=settings.app_name, version="0.1.0", lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins_list,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)
app.include_router(v1_router)
