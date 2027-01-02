"""Regression tests for TashanGKD/gaiapage#61 full-stack backend alignment:
- Mandatory paper.pdf / paper.md check in task_authoring
- Original author protection on task-authoring leaderboard (third-party forks excluded)
- Standalone solution submission, CI callback, per-task solution leaderboard, and improvers board points
"""

from __future__ import annotations

import io
import zipfile

import pytest
from fastapi.testclient import TestClient

from backend.app.config import settings
from backend.app.db import session as db_session
from backend.app.db.models import TaskPackageSubmission, User
from backend.app.services.task_authoring import build_minimal_zip, review_task_package


def _zip_without_paper() -> bytes:
    raw = build_minimal_zip()
    out = io.BytesIO()
    with zipfile.ZipFile(io.BytesIO(raw)) as zin, zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as zout:
        for info in zin.infolist():
            if info.filename.endswith("/paper.md") or info.filename == "paper.md":
                continue
            zout.writestr(info, zin.read(info))
    return out.getvalue()


def test_mandatory_paper_check() -> None:
    ok_review = review_task_package(build_minimal_zip(), "minimal.zip")
    paper_chk = next(c for c in ok_review["checks"] if c["id"] == "paper_present")
    assert paper_chk["passed"] is True
    assert paper_chk["critical"] is True
    assert ok_review["critical_ok"] is True

    no_paper_review = review_task_package(_zip_without_paper(), "no_paper.zip")
    paper_chk2 = next(c for c in no_paper_review["checks"] if c["id"] == "paper_present")
    assert paper_chk2["passed"] is False
    assert no_paper_review["critical_ok"] is False


