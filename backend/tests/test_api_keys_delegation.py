"""Integration tests for multi-user personal & scoped Admin Delegated API keys."""

from __future__ import annotations

import os
import tempfile
import unittest
from datetime import timedelta

import httpx
from sqlalchemy import select

from backend.app.config import settings
import backend.app.db.session as db_session
from backend.app.db.models import AdminAuditLog, ApiKey, User, WebSession, utcnow
from backend.app.main import app
from backend.app.services.seed import hash_api_key


class TestApiKeysDelegation(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self) -> None:
        self._orig_db_url = settings.database_url
        self._orig_oidc_issuer = settings.oidc_issuer
        self._orig_oidc_client_id = settings.oidc_client_id
        self._orig_oidc_client_secret = settings.oidc_client_secret

        self._tmp = tempfile.TemporaryDirectory(prefix="astro_apikey_test_")
        db_path = os.path.join(self._tmp.name, "test.db")
        settings.database_url = f"sqlite+aiosqlite:///{db_path}"
        # Run in deterministic local auth mode for unit/integration isolation
        settings.oidc_issuer = ""
        settings.oidc_client_id = ""
        settings.oidc_client_secret = ""
        db_session.configure_database(settings.database_url)
        await db_session.init_db()

        async with db_session.AsyncSessionLocal() as s:
            self.alice = User(handle="alice_user", display_name="Alice", email="alice@example.com", role="contestant")
            self.bob = User(handle="bob_user", display_name="Bob", email="bob@example.com", role="contestant")
            self.admin1 = User(handle="admin_one", display_name="Admin One", email="admin1@example.com", role="admin")
            self.admin2 = User(handle="admin_two", display_name="Admin Two", email="admin2@example.com", role="admin")
            s.add_all([self.alice, self.bob, self.admin1, self.admin2])
            await s.flush()

            self.alice_sess_tok = "sess_alice_test_token_123"
            self.bob_sess_tok = "sess_bob_test_token_123"
            self.admin1_sess_tok = "sess_admin1_test_token_123"
            self.admin2_sess_tok = "sess_admin2_test_token_123"
            exp = utcnow() + timedelta(days=1)
            for u, tok in (
                (self.alice, self.alice_sess_tok),
                (self.bob, self.bob_sess_tok),
                (self.admin1, self.admin1_sess_tok),
                (self.admin2, self.admin2_sess_tok),
            ):
                s.add(WebSession(user_id=u.id, token_hash=hash_api_key(tok), expires_at=exp, is_active=True))
            await s.commit()

    async def asyncTearDown(self) -> None:
        await db_session.engine.dispose()
        settings.database_url = self._orig_db_url
        settings.oidc_issuer = self._orig_oidc_issuer
        settings.oidc_client_id = self._orig_oidc_client_id
        settings.oidc_client_secret = self._orig_oidc_client_secret
        db_session.configure_database(self._orig_db_url)
        self._tmp.cleanup()

    def _cookie_headers(self, tok: str) -> dict[str, str]:
        return {"Cookie": f"{settings.session_cookie_name}={tok}"}

    async def test_participant_key_lifecycle_headers_isolation_and_expiry(self) -> None:
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            # 1. Alice creates a named personal API key
            r = await client.post(
                "/api/v1/auth/keys",
                headers=self._cookie_headers(self.alice_sess_tok),
                json={"agent_type": "cli", "label": "Alice Laptop", "expires_in_days": 30},
            )
            self.assertEqual(r.status_code, 200, r.text)
            created = r.json()
            raw_key = created["api_key"]
            key_id = created["id"]
            self.assertTrue(raw_key.startswith("astro_"))
            self.assertEqual(created["key_scope"], "participant")
            self.assertIsNotNone(created["expires_at"])

            # 2. Delegated access works via Authorization: Bearer AND X-API-Key
            r_bearer = await client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {raw_key}"})
            self.assertEqual(r_bearer.status_code, 200, r_bearer.text)
            self.assertEqual(r_bearer.json()["handle"], "alice_user")

            r_xkey = await client.get("/api/v1/auth/me", headers={"X-API-Key": raw_key})
            self.assertEqual(r_xkey.status_code, 200, r_xkey.text)
            self.assertEqual(r_xkey.json()["handle"], "alice_user")

            # 3. Participant key CANNOT access Admin API (strict boundary)
            r_adm = await client.get("/api/v1/admin/me", headers={"Authorization": f"Bearer {raw_key}"})
            self.assertEqual(r_adm.status_code, 403, r_adm.text)

            # 4. Bob CANNOT see or revoke Alice\x27s key
            r_bob_list = await client.get("/api/v1/auth/keys", headers=self._cookie_headers(self.bob_sess_tok))
            self.assertEqual(r_bob_list.status_code, 200)
            self.assertEqual(r_bob_list.json(), [])

            r_bob_del = await client.delete(f"/api/v1/auth/keys/{key_id}", headers=self._cookie_headers(self.bob_sess_tok))
            self.assertEqual(r_bob_del.status_code, 404)

            # 5. Alice sees last_used_at populated
            r_alice_list = await client.get("/api/v1/auth/keys", headers=self._cookie_headers(self.alice_sess_tok))
            self.assertEqual(r_alice_list.status_code, 200)
            self.assertIsNotNone(r_alice_list.json()[0]["last_used_at"])

            # 6. Force expiry -> 401
            async with db_session.AsyncSessionLocal() as s:
                row = await s.get(ApiKey, key_id)
                row.expires_at = utcnow() - timedelta(minutes=5)
                await s.commit()
            r_exp = await client.get("/api/v1/auth/me", headers={"X-API-Key": raw_key})
            self.assertEqual(r_exp.status_code, 401)

            # Restore expiry and test revocation -> 401
            async with db_session.AsyncSessionLocal() as s:
                row = await s.get(ApiKey, key_id)
                row.expires_at = utcnow() + timedelta(days=10)
                await s.commit()
            r_rev = await client.delete(f"/api/v1/auth/keys/{key_id}", headers=self._cookie_headers(self.alice_sess_tok))
            self.assertEqual(r_rev.status_code, 200, r_rev.text)
            r_after_rev = await client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {raw_key}"})
            self.assertEqual(r_after_rev.status_code, 401)

    async def test_admin_delegated_key_scopes_audit_and_isolation(self) -> None:
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            # 1. Non-admin cannot create Admin API key
            r_non_adm = await client.post(
                "/api/v1/admin/keys",
                headers=self._cookie_headers(self.alice_sess_tok),
                json={"label": "Sneaky"},
            )
            self.assertEqual(r_non_adm.status_code, 403)

            # 2. Admin1 creates a read-only Admin API key
            r_create = await client.post(
                "/api/v1/admin/keys",
                headers=self._cookie_headers(self.admin1_sess_tok),
                json={"label": "ReadOnly CI", "scopes": ["admin:read"], "expires_in_days": 30},
            )
            self.assertEqual(r_create.status_code, 200, r_create.text)
            created = r_create.json()
            adm_key = created["api_key"]
            adm_key_id = created["id"]
            self.assertTrue(adm_key.startswith("astro_adm_"))
            self.assertEqual(created["scopes"], ["admin:read"])
            self.assertIsNotNone(created.get("audit_id"))

            # 3. Delegated access via Bearer and X-API-Key on /admin/me & /admin/overview
            r_me = await client.get("/api/v1/admin/me", headers={"Authorization": f"Bearer {adm_key}"})
            self.assertEqual(r_me.status_code, 200, r_me.text)
            me = r_me.json()
            self.assertEqual(me["auth_via"], "admin_api_key")
            self.assertIn("admin_one", me["actor"])
            self.assertTrue(me["capabilities"]["can_read"])
            self.assertFalse(me["capabilities"]["can_override"])
            self.assertFalse(me["capabilities"]["can_manage_pipeline"])

            r_ov = await client.get("/api/v1/admin/overview", headers={"X-API-Key": adm_key})
            self.assertEqual(r_ov.status_code, 200, r_ov.text)

            # 4. Read-only Admin key is blocked on pipeline manage & audit endpoints (403)
            r_audit = await client.get("/api/v1/admin/audit-logs", headers={"Authorization": f"Bearer {adm_key}"})
            self.assertEqual(r_audit.status_code, 403, r_audit.text)

            # 5. Admin key CANNOT mint another Admin key (403)
            r_mint = await client.post(
                "/api/v1/admin/keys",
                headers={"Authorization": f"Bearer {adm_key}"},
                json={"label": "Nested Key"},
            )
            self.assertEqual(r_mint.status_code, 403, r_mint.text)

            # 6. Admin2 CANNOT see or revoke Admin1\x27s key
            r_adm2_list = await client.get("/api/v1/admin/keys", headers=self._cookie_headers(self.admin2_sess_tok))
            self.assertEqual(r_adm2_list.status_code, 200)
            self.assertEqual(r_adm2_list.json()["items"], [])

            r_adm2_del = await client.delete(
                f"/api/v1/admin/keys/{adm_key_id}",
                headers=self._cookie_headers(self.admin2_sess_tok),
            )
            self.assertEqual(r_adm2_del.status_code, 404)

            # 7. Admin1 revokes key -> immediately rejected (401) & audit logged
            r_rev = await client.delete(
                f"/api/v1/admin/keys/{adm_key_id}",
                headers=self._cookie_headers(self.admin1_sess_tok),
            )
            self.assertEqual(r_rev.status_code, 200, r_rev.text)
            r_after = await client.get("/api/v1/admin/me", headers={"Authorization": f"Bearer {adm_key}"})
            self.assertEqual(r_after.status_code, 401)

            async with db_session.AsyncSessionLocal() as s:
                audits = (await s.execute(select(AdminAuditLog))).scalars().all()
                actions = [a.action for a in audits]
                self.assertIn("create_admin_api_key", actions)
                self.assertIn("revoke_admin_api_key", actions)


if __name__ == "__main__":
    unittest.main()
