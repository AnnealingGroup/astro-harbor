"""One public result for callbacks, administration, exports, the bank and ranking."""
from __future__ import annotations

import math

WAITING = {"pending_review", "screen_pending"}
LABELS = {
    "queued": "排队中", "reviewing": "评审中", "failed": "评测失败",
    "gate_failed": "工程门槛未通过", "desk_reject": "拒绝送审，本版退回",
    "screen_pending": "初筛待核", "pending_review": "待复核", "provisional": "暂列",
    "settled": "已结算",
}


def _dict(value):
    return value if isinstance(value, dict) else {}


def outcome(status, review):
    if status != "COMPLETED":
        return {"QUEUED": "queued", "RUNNING": "reviewing", "FAILED": "failed"}.get(status, "reviewing")
    r = _dict(review)
    sci = _dict(r.get("scientific_review"))
    panel = _dict(sci.get("panel"))
    publication = _dict(panel.get("publication"))
    flags = (r.get("review_status"), sci.get("review_status"), sci.get("status"),
             _dict(sci.get("screening")).get("state"), publication.get("state"))
    for state in ("desk_reject", "gate_failed", "screen_pending", "failed"):
        if state in flags:
            return state
    if r.get("gate_passed") is False:
        return "gate_failed"
    if (r.get("pending_review") is True or "pending_review" in flags or "review" in flags
            or _dict(sci.get("veto_check")).get("verified") is True):
        return "pending_review"
    if "provisional" in flags:
        return "provisional"
    if r.get("schema_version") == "3.0":
        score = r.get("score")
        if (r.get("review_status") != "settled" or sci.get("review_status") != "settled"
                or _dict(sci.get("screening")).get("state") != "pass"
                or publication.get("state") != "settled" or publication.get("rankable") is not True
                or r.get("rankable") is not True or sci.get("rankable") is not True
                or type(score) not in (int, float) or not math.isfinite(score) or not 0 <= score <= 100
                or sci.get("S") != score or publication.get("score") != score):
            return "pending_review"
        return "settled"
    # Older results have no panel receipt. A diagnostic rawS never clears a hold.
    if r.get("rankable") is False or sci.get("rankable") is False:
        return "pending_review"
    if sci:
        text = " ".join(str(s or "") for s in (sci.get("verdict"), panel.get("status"), sci.get("dual_verdict")))
        if (sci.get("S") is None or sci.get("dual_status") in {"review", "partial", "editorial_review", "diagnostic"}
                or any(x in text for x in ("待复核", "需复核", "材料不足", "暂缓最终排名"))):
            return "pending_review"
    return "settled"


def result_fields(pkg):
    state = outcome(pkg.status, pkg.review_json)
    settled = state == "settled"
    legacy_label = state == "pending_review" and _dict(pkg.review_json).get("schema_version") != "3.0"
    return {"score": round(float(pkg.score), 2) if settled and pkg.score is not None else None,
            "grade": (pkg.grade or None) if settled else ("待复核" if legacy_label else None),
            "passed": settled and bool(pkg.passed), "review_status": state,
            "review_label": LABELS[state], "pending_review": state in WAITING, "rankable": settled}


def visible_review(pkg, *, internal=False):
    """Do not expose placeholder scores or private ballots via nested objects."""
    fields = result_fields(pkg)
    raw = _dict(pkg.review_json)
    if pkg.status != "COMPLETED":
        return {**fields, "summary": fields["review_label"]}
    review = {k: v for k, v in raw.items() if not str(k).startswith("_")}
    review.update(fields)
    if not fields["rankable"]:
        review["stages"] = [
            {**row, "score": None, "passed": False} if row.get("id") == "L5" else row
            for row in (raw.get("stages") or []) if isinstance(row, dict)
        ]
    sci = _dict(raw.get("scientific_review"))
    if sci and not internal:
        review["scientific_review"] = {
            k: v for k, v in sci.items() if k in {"status", "review_status", "summary", "screening",
                         "author_questions_md", "recommendations", "revision_level", "revision_label", "Q", "T", "S"}
        }
        if not fields["rankable"]:
            review["scientific_review"].update(Q=None, T=None, S=None)
    return review


def bank_eligible(pkg):
    return outcome(pkg.status, pkg.review_json) == "settled" and (pkg.in_public_bank or pkg.passed)

