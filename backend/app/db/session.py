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
        await conn.run_sync(Base.metadata.create_all)
        for stmt in (
            "ALTER TABLE users ADD COLUMN password_hash VARCHAR(256)",
            "ALTER TABLE users ADD COLUMN email VARCHAR(160)",
            "ALTER TABLE users ADD COLUMN password_changed_at DATETIME",
            "ALTER TABLE api_keys ADD COLUMN is_active BOOLEAN DEFAULT 1",
            "ALTER TABLE submissions ADD COLUMN model_name VARCHAR(96)",
            "ALTER TABLE submissions ADD COLUMN agent_harness VARCHAR(96)",
            "ALTER TABLE submissions ADD COLUMN model_provider VARCHAR(32)",
        ):
            try:
                await conn.execute(text(stmt))
            except Exception:
                pass


async def get_session() -> AsyncGenerator[AsyncSession, None]:
    async with AsyncSessionLocal() as session:
        yield session
