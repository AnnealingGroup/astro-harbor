"""Tests for platform agreement consent persistence, OIDC consent carrier, and submission gate."""

from __future__ import annotations

import asyncio
from pathlib import Path

from httpx import ASGITransport, AsyncClient
from sqlalchemy import select

from backend.app.db import session as db_session
from backend.app.db.models import ApiKey, User, UserAgreementConsent
from backend.app.main import app
from backend.app.services.agreements import (
    CURRENT_AGREEMENT_VERSION,
    PLATFORM_OPERATOR,
    sign_oidc_consent_cookie,
    verify_oidc_consent_cookie,
)
from backend.app.services.seed import hash_api_key, seed_initial_data


async def _setup_test_db(tmp_path: Path) -> tuple[User, str]:
    db_path = tmp_path / "test_agreements.db"
    db_session.configure_database(f"sqlite+aiosqlite:///{db_path}")
    await db_session.init_db()
    async with db_session.AsyncSessionLocal() as session:
        await seed_initial_data(session)
        user = User(
            handle="existing_contestant_01",
            display_name="Existing Contestant",
            email="existing@example.com",
            role="contestant",
            gate_a_certified=True,
            public_score=500.0,
        )
        session.add(user)
        await session.flush()
        raw_key = "astro_test_existing_key_123456"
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
        await session.refresh(user)
        return user, raw_key


def test_oidc_consent_cookie_sign_and_verify() -> None:
    cookie = sign_oidc_consent_cookie(
        "state-abc",
        accepted_terms_and_privacy=True,
        major_outcome_auth_opt_in=True,
        agreement_version=CURRENT_AGREEMENT_VERSION,
    )
    parsed = verify_oidc_consent_cookie(cookie, "state-abc")
    assert parsed is not None
    assert parsed["accepted_terms_and_privacy"] is True
    assert parsed["major_outcome_auth_opt_in"] is True
    assert parsed["agreement_version"] == CURRENT_AGREEMENT_VERSION

    # Wrong state or tampered signature must fail
    assert verify_oidc_consent_cookie(cookie, "state-other") is None
    assert verify_oidc_consent_cookie(cookie + "x", "state-abc") is None


def test_agreement_enforcement_and_persistence(tmp_path: Path) -> None:
    async def _run() -> None:
        user, raw_key = await _setup_test_db(tmp_path)
        headers = {"Authorization": f"Bearer {raw_key}"}
        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://testserver") as client:
            # 1. Public legal documents & auth config
            cfg = await client.get("/api/v1/auth/config")
            assert cfg.status_code == 200
            policy = cfg.json()["agreement_policy"]
            assert policy["platform_operator"] == PLATFORM_OPERATOR
            assert policy["agreement_version"] == CURRENT_AGREEMENT_VERSION
            assert policy["major_outcome_notice"]["default_checked"] is False

            docs = await client.get("/api/v1/legal/documents")
            assert docs.status_code == 200
            assert docs.json()["platform_operator"] == PLATFORM_OPERATOR

            # 2. Existing account before confirmation -> auth/me reports unconfirmed
            me = await client.get("/api/v1/auth/me", headers=headers)
            assert me.status_code == 200
            assert me.json()["agreement"]["confirmed"] is False

            # 3. Unconfirmed user is blocked on solve submit, author submit, batch claim, challenges
            sub_res = await client.post(
                "/api/v1/submissions",
                headers=headers,
                json={"track": "exoplanet-triage", "mode": "inline_script", "script_content": "print(1)"},
            )
            assert sub_res.status_code == 403
            assert sub_res.headers.get("X-Agreement-Required") == "true"
            assert PLATFORM_OPERATOR in sub_res.json()["detail"]

            author_res = await client.post(
                "/api/v1/task-authoring/submissions",
                headers=headers,
                data={"title": "Test Task", "target_track": "new-track"},
                files={"package_file": ("pkg.zip", b"PK\x05\x06" + b"\x00" * 18, "application/zip")},
            )
            assert author_res.status_code == 403
            assert author_res.headers.get("X-Agreement-Required") == "true"

            claim_res = await client.post(
                "/api/v1/batches/1/claim",
                headers=headers,
                json={"track": "gate_a", "limit": 5},
            )
            assert claim_res.status_code == 403

            # 4. Reject false confirmation
            bad_confirm = await client.post(
                "/api/v1/auth/agreements",
                headers=headers,
                json={"accepted_terms_and_privacy": False, "major_outcome_auth_opt_in": False},
            )
            assert bad_confirm.status_code == 400

            # 5. Confirm required agreement (optional unchecked)
            ok_confirm = await client.post(
                "/api/v1/auth/agreements",
                headers=headers,
                json={
                    "accepted_terms_and_privacy": True,
                    "major_outcome_auth_opt_in": False,
                    "agreement_version": CURRENT_AGREEMENT_VERSION,
                    "source": "web_modal",
                },
            )
            assert ok_confirm.status_code == 200
            ag = ok_confirm.json()["agreement"]
            assert ag["confirmed"] is True
            assert ag["major_outcome_auth_opt_in"] is False
            assert ag["agreement_version"] == CURRENT_AGREEMENT_VERSION
            assert ag["confirmed_at"] is not None

            # 6. Verify DB persistence
            async with db_session.AsyncSessionLocal() as session:
                rows = (
                    await session.execute(
                        select(UserAgreementConsent).where(UserAgreementConsent.user_id == user.id)
                    )
                ).scalars().all()
                assert len(rows) == 1
                assert rows[0].accepted_terms_and_privacy is True
                assert rows[0].major_outcome_auth_opt_in is False

            # 7. After confirmation, batch claim passes the agreement gate
            claim_ok = await client.post(
                "/api/v1/batches/1/claim",
                headers=headers,
                json={"track": "gate_a", "limit": 5},
            )
            assert claim_ok.status_code == 200

            # 8. Optional consent can be updated independently
            opt_confirm = await client.post(
                "/api/v1/auth/agreements",
                headers=headers,
                json={
                    "accepted_terms_and_privacy": True,
                    "major_outcome_auth_opt_in": True,
                    "agreement_version": CURRENT_AGREEMENT_VERSION,
                    "source": "web_modal",
                },
            )
            assert opt_confirm.status_code == 200
            assert opt_confirm.json()["agreement"]["major_outcome_auth_opt_in"] is True

            hist = await client.get("/api/v1/auth/agreements", headers=headers)
            assert hist.status_code == 200
            assert len(hist.json()["history"]) == 2

    asyncio.run(_run())
