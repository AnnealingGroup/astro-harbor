"""Tests for Admin Release Management APIs (official two tasks, private eval pipeline, and legal/privacy policy)."""

from __future__ import annotations

import asyncio
import tempfile
from pathlib import Path

from httpx import ASGITransport, AsyncClient

from backend.app.config import settings
from backend.app.db import session as db_session
from backend.app.db.models import ApiKey, Task, User
from backend.app.main import app
from backend.app.services import connect_auth
from backend.app.services.agreements import CURRENT_AGREEMENT_VERSION
from backend.app.services.seed import hash_api_key


async def _setup_env(tmp_dir: Path) -> tuple[str, str]:
    db_path = tmp_dir / "test_managed_releases.db"
    db_session.configure_database(f"sqlite+aiosqlite:///{db_path}")
    settings.artifacts_dir = tmp_dir / "artifacts"
    settings.oidc_client_secret = ""
    settings.admin_api_key = "test-break-glass-admin-key-xyz"
    settings.admin_allow_static_key = True
    connect_auth.clear_connect_caches()

    await db_session.init_db()
    async with db_session.AsyncSessionLocal() as session:
        session.add(
            Task(
                slug="astro-triage-bench-v3",
                title="Astro Triage Bench v3",
                harbor_toml_json={"competition": "astro-triage-bench-v3"},
                data_version_sha256="v3-test",
                is_active=True,
            )
        )
        user = User(
            handle="participant_01",
            display_name="Participant One",
            email="p1@example.com",
            role="contestant",
            gate_a_certified=True,
            public_score=500.0,
        )
        session.add(user)
        await session.flush()
        raw_key = "astro_participant_key_999888"
        session.add(
            ApiKey(
                user_id=user.id,
                key_hash=hash_api_key(raw_key),
                key_prefix=raw_key[:16],
                agent_type="cli",
                label="test-cli",
                is_active=True,
            )
        )
        await session.commit()
    return raw_key, "test-break-glass-admin-key-xyz"


