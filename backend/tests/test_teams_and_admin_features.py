"""Tests for competition Teams (registration, invite join, teammate binding, shared leaderboard scoring)
and new Admin Console capabilities (solve detail, teams/users management, CSV/JSON export, author rerun/download)."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy import select

from backend.app.api.v1.deps import hash_api_key
from backend.app.config import settings
from backend.app.db import session as db_sess
from backend.app.db.models import Submission, Task, TaskPackageSubmission, User, VerificationRun, WebSession, WeeklyBatch
from backend.app.main import app, lifespan
from backend.app.services import connect_auth


async def _seed_user_with_session(
    *,
    handle: str,
    display_name: str,
    email: str,
    role: str = "contestant",
    raw_session: str,
) -> int:
    async with db_sess.AsyncSessionLocal() as session:
        user = User(
            handle=handle,
            display_name=display_name,
            email=email,
            role=role,
            gate_a_certified=True,
        )
        session.add(user)
        await session.flush()
        session.add(
            WebSession(
                user_id=user.id,
                token_hash=hash_api_key(raw_session),
                expires_at=datetime.now(timezone.utc) + timedelta(days=7),
                is_active=True,
            )
        )
        await session.commit()
        return user.id


@pytest.mark.asyncio
async def test_team_lifecycle_shared_leaderboard_and_admin_features(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    test_db = tmp_path / "test_teams_admin.db"
    db_sess.configure_database(f"sqlite+aiosqlite:///{test_db}")
    connect_auth.clear_connect_caches()

    # Use local session auth mode for offline unit test
    monkeypatch.setattr(settings, "oidc_client_secret", "")
    monkeypatch.setattr(settings, "admin_api_key", "")

    async with lifespan(app):
        cap_id = await _seed_user_with_session(
            handle="cap_alice",
            display_name="Alice Captain",
            email="alice@astro.test",
            raw_session="sess_cap_alice",
        )
        m1_id = await _seed_user_with_session(
            handle="mem_bob",
            display_name="Bob Member",
            email="bob@astro.test",
            raw_session="sess_mem_bob",
        )
        m2_id = await _seed_user_with_session(
            handle="mem_carol",
            display_name="Carol Member",
            email="carol@astro.test",
            raw_session="sess_mem_carol",
        )
        await _seed_user_with_session(
            handle="admin_ops",
            display_name="Ops Admin",
            email="ops@astro.test",
            role="admin",
            raw_session="sess_admin_ops",
        )

        cap_cookie = {settings.session_cookie_name: "sess_cap_alice"}
        m1_cookie = {settings.session_cookie_name: "sess_mem_bob"}
        m2_cookie = {settings.session_cookie_name: "sess_mem_carol"}
        admin_cookie = {settings.session_cookie_name: "sess_admin_ops"}

        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            # 1) Captain registers team -> gets invite code & formal Team
            r = await client.post(
                "/api/v1/auth/registration",
                cookies=cap_cookie,
                json={
                    "team_name": "StarWhisper Pioneers",
                    "affiliation": "Annealing Lab",
                    "members": "Alice, Bob, Carol",
                    "selected_tracks": ["starter_tasks", "ask_question"],
                    "starter_task_choice": "exoplanet",
                    "agreed_terms": True,
                },
            )
            assert r.status_code == 200, r.text
            reg_body = r.json()
            team = reg_body["team"]
            assert team["name"] == "StarWhisper Pioneers"
            assert team["invite_code"].startswith("GAIA-")
            assert team["member_count"] == 1
            invite_code = team["invite_code"]
            team_id = team["id"]

            # 2) Teammate 1 joins via invite code (requires agreement consent)
            r = await client.post(
                "/api/v1/teams/join",
                cookies=m1_cookie,
                json={"invite_code": invite_code, "agreed_terms": True},
            )
            assert r.status_code == 200, r.text
            assert r.json()["team"]["member_count"] == 2

            # Teammate 1 automatically inherits team registration
            r = await client.get("/api/v1/auth/registration", cookies=m1_cookie)
            assert r.status_code == 200
            assert r.json()["registration"]["team_name"] == "StarWhisper Pioneers"
            assert r.json()["team"]["my_role"] == "member"

            # 3) Captain adds Teammate 2 directly by @handle
            r = await client.post(
                "/api/v1/teams/me/members",
                cookies=cap_cookie,
                json={"identifier": "@mem_carol"},
            )
            assert r.status_code == 200, r.text
            assert r.json()["team"]["member_count"] == 3

            # Non-captain cannot modify captain's team registration
            r = await client.post(
                "/api/v1/auth/registration",
                cookies=m1_cookie,
                json={
                    "team_name": "Hijack Name",
                    "selected_tracks": ["ask_question"],
                    "agreed_terms": True,
                },
            )
            assert r.status_code == 403

            # 4) Seed VERIFIED exoplanet-triage submissions for Captain (0.65) and Teammate 1 (0.91)
            async with db_sess.AsyncSessionLocal() as session:
                task = await session.scalar(select(Task).limit(1))
                batch = await session.scalar(select(WeeklyBatch).limit(1))
                assert task is not None and batch is not None
                sub_cap = Submission(
                    task_id=task.id,
                    batch_id=batch.id,
                    user_id=cap_id,
                    track="exoplanet-triage",
                    competition="astro-triage-bench-v3",
                    script_uri="/tmp/cap_predict.py",
                    status="VERIFIED",
                    eval_state="SCORED",
                    public_reward=0.65,
                    model_name="model-a",
                )
                sub_m1 = Submission(
                    task_id=task.id,
                    batch_id=batch.id,
                    user_id=m1_id,
                    track="exoplanet-triage",
                    competition="astro-triage-bench-v3",
                    script_uri="/tmp/bob_predict.py",
                    status="VERIFIED",
                    eval_state="SCORED",
                    public_reward=0.91,
                    model_name="model-b",
                )
                session.add_all([sub_cap, sub_m1])
                await session.flush()
                session.add(
                    VerificationRun(
                        submission_id=sub_m1.id,
                        sandbox_mode="harbor_docker",
                        l0_passed=True,
                        l1_score=0.91,
                        reward_json={"final": {"reward": 0.91, "rank": 0.93}},
                        duration_sec=12.4,
                    )
                )
                await session.commit()
                sub_m1_id = sub_m1.id

            # 5) Leaderboard MUST merge teammates into ONE shared team entry taking the highest score (91.0)
            r = await client.get("/api/v1/leaderboard")
            assert r.status_code == 200
            exo_board = r.json()["bench_tracks"]["exoplanet-triage"]["leaderboard"]
            team_entries = [row for row in exo_board if row.get("team_id") == team_id]
            assert len(team_entries) == 1
            top = team_entries[0]
            assert top["team_name"] == "StarWhisper Pioneers"
            assert top["display_name"] == "StarWhisper Pioneers"
            assert top["score_100"] == 91.0
            assert top["submitted_by_handle"] == "mem_bob"
            assert top["team_member_count"] == 3
            assert top["team_submission_count"] == 2

            # Team shared submissions endpoint shows both teammates' submissions
            r = await client.get("/api/v1/teams/me/submissions", cookies=m2_cookie)
            assert r.status_code == 200
            tsubs = r.json()
            assert len(tsubs["solve_submissions"]) == 2
            assert tsubs["best_by_track"]["exoplanet-triage"] == 91.0

            # 6) Admin endpoints: solve detail, teams list, users list, remove/add member, CSV & JSON export
            r = await client.get(f"/api/v1/admin/submissions/{sub_m1_id}", cookies=admin_cookie)
            assert r.status_code == 200
            det = r.json()
            assert det["team_name"] == "StarWhisper Pioneers"
            assert len(det["verification_runs"]) == 1
            assert det["verification_runs"][0]["duration_sec"] == 12.4

            r = await client.get("/api/v1/admin/teams?page=1&page_size=10", cookies=admin_cookie)
            assert r.status_code == 200
            assert r.json()["total"] == 1
            assert r.json()["items"][0]["solve_submissions_count"] == 2
            assert r.json()["items"][0]["best_solve_reward"] == 0.91

            r = await client.get("/api/v1/admin/users?page=1&page_size=10", cookies=admin_cookie)
            assert r.status_code == 200
            users_by_h = {u["handle"]: u for u in r.json()["items"]}
            assert users_by_h["cap_alice"]["agreement_accepted"] is True
            assert users_by_h["cap_alice"]["team_name"] == "StarWhisper Pioneers"
            assert users_by_h["mem_bob"]["team_role"] == "member"

            # Admin removes Carol from team -> audited
            r = await client.delete(
                f"/api/v1/admin/teams/{team_id}/members/{m2_id}",
                cookies=admin_cookie,
            )
            assert r.status_code == 200
            assert r.json()["disbanded"] is False

            # CSV & JSON exports
            r = await client.get("/api/v1/admin/export/teams?fmt=csv", cookies=admin_cookie)
            assert r.status_code == 200
            assert "text/csv" in r.headers["content-type"]
            assert "StarWhisper Pioneers" in r.content.decode("utf-8-sig")

            r = await client.get("/api/v1/admin/export/submissions?fmt=json", cookies=admin_cookie)
            assert r.status_code == 200
            assert r.json()["dataset"] == "submissions"
            assert r.json()["count"] >= 2


@pytest.mark.asyncio
async def test_pending_review_is_not_rendered_or_counted_as_zero_grade_d(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Pending-review packages must surface as 待复核, not 0.0 / D / ✗, in admin and public APIs."""
    test_db = tmp_path / "test_pending_review.db"
    db_sess.configure_database(f"sqlite+aiosqlite:///{test_db}")
    connect_auth.clear_connect_caches()

    monkeypatch.setattr(settings, "oidc_client_secret", "")
    monkeypatch.setattr(settings, "admin_api_key", "")
    monkeypatch.setattr(settings, "internal_ci_token", "test-ci-token")

    async with lifespan(app):
        author_id = await _seed_user_with_session(
            handle="pending_author",
            display_name="Pending Author",
            email="pending@astro.test",
            raw_session="sess_pending_author",
        )
        await _seed_user_with_session(
            handle="admin_pending",
            display_name="Pending Admin",
            email="admin-pending@astro.test",
            role="admin",
            raw_session="sess_admin_pending",
        )
        admin_cookie = {settings.session_cookie_name: "sess_admin_pending"}

        pending_review = {
            "pending_review": True,
            "review_status": "pending_review",
            "score": None,
            "grade": "待复核",
            "passed": False,
            "scientific_review": {"S": None, "verdict": "待复核", "dual_status": "review"},
        }
        async with db_sess.AsyncSessionLocal() as session:
            pending_pkg = TaskPackageSubmission(
                user_id=author_id,
                title="Pending package",
                task_slug="pending-pkg",
                target_track="new-track",
                package_filename="pending.zip",
                package_uri="/tmp/pending.zip",
                package_sha256="a" * 64,
                status="COMPLETED",
                score=0.0,
                grade="待复核",
                passed=False,
                review_json=pending_review,
            )
            settled_d = TaskPackageSubmission(
                user_id=author_id,
                title="Settled D package",
                task_slug="settled-d",
                target_track="new-track",
                package_filename="settled-d.zip",
                package_uri="/tmp/settled-d.zip",
                package_sha256="b" * 64,
                status="COMPLETED",
                score=55.0,
                grade="D",
                passed=False,
                review_json={"score": 55.0, "grade": "D", "passed": False, "scientific_review": {"S": 55.0}},
            )
            settled_b = TaskPackageSubmission(
                user_id=author_id,
                title="Settled B package",
                task_slug="settled-b",
                target_track="new-track",
                package_filename="settled-b.zip",
                package_uri="/tmp/settled-b.zip",
                package_sha256="c" * 64,
                status="COMPLETED",
                score=75.0,
                grade="B",
                passed=True,
                review_json={"score": 75.0, "grade": "B", "passed": True, "scientific_review": {"S": 75.0}},
            )
            session.add_all([pending_pkg, settled_d, settled_b])
            await session.commit()

        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            r = await client.get("/api/v1/admin/overview", cookies=admin_cookie)
            assert r.status_code == 200, r.text
            ov = r.json()
            assert ov["author_pending_review_total"] == 1
            assert ov["author_by_grade"]["D"] == 1
            assert ov["author_by_grade"]["B"] == 1
            assert ov["author_passed_total"] == 1
            assert ov["author_avg_score"] == 65.0

            r = await client.get("/api/v1/admin/task-authoring/submissions?page=1&page_size=10", cookies=admin_cookie)
            assert r.status_code == 200, r.text
            by_slug = {row["task_slug"]: row for row in r.json()["items"]}
            assert by_slug["pending-pkg"]["pending_review"] is True
            assert by_slug["pending-pkg"]["score"] is None
            assert by_slug["pending-pkg"]["grade"] == "待复核"
            assert by_slug["pending-pkg"]["passed"] is False
            assert by_slug["settled-d"]["pending_review"] is False
            assert by_slug["settled-d"]["score"] == 55.0

            r = await client.get(
                "/api/v1/admin/task-authoring/submissions?grade=待复核&page=1&page_size=10",
                cookies=admin_cookie,
            )
            assert r.status_code == 200
            assert [row["task_slug"] for row in r.json()["items"]] == ["pending-pkg"]

            r = await client.get(
                "/api/v1/admin/task-authoring/submissions?passed=false&page=1&page_size=10",
                cookies=admin_cookie,
            )
            assert r.status_code == 200
            assert [row["task_slug"] for row in r.json()["items"]] == ["settled-d"]

            r = await client.get("/api/v1/admin/export/author?fmt=json", cookies=admin_cookie)
            assert r.status_code == 200, r.text
            export_by_slug = {row["task_slug"]: row for row in r.json()["items"]}
            assert export_by_slug["pending-pkg"]["score"] is None
            assert export_by_slug["pending-pkg"]["grade"] == "待复核"

            r = await client.get("/api/v1/task-authoring/leaderboard")
            assert r.status_code == 200, r.text
            board = r.json()
            assert board["pending_review_count"] >= 1
            pending_rows = {row["task_slug"]: row for row in board["pending_review"]}
            assert pending_rows["pending-pkg"]["pending_review"] is True
            assert pending_rows["pending-pkg"]["score"] is None
            assert pending_rows["pending-pkg"]["grade"] == "待复核"
            assert all(row["task_slug"] != "pending-pkg" for row in board["leaderboard"])

            # CI callback keeps pending rows labeled 待复核 in storage instead of D
            async with db_sess.AsyncSessionLocal() as session:
                queued_pkg = TaskPackageSubmission(
                    user_id=author_id,
                    title="Callback pending package",
                    task_slug="callback-pending",
                    target_track="new-track",
                    package_filename="callback.zip",
                    package_uri="/tmp/callback.zip",
                    package_sha256="d" * 64,
                    status="QUEUED",
                )
                session.add(queued_pkg)
                await session.commit()
                queued_id = queued_pkg.id
            r = await client.post(
                "/api/v1/internal/task-authoring/ci-callback",
                headers={"Authorization": "Bearer test-ci-token"},
                json={
                    "package_id": queued_id,
                    "status": "COMPLETED",
                    "score": None,
                    "grade": "待复核",
                    "passed": False,
                    "review": pending_review,
                },
            )
            assert r.status_code == 200, r.text
            cb = r.json()
            assert cb["pending_review"] is True
            assert cb["grade"] == "待复核"
            async with db_sess.AsyncSessionLocal() as session:
                stored = await session.get(TaskPackageSubmission, queued_id)
                assert stored is not None
                assert stored.status == "COMPLETED"
                assert stored.grade == "待复核"
                assert stored.passed is False
                assert stored.score == 0.0
                assert stored.in_public_bank is False
