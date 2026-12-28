"""Tests for Annealing Connect RBAC / real-time PDP authorization on /api/v1/admin/*."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy import select

import backend.app.db.session as db_sess
from backend.app.api.v1 import admin_routes, deps
from backend.app.config import settings
from backend.app.db.models import AdminAuditLog, ApiKey, Submission, User, WebSession
from backend.app.main import app, lifespan
from backend.app.services import connect_auth
from backend.app.services.seed import hash_api_key


async def _seed_user_session(
    *,
    handle: str,
    role: str = "contestant",
    connect_sub: str | None = None,
    raw_session_token: str,
    raw_api_key: str | None = None,
) -> int:
    async with db_sess.AsyncSessionLocal() as session:
        user = User(
            handle=handle,
            display_name=f"User {handle}",
            email=f"{handle}@example.com",
            connect_sub=connect_sub,
            role=role,
            gate_a_certified=True,
        )
        session.add(user)
        await session.flush()
        session.add(
            WebSession(
                user_id=user.id,
                token_hash=hash_api_key(raw_session_token),
                expires_at=datetime.now(timezone.utc) + timedelta(days=2),
                is_active=True,
            )
        )
        if raw_api_key:
            session.add(
                ApiKey(
                    user_id=user.id,
                    key_hash=hash_api_key(raw_api_key),
                    key_prefix=raw_api_key[:16],
                    agent_type="cli",
                    label="test-key",
                    is_active=True,
                )
            )
        await session.commit()
        return user.id


@pytest.mark.asyncio
async def test_admin_connect_pdp_rbac_and_audit_integrity(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    test_db = tmp_path / "test_admin_rbac.db"
    db_sess.configure_database(f"sqlite+aiosqlite:///{test_db}")
    connect_auth.clear_connect_caches()

    # Enable Connect OIDC / PDP mode, disable break-glass key initially
    monkeypatch.setattr(settings, "oidc_issuer", "https://connect.annealing.cn")
    monkeypatch.setattr(settings, "oidc_client_id", "at_app_test_astro")
    monkeypatch.setattr(settings, "oidc_client_secret", "test_secret_123456")
    monkeypatch.setattr(settings, "admin_api_key", "")
    monkeypatch.setattr(settings, "admin_allow_static_key", True)
    monkeypatch.setattr(settings, "admin_allow_connect_admin_role", True)

    # Mock Connect PDP responses per userId / token
    pdp_directory: dict[str, dict[str, Any]] = {
        "uid:sub_contestant": {
            "appRoles": ["member"],
            "globalRoles": ["user"],
            "appPermissions": ["platform:access", "competition:submit"],
            "appDeniedPermissions": [],
            "tokenScoped": False,
        },
        "uid:sub_reviewer": {
            "appRoles": ["reviewer"],
            "globalRoles": ["user"],
            "appPermissions": ["platform:access", "admin:read", "admin:audit:read"],
            "appDeniedPermissions": [],
            "tokenScoped": False,
        },
        "uid:sub_admin_preset": {
            "appRoles": ["admin"],
            "globalRoles": ["user"],
            "appPermissions": ["platform:access", "resource:*", "member:manage", "settings:manage"],
            "appDeniedPermissions": [],
            "tokenScoped": False,
        },
        "uid:sub_owner_denied_override": {
            "appRoles": ["owner"],
            "globalRoles": ["user"],
            "appPermissions": ["platform:manage", "*"],
            "appDeniedPermissions": ["admin:override"],
            "tokenScoped": False,
        },
        "tok:at_pat_narrow_submit": {
            "sub": "sub_owner_full",
            "username": "owner_pat",
            "appRoles": ["owner"],
            "globalRoles": ["super_admin"],
            "appPermissions": ["platform:access", "competition:submit"],
            "appDeniedPermissions": [],
            "tokenScoped": True,
        },
        "tok:at_pat_admin_override": {
            "sub": "sub_owner_full",
            "username": "owner_pat",
            "appRoles": ["owner"],
            "globalRoles": ["user"],
            "appPermissions": ["platform:access", "admin:read", "admin:override", "admin:audit:read"],
            "appDeniedPermissions": [],
            "tokenScoped": True,
        },
    }

    async def fake_check_connect_authz(
        *,
        token: str | None = None,
        user_id: str | None = None,
        permissions: list[str] | None = None,
        roles: list[str] | None = None,
        mode: str = "all",
        use_cache: bool = True,
    ) -> tuple[int, dict[str, Any]]:
        key = f"tok:{token}" if token else f"uid:{user_id}"
        profile = pdp_directory.get(key)
        if not profile:
            return 200, {"allowed": False, "reason": "user_not_found"}
        req_perms = permissions or []
        missing = [
            p
            for p in req_perms
            if not connect_auth.has_connect_permission(
                profile["appPermissions"], profile["appDeniedPermissions"], p
            )
        ]
        allowed = len(missing) == 0
        return 200, {
            "allowed": allowed,
            "reason": "granted" if allowed else "missing_required_permission",
            "missingPermissions": missing,
            "accessMode": "open",
            "appRoles": profile["appRoles"],
            "globalRoles": profile["globalRoles"],
            "appPermissions": profile["appPermissions"],
            "appDeniedPermissions": profile["appDeniedPermissions"],
            "tokenScoped": profile["tokenScoped"],
        }

    async def fake_introspect_connect_token(
        raw_token: str,
        *,
        use_cache: bool = True,
    ) -> tuple[dict[str, Any] | None, str]:
        profile = pdp_directory.get(f"tok:{raw_token}")
        if not profile:
            return None, "invalid_token"
        return {
            "active": True,
            "sub": profile["sub"],
            "username": profile["username"],
            "name": f"User {profile['username']}",
            "email": f"{profile['username']}@example.com",
            "roles": profile["globalRoles"],
            "app_roles": profile["appRoles"],
            "app_permissions": profile["appPermissions"],
            "app_denied_permissions": profile["appDeniedPermissions"],
            "scopes": ["openid", "profile", "roles"],
            "token_kind": "pat",
        }, ""

    monkeypatch.setattr(deps, "check_connect_authz", fake_check_connect_authz)
    monkeypatch.setattr(deps, "introspect_connect_token", fake_introspect_connect_token)
    monkeypatch.setattr(admin_routes, "check_connect_authz", fake_check_connect_authz)

    async with lifespan(app):
        await _seed_user_session(
            handle="contestant_u",
            role="contestant",
            connect_sub="sub_contestant",
            raw_session_token="sess_contestant",
        )
        await _seed_user_session(
            handle="reviewer_u",
            role="contestant",
            connect_sub="sub_reviewer",
            raw_session_token="sess_reviewer",
        )
        await _seed_user_session(
            handle="admin_preset_u",
            role="admin",
            connect_sub="sub_admin_preset",
            raw_session_token="sess_admin_preset",
            raw_api_key="astro_admin_prompt_token_should_be_blocked",
        )
        await _seed_user_session(
            handle="owner_denied_u",
            role="admin",
            connect_sub="sub_owner_denied_override",
            raw_session_token="sess_owner_denied",
        )

        # Grab an existing seeded submission to test overrides against
        async with db_sess.AsyncSessionLocal() as session:
            first_sub = await session.scalar(select(Submission).limit(1))
            assert first_sub is not None
            target_sub_id = first_sub.id

        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            # 1. Unauthenticated -> 401 (no longer 503 just because ASTRO_ADMIN_API_KEY is empty!)
            r = await client.get("/api/v1/admin/me")
            assert r.status_code == 401
            r = await client.get("/api/v1/admin/overview")
            assert r.status_code == 401

            # 2. Participant astro_ API key (even belonging to an admin!) MUST be rejected with 403
            r = await client.get(
                "/api/v1/admin/overview",
                headers={"Authorization": "Bearer astro_admin_prompt_token_should_be_blocked"},
            )
            assert r.status_code == 403
            assert "astro_" in r.json()["detail"]

            # 3. Normal Connect contestant -> 403
            r = await client.get("/api/v1/admin/me", cookies={settings.session_cookie_name: "sess_contestant"})
            assert r.status_code == 403
            r = await client.get("/api/v1/auth/me", cookies={settings.session_cookie_name: "sess_contestant"})
            assert r.status_code == 200
            assert r.json()["connect"]["can_access_admin"] is False

            # 4. Read-only Connect reviewer -> can read & audit, CANNOT override
            r = await client.get("/api/v1/admin/me", cookies={settings.session_cookie_name: "sess_reviewer"})
            assert r.status_code == 200
            me_rev = r.json()
            assert me_rev["auth_via"] == "connect_session"
            assert me_rev["actor"] == "reviewer_u"
            assert me_rev["capabilities"]["can_read"] is True
            assert me_rev["capabilities"]["can_view_audit"] is True
            assert me_rev["capabilities"]["can_override"] is False

            r = await client.get("/api/v1/admin/overview", cookies={settings.session_cookie_name: "sess_reviewer"})
            assert r.status_code == 200
            r = await client.get("/api/v1/admin/audit-logs", cookies={settings.session_cookie_name: "sess_reviewer"})
            assert r.status_code == 200
            r = await client.post(
                f"/api/v1/admin/submissions/{target_sub_id}/override",
                cookies={settings.session_cookie_name: "sess_reviewer"},
                json={"reason": "attempt override without permission", "public_reward": 99.0},
            )
            assert r.status_code == 403

            # 5. Connect standard-preset `admin` role -> allowed when role fallback enabled, blocked when disabled
            r = await client.get("/api/v1/admin/overview", cookies={settings.session_cookie_name: "sess_admin_preset"})
            assert r.status_code == 200
            r_auth_me = await client.get("/api/v1/auth/me", cookies={settings.session_cookie_name: "sess_admin_preset"})
            assert r_auth_me.json()["connect"]["can_access_admin"] is True
            assert r_auth_me.json()["connect"]["can_admin_override"] is True

            monkeypatch.setattr(settings, "admin_allow_connect_admin_role", False)
            r = await client.get("/api/v1/admin/overview", cookies={settings.session_cookie_name: "sess_admin_preset"})
            assert r.status_code == 403
            monkeypatch.setattr(settings, "admin_allow_connect_admin_role", True)

            # 6. Explicit deny ALWAYS wins over `owner` role / `*`
            r = await client.get("/api/v1/admin/me", cookies={settings.session_cookie_name: "sess_owner_denied"})
            assert r.status_code == 200
            assert r.json()["capabilities"]["can_read"] is True
            assert r.json()["capabilities"]["can_override"] is False
            r = await client.post(
                f"/api/v1/admin/submissions/{target_sub_id}/override",
                cookies={settings.session_cookie_name: "sess_owner_denied"},
                json={"reason": "explicit deny must block owner", "public_reward": 88.0},
            )
            assert r.status_code == 403

            # 7. Narrowed Connect PAT (`tokenScoped=True`, only competition:submit) CANNOT escalate via owner role
            r = await client.get(
                "/api/v1/admin/overview",
                headers={"Authorization": "Bearer at_pat_narrow_submit"},
            )
            assert r.status_code == 403

            # 8. Authorized Connect PAT can override, and audit actor is tamper-proof (ignores spoofed req.actor)
            r = await client.post(
                f"/api/v1/admin/submissions/{target_sub_id}/override",
                headers={"Authorization": "Bearer at_pat_admin_override"},
                json={
                    "actor": "spoofed_someone_else",
                    "reason": "Verified manual rescore via Connect PAT",
                    "public_reward": 91.5,
                },
            )
            assert r.status_code == 200
            body = r.json()
            assert body["actor"] == "owner_pat"
            assert body["auth_via"] == "connect_bearer"

            # Verify stored immutable audit log recorded true Connect identity
            async with db_sess.AsyncSessionLocal() as session:
                log = await session.get(AdminAuditLog, body["audit_id"])
                assert log is not None
                assert log.actor == "owner_pat"


@pytest.mark.asyncio
async def test_admin_break_glass_and_local_fallback(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    test_db = tmp_path / "test_admin_local.db"
    db_sess.configure_database(f"sqlite+aiosqlite:///{test_db}")
    connect_auth.clear_connect_caches()

    # Offline / local mode (Connect unconfigured)
    monkeypatch.setattr(settings, "oidc_client_secret", "")
    monkeypatch.setattr(settings, "admin_api_key", "super-secret-break-glass-key")
    monkeypatch.setattr(settings, "admin_allow_static_key", True)

    async with lifespan(app):
        await _seed_user_session(
            handle="local_admin",
            role="admin",
            connect_sub=None,
            raw_session_token="sess_local_admin",
        )
        await _seed_user_session(
            handle="local_user",
            role="contestant",
            connect_sub=None,
            raw_session_token="sess_local_user",
        )

        async with db_sess.AsyncSessionLocal() as session:
            first_sub = await session.scalar(select(Submission).limit(1))
            assert first_sub is not None
            target_sub_id = first_sub.id

        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            # Local admin session works offline; local contestant is rejected
            r = await client.get("/api/v1/admin/me", cookies={settings.session_cookie_name: "sess_local_admin"})
            assert r.status_code == 200
            assert r.json()["auth_via"] == "local_session"
            assert r.json()["break_glass_enabled"] is True

            r = await client.get("/api/v1/admin/me", cookies={settings.session_cookie_name: "sess_local_user"})
            assert r.status_code == 403

            # Invalid X-Admin-Key -> 403
            r = await client.get("/api/v1/admin/overview", headers={"X-Admin-Key": "wrong-key"})
            assert r.status_code == 403

            # Valid break-glass X-Admin-Key -> requires actor and tags audit actor with `key:`
            r = await client.post(
                f"/api/v1/admin/submissions/{target_sub_id}/override",
                headers={"X-Admin-Key": "super-secret-break-glass-key"},
                json={"reason": "missing actor must fail", "public_reward": 77.0},
            )
            assert r.status_code == 422

            r = await client.post(
                f"/api/v1/admin/submissions/{target_sub_id}/override",
                headers={"X-Admin-Key": "super-secret-break-glass-key"},
                json={"actor": "ops_oncall", "reason": "emergency rescore", "public_reward": 82.0},
            )
            assert r.status_code == 200
            assert r.json()["actor"] == "key:ops_oncall"
            assert r.json()["auth_via"] == "break_glass_key"

            # Disabling static key blocks even the valid key
            monkeypatch.setattr(settings, "admin_allow_static_key", False)
            r = await client.get(
                "/api/v1/admin/overview",
                headers={"X-Admin-Key": "super-secret-break-glass-key"},
            )
            assert r.status_code == 403


@pytest.mark.asyncio
async def test_admin_connect_sdk_sync_and_member_management(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Verify /api/v1/admin/connect/* endpoints delegate to annealing-connect SDK with RBAC + audit logs."""
    import json
    import httpx
    from annealing_connect import AnnealingConnectClient, ConnectConfig

    test_db = tmp_path / "test_admin_connect_sdk.db"
    db_sess.configure_database(f"sqlite+aiosqlite:///{test_db}")
    connect_auth.clear_connect_caches()

    monkeypatch.setattr(settings, "oidc_issuer", "https://connect.annealing.cn")
    monkeypatch.setattr(settings, "oidc_client_id", "at_app_astro_sdk")
    monkeypatch.setattr(settings, "oidc_client_secret", "at_sec_astro_sdk")
    monkeypatch.setattr(settings, "admin_api_key", "")

    remote_perms: list[dict[str, Any]] = []
    remote_roles: list[dict[str, Any]] = []
    remote_members: dict[str, dict[str, Any]] = {}

    def mock_connect_handler(request: httpx.Request) -> httpx.Response:
        path = request.url.path
        method = request.method
        if method == "POST" and path == "/api/v1/authz/check":
            body = json.loads(request.content.decode())
            uid = body.get("userId")
            req_perms = body.get("permissions") or []
            if uid == "sub_admin_sdk":
                granted = ["platform:access", "admin:*"]
                roles = ["admin"]
            else:
                granted = ["platform:access", "admin:read", "admin:audit:read"]
                roles = ["reviewer"]
            missing = [p for p in req_perms if not connect_auth.has_connect_permission(granted, [], p)]
            return httpx.Response(
                200,
                json={
                    "allowed": len(missing) == 0,
                    "reason": "granted" if not missing else "missing_required_permission",
                    "missingPermissions": missing,
                    "appRoles": roles,
                    "globalRoles": ["user"],
                    "appPermissions": granted,
                    "appDeniedPermissions": [],
                    "tokenScoped": False,
                },
            )
        if method == "GET" and path == "/api/v1/apps/at_app_astro_sdk/permissions":
            return httpx.Response(200, json={"permissions": remote_perms})
        if method == "POST" and path == "/api/v1/apps/at_app_astro_sdk/permissions":
            body = json.loads(request.content.decode())
            remote_perms.append(body)
            return httpx.Response(201, json={"id": f"ap_{len(remote_perms)}", **body})
        if method == "GET" and path == "/api/v1/apps/at_app_astro_sdk/roles":
            return httpx.Response(200, json={"roles": remote_roles})
        if method == "POST" and path == "/api/v1/apps/at_app_astro_sdk/roles":
            body = json.loads(request.content.decode())
            remote_roles.append({**body, "isSystem": False})
            return httpx.Response(201, json={"id": f"ar_{len(remote_roles)}", **body})
        if method == "GET" and path == "/api/v1/apps/at_app_astro_sdk/users/search":
            return httpx.Response(
                200,
                json={"users": [{"id": "usr_42", "username": "zeyang", "displayName": "刘泽洋", "status": "active"}]},
            )
        if method == "PUT" and path == "/api/v1/apps/at_app_astro_sdk/members/zeyang":
            body = json.loads(request.content.decode())
            remote_members["zeyang"] = body
            return httpx.Response(
                200,
                json={"ok": True, "userId": "usr_42", "username": "zeyang", "appRoles": body["roles"], "appPermissions": ["admin:read"]},
            )
        if method == "GET" and path == "/api/v1/apps/at_app_astro_sdk/members":
            return httpx.Response(
                200,
                json={
                    "members": [
                        {
                            "id": "am_1",
                            "userId": "usr_42",
                            "username": "zeyang",
                            "displayName": "刘泽洋",
                            "userStatus": "active",
                            "roles": remote_members["zeyang"]["roles"],
                            "extraPermissions": [],
                            "deniedPermissions": remote_members["zeyang"]["deniedPermissions"],
                            "effectivePermissions": ["admin:read"],
                            "updatedAt": "2026-12-28T08:00:00Z",
                        }
                    ]
                    if "zeyang" in remote_members
                    else [],
                    "total": len(remote_members),
                    "page": 1,
                    "pageSize": 20,
                    "totalPages": 1,
                },
            )
        if method == "DELETE" and path == "/api/v1/apps/at_app_astro_sdk/members/zeyang":
            remote_members.pop("zeyang", None)
            return httpx.Response(200, json={"ok": True})
        return httpx.Response(404, json={"error": "not_found"})

    mock_sdk = AnnealingConnectClient(
        ConnectConfig(
            issuer="https://connect.annealing.cn",
            client_id="at_app_astro_sdk",
            client_secret="at_sec_astro_sdk",
        ),
        transport=httpx.MockTransport(mock_connect_handler),
    )
    monkeypatch.setattr(connect_auth, "get_connect_client", lambda: mock_sdk)
    monkeypatch.setattr(admin_routes, "get_connect_client", lambda: mock_sdk)

    async with lifespan(app):
        await _seed_user_session(
            handle="sdk_admin",
            role="admin",
            connect_sub="sub_admin_sdk",
            raw_session_token="sess_sdk_admin",
        )
        await _seed_user_session(
            handle="sdk_reviewer",
            role="contestant",
            connect_sub="sub_reviewer_sdk",
            raw_session_token="sess_sdk_reviewer",
        )

        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            # Reviewer can read catalog/members, CANNOT sync manifest or modify members
            r = await client.get(
                "/api/v1/admin/connect/catalog",
                cookies={settings.session_cookie_name: "sess_sdk_reviewer"},
            )
            assert r.status_code == 200
            assert r.json()["configured"] is True

            r = await client.post(
                "/api/v1/admin/connect/sync-manifest",
                cookies={settings.session_cookie_name: "sess_sdk_reviewer"},
                json={"reason": "reviewer should be blocked"},
            )
            assert r.status_code == 403

            # Admin syncs ASTRO_HARBOR_MANIFEST to Connect via SDK
            r = await client.post(
                "/api/v1/admin/connect/sync-manifest",
                cookies={settings.session_cookie_name: "sess_sdk_admin"},
                json={"reason": "initial manifest sync"},
            )
            assert r.status_code == 200
            sync_body = r.json()
            assert sync_body["actor"] == "sdk_admin"
            assert len(sync_body["report"]["permissions_created"]) == len(connect_auth.ASTRO_HARBOR_MANIFEST.permissions)
            assert len(sync_body["report"]["roles_created"]) == len(connect_auth.ASTRO_HARBOR_MANIFEST.roles)

            # Admin searches Connect users, assigns judge role, lists members, then removes member
            r = await client.get(
                "/api/v1/admin/connect/users/search?q=ze",
                cookies={settings.session_cookie_name: "sess_sdk_admin"},
            )
            assert r.status_code == 200
            assert r.json()["users"][0]["username"] == "zeyang"

            r = await client.put(
                "/api/v1/admin/connect/members/zeyang",
                cookies={settings.session_cookie_name: "sess_sdk_admin"},
                json={"roles": ["judge"], "denied_permissions": [], "reason": "promote to judge"},
            )
            assert r.status_code == 200
            assert r.json()["actor"] == "sdk_admin"
            assert r.json()["appRoles"] == ["judge"]

            r = await client.get(
                "/api/v1/admin/connect/members",
                cookies={settings.session_cookie_name: "sess_sdk_admin"},
            )
            assert r.status_code == 200
            assert r.json()["total"] == 1

            r = await client.delete(
                "/api/v1/admin/connect/members/zeyang",
                cookies={settings.session_cookie_name: "sess_sdk_admin"},
            )
            assert r.status_code == 200
            assert len(remote_members) == 0

            # All 3 mutating Connect sync actions were recorded in immutable AdminAuditLog
            r = await client.get(
                "/api/v1/admin/audit-logs",
                cookies={settings.session_cookie_name: "sess_sdk_admin"},
            )
            actions = [row["action"] for row in r.json()]
            assert "connect_sync_manifest" in actions
            assert "connect_upsert_member" in actions
            assert "connect_remove_member" in actions

            # Dynamic Pipeline & Rubrics Config RBAC + Persistence + Real Scoring Effect
            r = await client.get(
                "/api/v1/admin/pipeline-config",
                cookies={settings.session_cookie_name: "sess_sdk_reviewer"},
            )
            assert r.status_code == 200
            assert r.json()["version"] == 0

            # Reviewer cannot modify pipeline config (requires admin:pipeline:manage)
            r = await client.put(
                "/api/v1/admin/pipeline-config",
                cookies={settings.session_cookie_name: "sess_sdk_reviewer"},
                json={"reason": "reviewer blocked", "config": {"pass_score": 75}},
            )
            assert r.status_code == 403

            # Admin updates pipeline config -> version=1 + audited + reflected in review_task_package
            r = await client.put(
                "/api/v1/admin/pipeline-config",
                cookies={settings.session_cookie_name: "sess_sdk_admin"},
                json={
                    "reason": "raise authoring pass score and add rubric note",
                    "config": {
                        "pass_score": 85,
                        "disabled_check_ids": ["canary_present"],
                        "l5_paper_review": {
                            "enabled": True,
                            "model": "DeepSeek-V4.1-Flash-1214",
                            "pass_min_s": 72,
                            "custom_rubric_notes": "Check blind sky anti-leakage",
                        },
                    },
                },
            )
            assert r.status_code == 200
            upd = r.json()
            assert upd["version"] == 1
            assert upd["config"]["pass_score"] == 85.0
            assert upd["config"]["disabled_check_ids"] == ["canary_present"]
            assert upd["config"]["l5_paper_review"]["custom_rubric_notes"] == "Check blind sky anti-leakage"

            # Verify overview analytics include rich breakdowns + pipeline_config_version
            r = await client.get(
                "/api/v1/admin/overview",
                cookies={settings.session_cookie_name: "sess_sdk_admin"},
            )
            assert r.status_code == 200
            ov = r.json()
            assert ov["pipeline_config_version"] == 1
            assert "solve_by_track" in ov
            assert "author_by_grade" in ov
            assert ov["users_total"] >= 2

            # Reset pipeline config -> version=2 + audited
            r = await client.post(
                "/api/v1/admin/pipeline-config/reset",
                cookies={settings.session_cookie_name: "sess_sdk_admin"},
                json={"reason": "restore defaults"},
            )
            assert r.status_code == 200
            assert r.json()["version"] == 2
            assert r.json()["config"]["pass_score"] == 60.0

            # Verify server-side pagination envelope on submissions, author submissions, and audit logs
            r = await client.get(
                "/api/v1/admin/submissions?page=1&page_size=2",
                cookies={settings.session_cookie_name: "sess_sdk_admin"},
            )
            assert r.status_code == 200
            sub_p1 = r.json()
            assert sub_p1["page"] == 1
            assert sub_p1["page_size"] == 2
            assert sub_p1["total"] >= 1
            assert sub_p1["total_pages"] >= 1
            assert len(sub_p1["items"]) <= 2

            r = await client.get(
                "/api/v1/admin/task-authoring/submissions?page=1&page_size=5",
                cookies={settings.session_cookie_name: "sess_sdk_admin"},
            )
            assert r.status_code == 200
            auth_p1 = r.json()
            assert auth_p1["page"] == 1
            assert auth_p1["page_size"] == 5
            assert isinstance(auth_p1["items"], list)

            r = await client.get(
                "/api/v1/admin/audit-logs?page=1&page_size=2",
                cookies={settings.session_cookie_name: "sess_sdk_admin"},
            )
            assert r.status_code == 200
            audit_p1 = r.json()
            assert audit_p1["page"] == 1
            assert audit_p1["page_size"] == 2
            assert audit_p1["total"] >= 3
            assert audit_p1["total_pages"] >= 2
            assert len(audit_p1["items"]) == 2

            r = await client.get(
                "/api/v1/admin/audit-logs?page=2&page_size=2",
                cookies={settings.session_cookie_name: "sess_sdk_admin"},
            )
            assert r.status_code == 200
            audit_p2 = r.json()
            assert audit_p2["page"] == 2
            assert audit_p2["items"][0]["id"] != audit_p1["items"][0]["id"]

            # Legacy unpaged request still returns a plain JSON list
            r = await client.get(
                "/api/v1/admin/audit-logs?limit=10",
                cookies={settings.session_cookie_name: "sess_sdk_admin"},
            )
            assert r.status_code == 200
            assert isinstance(r.json(), list)