def test_fork_leaderboard_protection_and_standalone_solutions(tmp_path, monkeypatch) -> None:
    db_path = tmp_path / "test_61.db"
    monkeypatch.setattr(settings, "database_url", f"sqlite+aiosqlite:///{db_path}")
    monkeypatch.setattr(settings, "artifacts_dir", str(tmp_path / "artifacts"))
    monkeypatch.setattr(settings, "internal_ci_token", "test-ci-secret-61")
    monkeypatch.setattr(settings, "task_ci_enabled", False)
    db_session.configure_database(settings.database_url)

    from backend.app.main import app

    with TestClient(app) as client:
        # Register two users via auth/register
        r_a = client.post("/api/v1/auth/register", json={"handle": "alice61", "display_name": "Alice", "password": "Password123!"})
        assert r_a.status_code in (200, 201), r_a.text
        tok_a = r_a.json()["token"]
        uid_a = r_a.json()["user"]["id"]

        r_b = client.post("/api/v1/auth/register", json={"handle": "bob61", "display_name": "Bob", "password": "Password123!"})
        assert r_b.status_code in (200, 201), r_b.text
        tok_b = r_b.json()["token"]
        uid_b = r_b.json()["user"]["id"]

        # Confirm agreements for Bob so he can submit a standalone solution
        docs = client.get("/api/v1/legal/documents").json()
        ag_b = client.post(
            "/api/v1/auth/agreements",
            headers={"Authorization": f"Bearer {tok_b}"},
            json={"accepted_terms_and_privacy": True, "agreement_version": docs["agreement_version"]},
        )
        assert ag_b.status_code == 200, ag_b.text

        # Seed a settled original task by Alice and a higher-scoring third-party fork by Bob
        pkg_file = tmp_path / "alice_task.zip"
        pkg_file.write_bytes(build_minimal_zip())

        import asyncio

        async def _seed():
            async with db_session.AsyncSessionLocal() as s:
                orig = TaskPackageSubmission(
                    user_id=uid_a,
                    title="Alice Original Task",
                    task_slug="alice-orig",
                    target_track="new-track",
                    package_filename="alice_task.zip",
                    package_uri=str(pkg_file),
                    package_bytes=pkg_file.stat().st_size,
                    package_sha256="a" * 64,
                    status="COMPLETED",
                    score=82.0,
                    grade="A",
                    passed=True,
                    in_public_bank=True,
                    review_json={
                        "schema_version": "3.0",
                        "review_status": "settled",
                        "rankable": True,
                        "score": 82.0,
                        "grade": "A",
                        "passed": True,
                        "dynamic_eval": {"oracle_reward": 0.45, "nop_reward": 0.0, "verifier_mode": "continuous"},
                        "scientific_review": {"status": "completed", "version": "a" * 64, "panel": {"decision": "pass"}},
                    },
                )
                s.add(orig)
                await s.flush()
                fork = TaskPackageSubmission(
                    user_id=uid_b,
                    parent_submission_id=orig.id,
                    title="Bob Fork Of Alice Task",
                    task_slug="alice-orig-v2",
                    target_track="new-track",
                    package_filename="bob_fork.zip",
                    package_uri=str(pkg_file),
                    package_bytes=pkg_file.stat().st_size,
                    package_sha256="b" * 64,
                    status="COMPLETED",
                    score=94.0,
                    grade="S",
                    passed=True,
                    in_public_bank=True,
                    tags_json=["review-fork"],
                    review_json={
                        "schema_version": "3.0",
                        "review_status": "settled",
                        "rankable": True,
                        "score": 94.0,
                        "grade": "S",
                        "passed": True,
                        "scientific_review": {"status": "completed", "version": "b" * 64, "panel": {"decision": "pass"}},
                    },
                )
                s.add(fork)
                await s.commit()
                return orig.id, fork.id

        orig_id, _fork_id = asyncio.run(_seed())

        # 1. Original-question leaderboard must keep Alice's root task and exclude Bob's third-party fork
        lb = client.get("/api/v1/task-authoring/leaderboard").json()
        ids_on_board = [item["id"] for item in lb["leaderboard"]]
        assert orig_id in ids_on_board
        assert all(item["user_id"] == uid_a for item in lb["leaderboard"])

        # 2. Bob submits a standalone solution to Alice's public bank task (Path A)
        sol_resp = client.post(
            f"/api/v1/task-authoring/bank/{orig_id}/solutions",
            headers={"Authorization": f"Bearer {tok_b}"},
            json={"summary": "Stronger solver achieving 0.85", "solve_sh": "#!/bin/sh\necho ok\n"},
        )
        assert sol_resp.status_code == 202, sol_resp.text
        sol_id = sol_resp.json()["id"]
        assert sol_resp.json()["baseline_reward"] == pytest.approx(0.45)

        # 3. CI callback reports continuous reward = 0.85 (+0.40 over baseline)
        cb = client.post(
            "/api/v1/internal/task-authoring/solution-ci-callback",
            headers={"Authorization": "Bearer test-ci-secret-61"},
            json={
                "solution_submission_id": sol_id,
                "task_submission_id": orig_id,
                "status": "COMPLETED",
                "reward": 0.85,
                "metrics": {"wall_sec": 3.2},
            },
        )
        assert cb.status_code == 200, cb.text
        cb_data = cb.json()
        assert cb_data["reward"] == pytest.approx(0.85)
        assert cb_data["reward_delta"] == pytest.approx(0.40)
        assert cb_data["improvement_points"] == pytest.approx(30.0)

        # 4. Per-task solution leaderboard shows Bob #1
        per_task = client.get(f"/api/v1/task-authoring/bank/{orig_id}/solutions").json()
        assert per_task["baseline_reward"] == pytest.approx(0.45)
        assert per_task["leaderboard_count"] == 1
        assert per_task["leaderboard"][0]["user_id"] == uid_b
        assert per_task["leaderboard"][0]["reward"] == pytest.approx(0.85)

        # 5. Global Solution Improvers leaderboard includes Bob's automated improvement points
        imp_lb = client.get("/api/v1/reviews/leaderboard").json()
        bob_row = next(r for r in imp_lb["leaderboard"] if r["user_id"] == uid_b)
        assert bob_row["solution_improvements"] == 1
        assert bob_row["points"] == pytest.approx(30.0)
