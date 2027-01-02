"""Core anti-regression tests for FastAPI startup, route contracts, and auth gates."""

from __future__ import annotations

from pathlib import Path
from typing import Any

import pytest
from httpx import ASGITransport, AsyncClient

from backend.app.db import session as db_session
from backend.app.main import app
from backend.app.services.seed import seed_initial_data

REQUIRED_ROUTES: dict[str, set[str]] = {
    "/api/v1/health": {"GET"},
    "/api/v1/auth/config": {"GET"},
    "/api/v1/auth/me": {"GET"},
    "/api/v1/auth/registration": {"GET", "POST"},
    "/api/v1/legal/documents": {"GET"},
    "/api/v1/leaderboard": {"GET"},
    "/api/v1/tasks": {"GET"},
    "/api/v1/submissions": {"GET", "POST"},
    "/api/v1/task-authoring/submissions": {"POST"},
    "/api/v1/task-authoring/leaderboard": {"GET"},
    "/api/v1/task-authoring/governance": {"GET"},
    "/api/v1/task-authoring/bank": {"GET"},
    "/api/v1/reviews/leaderboard": {"GET"},
    "/api/v1/admin/overview": {"GET"},
}


async def _init_isolated_db(tmp_path: Path, name: str) -> None:
    db_path = tmp_path / name
    db_session.configure_database(f"sqlite+aiosqlite:///{db_path}")
    await db_session.init_db()
    async with db_session.AsyncSessionLocal() as session:
        await seed_initial_data(session)
        await session.commit()


def test_core_routes_registered_in_openapi() -> None:
    schema = app.openapi()
    paths: dict[str, Any] = schema.get("paths", {})
    for route, expected_methods in REQUIRED_ROUTES.items():
        assert route in paths, f"Missing core route in OpenAPI schema: {route}"
        actual_methods = {m.upper() for m in paths[route].keys()}
        missing = expected_methods - actual_methods
        assert not missing, f"Route {route} missing methods: {sorted(missing)}"


@pytest.mark.asyncio
async def test_core_public_endpoints_and_auth_gates(tmp_path: Path) -> None:
    await _init_isolated_db(tmp_path, "test_core_public.db")
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://testserver") as client:
        health = await client.get("/api/v1/health")
        assert health.status_code == 200
        assert health.json().get("status") == "ok"

        for path in (
            "/api/v1/leaderboard",
            "/api/v1/task-authoring/leaderboard",
            "/api/v1/task-authoring/governance",
            "/api/v1/task-authoring/bank?limit=5",
            "/api/v1/reviews/leaderboard?limit=5",
            "/api/v1/tasks",
            "/api/v1/auth/config",
            "/api/v1/legal/documents",
        ):
            res = await client.get(path)
            assert res.status_code == 200, f"Expected 200 for {path}, got {res.status_code}: {res.text}"

        me_unauth = await client.get("/api/v1/auth/me")
        assert me_unauth.status_code == 401

        sub_unauth = await client.post(
            "/api/v1/submissions",
            json={"track": "exoplanet-triage", "mode": "inline_script", "script_content": "print(1)"},
        )
        assert sub_unauth.status_code == 401

        admin_unauth = await client.get("/api/v1/admin/overview")
        assert admin_unauth.status_code in (401, 403)
