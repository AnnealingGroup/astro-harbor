"""Public and admin views must agree about when a score exists."""
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest
from fastapi import HTTPException
from backend.app.api.v1 import authoring_routes as routes
from backend.app.services.authoring_outcome import bank_eligible, outcome, result_fields, visible_review


@pytest.mark.parametrize("job,expected", [
    ("QUEUED", "queued"), ("RUNNING", "reviewing"), ("FAILED", "failed")
])
def test_transient_state_overrides_stale_grade(job, expected):
    pkg = SimpleNamespace(status=job, review_json=dict(score=99, grade="S"), score=99, grade="S",
                          in_public_bank=True, passed=True)
    assert not bank_eligible(pkg)
    for view in (visible_review(pkg), result_fields(pkg)):
        assert view["review_status"] == expected
        assert view["score"] is view["grade"] is None
        assert not view["rankable"]


@pytest.mark.parametrize("state", ["desk_reject", "screen_pending", "pending_review", "provisional", "gate_failed"])
@pytest.mark.asyncio
async def test_unscored_callback_never_promotes_to_ranking(state, monkeypatch):
    pkg = SimpleNamespace(id=1, status="RUNNING", package_sha256="a"*64, in_public_bank=True,
                          checklist_feedback_json=None)
    session = AsyncMock()
    session.get.return_value = pkg
    monkeypatch.setattr(routes.settings, "internal_ci_token", "fixture")
    review = dict(schema_version="3.0", package_sha256=pkg.package_sha256, review_status=state, score=None, grade=None, passed=False,
                  stages=[{"id": "L5", "score": 0}],
                  scientific_review=dict(status=state, version=pkg.package_sha256, rawS=98, ballots=["internal"]))
    payload = routes.InternalCICallbackPayload(package_id=1, status="COMPLETED", review=review, passed=False)
    out = await routes.internal_task_authoring_ci_callback(payload, "Bearer fixture", session)
    assert out["review_status"] == state
    assert out["score"] is out["grade"] is None
    assert not out["rankable"] and not bank_eligible(pkg)
    public = visible_review(pkg)
    assert public["stages"][0]["score"] is None
    assert "ballots" not in public["scientific_review"]
    assert "rawS" not in public["scientific_review"]


def test_legacy_hold_takes_priority_over_diagnostic_score():
    assert outcome("COMPLETED", {"scientific_review": {"S": 82, "panel": {"status": "待复核"}}}) == "pending_review"
    assert outcome("COMPLETED", {"scientific_review": {"rawS": 80}}) == "pending_review"
    assert outcome("COMPLETED", {"scientific_review": {"S": 0.0}}) == "settled"


@pytest.mark.asyncio
async def test_settlement_requires_current_version_and_receipt(monkeypatch):
    pkg = SimpleNamespace(id=1, status="COMPLETED", package_sha256="a"*64, in_public_bank=False,
                          checklist_feedback_json=None)
    session = AsyncMock()
    session.get.return_value = pkg
    monkeypatch.setattr(routes.settings, "internal_ci_token", "fixture")
    receipt = dict(state="settled", score=78.6, rankable=True)
    sci = dict(status="completed", screening={"state": "pass"}, review_status="settled", version="stale",
               S=78.6, rankable=True, panel={"publication": receipt})
    review = dict(schema_version="3.0", package_sha256=pkg.package_sha256, score=78.6, rankable=True, passed=True, grade=None,
                  review_status="settled", scientific_review=sci)
    payload = routes.InternalCICallbackPayload(package_id=1, status="COMPLETED", review=review, score=78.6, passed=True)
    with pytest.raises(HTTPException):
        await routes.internal_task_authoring_ci_callback(payload, "Bearer fixture", session)
    payload.review["scientific_review"]["version"] = pkg.package_sha256
    out = await routes.internal_task_authoring_ci_callback(payload, "Bearer fixture", session)
    assert out["score"] == 78.6 and out["grade"] is None and out["rankable"] and bank_eligible(pkg)
    payload.review["scientific_review"]["panel"]["publication"]["rankable"] = False
    with pytest.raises(HTTPException):
        await routes.internal_task_authoring_ci_callback(payload, "Bearer fixture", session)


@pytest.mark.asyncio
async def test_leaderboard_partitions_before_ranking(monkeypatch):
    rows = []
    for status in ("provisional", "pending_review", "screen_pending", "desk_reject", "gate_failed", "settled"):
        rows.append((SimpleNamespace(status="COMPLETED", user_id=1, review_json={"review_status": status}), None))
    session = AsyncMock()
    session.execute.return_value = SimpleNamespace(all=lambda: rows)
    monkeypatch.setattr(routes, "get_team_map_for_users", AsyncMock(return_value={}))
    monkeypatch.setattr(routes, "_serialize_package", lambda pkg, *args, **kwargs: pkg.review_json["review_status"])
    board = await routes.task_authoring_leaderboard(False, None, session)
    assert board["leaderboard"] == ["settled"]
    assert board["pending_review"] == ["pending_review", "screen_pending"]
    assert board["provisional"] == ["provisional"]

