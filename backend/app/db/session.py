"""Async SQLAlchemy engine and session helpers."""

from __future__ import annotations

from collections.abc import AsyncGenerator

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from backend.app.config import settings
from backend.app.db.models import Base

engine = create_async_engine(settings.database_url, echo=False, future=True)
AsyncSessionLocal = async_sessionmaker(engine, expire_on_commit=False, class_=AsyncSession)


def configure_database(url: str) -> None:
    """Reconfigure engine and session factory (for isolated tests or dynamic DB URL)."""
    global engine, AsyncSessionLocal
    engine = create_async_engine(url, echo=False, future=True)
    AsyncSessionLocal = async_sessionmaker(engine, expire_on_commit=False, class_=AsyncSession)


async def init_db() -> None:
    async with engine.begin() as conn:
        if settings.database_url.startswith("sqlite"):
            try:
                await conn.execute(text("PRAGMA journal_mode=WAL"))
                await conn.execute(text("PRAGMA synchronous=NORMAL"))
            except Exception:
                pass
        await conn.run_sync(Base.metadata.create_all)
        for stmt in (
            "ALTER TABLE users ADD COLUMN password_hash VARCHAR(256)",
            "ALTER TABLE users ADD COLUMN email VARCHAR(160)",
            "ALTER TABLE users ADD COLUMN connect_sub VARCHAR(64)",
            "CREATE UNIQUE INDEX IF NOT EXISTS ix_users_connect_sub ON users (connect_sub)",
            "ALTER TABLE users ADD COLUMN password_changed_at DATETIME",
            "ALTER TABLE api_keys ADD COLUMN is_active BOOLEAN DEFAULT 1",
            "ALTER TABLE api_keys ADD COLUMN label VARCHAR(64)",
            "ALTER TABLE api_keys ADD COLUMN harness_hint VARCHAR(64)",
            "ALTER TABLE api_keys ADD COLUMN key_scope VARCHAR(24) DEFAULT 'participant'",
            "ALTER TABLE api_keys ADD COLUMN scopes_json JSON",
            "ALTER TABLE api_keys ADD COLUMN expires_at DATETIME",
            "ALTER TABLE api_keys ADD COLUMN last_used_at DATETIME",
            "ALTER TABLE api_keys ADD COLUMN revoked_at DATETIME",
            "ALTER TABLE submissions ADD COLUMN model_name VARCHAR(96)",
            "ALTER TABLE submissions ADD COLUMN agent_harness VARCHAR(96)",
            "ALTER TABLE submissions ADD COLUMN model_provider VARCHAR(32)",
            "ALTER TABLE submissions ADD COLUMN eval_state VARCHAR(32) DEFAULT 'QUEUED'",
            "ALTER TABLE submissions ADD COLUMN zero_reason VARCHAR(256)",
            "ALTER TABLE submissions ADD COLUMN counts_toward_quota BOOLEAN DEFAULT 1",
            "ALTER TABLE submissions ADD COLUMN trust_tier VARCHAR(32) DEFAULT 'CLI-Inferred'",
            "ALTER TABLE submissions ADD COLUMN trace_attestation_json JSON",
            "ALTER TABLE submissions ADD COLUMN content_sha256 VARCHAR(64)",
            "ALTER TABLE submissions ADD COLUMN competition VARCHAR(64)",
            "ALTER TABLE submissions ADD COLUMN submission_mode VARCHAR(32) DEFAULT 'multipart'",
            "ALTER TABLE model_eval_runs ADD COLUMN trust_tier VARCHAR(32) DEFAULT 'Verified-Container'",
            "ALTER TABLE model_eval_runs ADD COLUMN trace_attestation_json JSON",
            "ALTER TABLE task_package_submissions ADD COLUMN parent_submission_id INTEGER",
            "ALTER TABLE task_package_submissions ADD COLUMN version_tag VARCHAR(32) DEFAULT 'v1'",
            "ALTER TABLE task_package_submissions ADD COLUMN tags_json JSON DEFAULT '[]'",
            "ALTER TABLE task_package_submissions ADD COLUMN dedup_json JSON",
            "ALTER TABLE task_package_submissions ADD COLUMN checklist_feedback_json JSON DEFAULT '[]'",
            "ALTER TABLE task_package_submissions ADD COLUMN in_public_bank BOOLEAN DEFAULT 0",
            "ALTER TABLE task_package_submissions ADD COLUMN effective_submission BOOLEAN DEFAULT 1",
            "ALTER TABLE task_package_submissions ADD COLUMN score_penalty_total REAL DEFAULT 0.0",
        ):
            try:
                await conn.execute(text(stmt))
            except Exception:
                pass


async def get_session() -> AsyncGenerator[AsyncSession, None]:
    async with AsyncSessionLocal() as session:
        yield session