async def run_all_checks() -> None:
    with tempfile.TemporaryDirectory(prefix="gaia_managed_rel_") as td:
        tmp_dir = Path(td)
        participant_key, admin_key = await _setup_env(tmp_dir)
        p_headers = {"Authorization": f"Bearer {participant_key}"}
        a_headers = {"X-Admin-Key": admin_key}

        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://testserver") as client:
            # 1. Strict authz boundary: unauthenticated -> 401; participant astro_ key -> 403
            r = await client.get("/api/v1/admin/official-tasks")
            assert r.status_code == 401, r.text
            r = await client.get("/api/v1/admin/official-tasks", headers=p_headers)
            assert r.status_code == 403, r.text
            r = await client.get("/api/v1/admin/pipeline/status", headers=p_headers)
            assert r.status_code == 403, r.text
            r = await client.get("/api/v1/admin/legal/releases", headers=p_headers)
            assert r.status_code == 403, r.text

            # 2. Official two tasks: list, draft, idempotency, conflict, private bundle, publish, rollback
            r = await client.get("/api/v1/admin/official-tasks", headers=a_headers)
            assert r.status_code == 200, r.text
            slugs = [item["slug"] for item in r.json()["items"]]
            assert slugs == ["exoplanet-triage", "compact-object-triage"], slugs

            # Unknown slug -> 404
            r = await client.get("/api/v1/admin/official-tasks/unknown-task", headers=a_headers)
            assert r.status_code == 404

            # Create draft v3.1.0 with private instruction & public title/top_k update
            draft_body = {
                "actor": "ops_tester",
                "reason": "Prepare v3.1.0 exoplanet task update",
                "version": "v3.1.0",
                "title": "Track A · Exoplanet Triage v3.1",
                "top_k": 15,
                "private_instruction_md": "TOP SECRET BLIND INSTRUCTION",
                "private_notes": "Internal calibration note",
                "release_notes": "Raise top_k to 15",
                "publish": False,
            }
            r = await client.post("/api/v1/admin/official-tasks/exoplanet-triage/releases", headers=a_headers, json=draft_body)
            assert r.status_code == 200, r.text
            assert r.json()["idempotent"] is False
            assert r.json()["release"]["status"] == "draft"
            assert r.json()["release"]["is_active"] is False

            # Idempotent repeat -> 200 with idempotent=True
            r = await client.post("/api/v1/admin/official-tasks/exoplanet-triage/releases", headers=a_headers, json=draft_body)
            assert r.status_code == 200, r.text
            assert r.json()["idempotent"] is True

            # Conflicting payload on same version -> 409
            conflict_body = {**draft_body, "top_k": 20}
            r = await client.post("/api/v1/admin/official-tasks/exoplanet-triage/releases", headers=a_headers, json=conflict_body)
            assert r.status_code == 409, r.text

            # Upload private bundle archive to v3.1.0
            r = await client.post(
                "/api/v1/admin/official-tasks/exoplanet-triage/releases/v3.1.0/bundle",
                headers=a_headers,
                data={"actor": "ops_tester", "reason": "Attach private bundle"},
                files={"bundle_file": ("exoplanet_v3.1.zip", b"PK\x05\x06" + b"\x00" * 18, "application/zip")},
            )
            assert r.status_code == 200, r.text
            assert r.json()["release"]["has_artifact"] is True

            # Public protocol should NOT reflect draft yet
            proto = (await client.get("/api/v1/protocol")).json()
            assert proto["tracks"]["exoplanet-triage"]["top_k"] == 12

            # Publish v3.1.0
            r = await client.post(
                "/api/v1/admin/official-tasks/exoplanet-triage/releases/v3.1.0/publish",
                headers=a_headers,
                json={"actor": "ops_tester", "reason": "Publish v3.1.0 to production"},
            )
            assert r.status_code == 200, r.text
            assert r.json()["release"]["is_active"] is True

            # Public protocol & /tasks now reflect public-safe fields, and NEVER leak private fields
            proto = (await client.get("/api/v1/protocol")).json()
            t_a = proto["tracks"]["exoplanet-triage"]
            assert t_a["top_k"] == 15
            assert t_a["active_version"] == "v3.1.0"
            assert "private_instruction_md" not in t_a
            assert "private_notes" not in t_a

            # Publish v3.2.0 directly, then rollback to v3.1.0
            r = await client.post(
                "/api/v1/admin/official-tasks/exoplanet-triage/releases",
                headers=a_headers,
                json={
                    "actor": "ops_tester",
                    "reason": "Publish v3.2.0",
                    "version": "v3.2.0",
                    "top_k": 18,
                    "publish": True,
                },
            )
            assert r.status_code == 200, r.text
            assert (await client.get("/api/v1/protocol")).json()["tracks"]["exoplanet-triage"]["top_k"] == 18

            r = await client.post(
                "/api/v1/admin/official-tasks/exoplanet-triage/rollback",
                headers=a_headers,
                json={"actor": "ops_tester", "reason": "Rollback to v3.1.0"},
            )
            assert r.status_code == 200, r.text
            assert r.json()["release"]["version"] == "v3.1.0"
            assert (await client.get("/api/v1/protocol")).json()["tracks"]["exoplanet-triage"]["top_k"] == 15

            # 3. Private eval pipeline releases & rollback
            r = await client.get("/api/v1/admin/pipeline/status", headers=a_headers)
            assert r.status_code == 200, r.text
            assert "runtime" in r.json() and "pipeline_config" in r.json()

            # Reject unsafe git_ref
            r = await client.post(
                "/api/v1/admin/pipeline/releases",
                headers=a_headers,
                json={
                    "actor": "ops_tester",
                    "reason": "Bad ref test",
                    "version": "v1.0.1",
                    "git_ref": "main; rm -rf /",
                    "publish": False,
                },
            )
            assert r.status_code == 422, r.text

            # Publish pipeline v1.1.0 (pass_score=72) then v1.2.0 (pass_score=80), then rollback -> 72
            r = await client.post(
                "/api/v1/admin/pipeline/releases",
                headers=a_headers,
                json={
                    "actor": "ops_tester",
                    "reason": "Release pipeline v1.1.0",
                    "version": "v1.1.0",
                    "git_ref": "main",
                    "rubrics_version": "astro-paper-review-v1.1",
                    "config": {"pass_score": 72.0},
                    "publish": True,
                },
            )
            assert r.status_code == 200, r.text
            cfg = (await client.get("/api/v1/admin/pipeline-config", headers=a_headers)).json()
            assert cfg["config"]["pass_score"] == 72.0

            r = await client.post(
                "/api/v1/admin/pipeline/releases",
                headers=a_headers,
                json={
                    "actor": "ops_tester",
                    "reason": "Release pipeline v1.2.0",
                    "version": "v1.2.0",
                    "git_ref": "v1.2.0",
                    "config": {"pass_score": 80.0},
                    "publish": True,
                },
            )
            assert r.status_code == 200, r.text
            cfg = (await client.get("/api/v1/admin/pipeline-config", headers=a_headers)).json()
            assert cfg["config"]["pass_score"] == 80.0

            r = await client.post(
                "/api/v1/admin/pipeline/rollback",
                headers=a_headers,
                json={"actor": "ops_tester", "reason": "Rollback pipeline to v1.1.0"},
            )
            assert r.status_code == 200, r.text
            assert r.json()["release"]["version"] == "v1.1.0"
            cfg = (await client.get("/api/v1/admin/pipeline-config", headers=a_headers)).json()
            assert cfg["config"]["pass_score"] == 72.0

            # 4. Privacy Policy & Terms of Service release + dynamic public consumption + consent gate
            docs_before = (await client.get("/api/v1/legal/documents")).json()
            assert docs_before["agreement_version"] == CURRENT_AGREEMENT_VERSION

            # Participant confirms v1
            r = await client.post(
                "/api/v1/auth/agreements",
                headers=p_headers,
                json={"accepted_terms_and_privacy": True},
            )
            assert r.status_code == 200, r.text
            assert (await client.get("/api/v1/auth/me", headers=p_headers)).json()["agreement"]["confirmed"] is True

            # Admin publishes new Privacy Policy v2
            r = await client.post(
                "/api/v1/admin/legal/releases",
                headers=a_headers,
                json={
                    "actor": "ops_tester",
                    "reason": "Publish formal Privacy Policy v2",
                    "version": "2026-12-30-v2",
                    "privacy": {
                        "title": "隐私政策（正式版）",
                        "updated_at": "2026-12-30",
                        "clauses": ["条款一：最小化收集与加密存储。", "条款二：隐私事务联系邮箱已更新。"],
                    },
                    "release_notes": "Formal privacy policy update",
                    "publish": True,
                },
            )
            assert r.status_code == 200, r.text

            # Public endpoints immediately reflect v2
            docs_v2 = (await client.get("/api/v1/legal/documents")).json()
            assert docs_v2["agreement_version"] == "2026-12-30-v2"
            assert docs_v2["privacy_version"] == "2026-12-30-v2"
            assert docs_v2["privacy"]["title"] == "隐私政策（正式版）"
            assert len(docs_v2["privacy"]["clauses"]) == 2
            # Terms inherited cleanly
            assert len(docs_v2["terms"]["clauses"]) >= 4

            auth_cfg = (await client.get("/api/v1/auth/config")).json()
            assert auth_cfg["agreement_policy"]["agreement_version"] == "2026-12-30-v2"

            # Participant who only confirmed v1 now sees confirmed=False and is gated on submit
            me_v2 = (await client.get("/api/v1/auth/me", headers=p_headers)).json()
            assert me_v2["agreement"]["confirmed"] is False
            assert me_v2["agreement"]["required_version"] == "2026-12-30-v2"

            sub_blocked = await client.post(
                "/api/v1/submissions",
                headers=p_headers,
                json={"track": "exoplanet-triage", "mode": "inline_script", "script_content": "print(1)"},
            )
            assert sub_blocked.status_code == 403
            assert sub_blocked.headers.get("X-Agreement-Version") == "2026-12-30-v2"

            # Participant confirms v2 -> confirmed=True again
            r = await client.post(
                "/api/v1/auth/agreements",
                headers=p_headers,
                json={"accepted_terms_and_privacy": True},
            )
            assert r.status_code == 200, r.text
            assert r.json()["agreement"]["confirmed"] is True
            assert r.json()["agreement"]["agreement_version"] == "2026-12-30-v2"

            # Publish v3 and rollback to v2
            r = await client.post(
                "/api/v1/admin/legal/releases",
                headers=a_headers,
                json={
                    "actor": "ops_tester",
                    "reason": "Publish v3",
                    "version": "2026-12-31-v3",
                    "privacy": {"title": "隐私政策（v3）", "clauses": ["v3 clause"]},
                    "publish": True,
                },
            )
            assert r.status_code == 200, r.text
            assert (await client.get("/api/v1/legal/documents")).json()["agreement_version"] == "2026-12-31-v3"

            r = await client.post(
                "/api/v1/admin/legal/rollback",
                headers=a_headers,
                json={"actor": "ops_tester", "reason": "Rollback legal to v2"},
            )
            assert r.status_code == 200, r.text
            assert r.json()["release"]["version"] == "2026-12-30-v2"
            assert (await client.get("/api/v1/legal/documents")).json()["agreement_version"] == "2026-12-30-v2"

            # Verify immutable audit logs captured all release actions
            logs = (await client.get("/api/v1/admin/audit-logs?limit=50", headers=a_headers)).json()
            actions = {entry["action"] for entry in logs}
            for expected in (
                "create_official_task_release",
                "upload_official_task_bundle",
                "publish_official_task_release",
                "rollback_official_task_release",
                "publish_pipeline_release",
                "rollback_pipeline_release",
                "publish_legal_release",
                "rollback_legal_release",
            ):
                assert expected in actions, f"Missing audit action {expected} in {actions}"


def test_managed_releases_end_to_end() -> None:
    asyncio.run(run_all_checks())


if __name__ == "__main__":
    test_managed_releases_end_to_end()
    print("ALL MANAGED RELEASES API TESTS PASSED")
