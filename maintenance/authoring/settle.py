"""Create a CI callback file from reviewed ballots and a recorded decision. Never sends it."""
from __future__ import annotations

import argparse
import json
from pathlib import Path
import subprocess
import tempfile


def settle(payload, decision, boundary, skill_dir):
    review = payload["review"]
    sci = review["scientific_review"]
    if (payload["status"] != "COMPLETED" or review["schema_version"] != "3.0"
            or review["review_status"] not in ("pending_review", "provisional")
            or sci.get("screening", {}).get("state") != "pass" or sci["status"] != "completed"
            or review.get("gate_passed") is not True or not review["format_gate"].get("sandbox_passed")):
        raise ValueError("This package is not eligible for a scoring decision")
    if boundary not in {"outside", "boundary"}:
        raise ValueError("Specify award boundary status")
    with tempfile.TemporaryDirectory() as td:
        ballots = Path(td) / "ballots.json"
        ballots.write_text(json.dumps(sci["ballots"]), encoding="utf-8")
        cmd = ["node", "scripts/panel.js", str(ballots), "--" + boundary]
        if decision is not None:
            record = Path(td) / "decision.json"
            record.write_text(json.dumps(decision), encoding="utf-8")
            cmd.append("--decision=" + str(record))
        proc = subprocess.run(cmd, cwd=skill_dir, encoding="utf-8", capture_output=True, timeout=30)
        if proc.returncode:
            raise ValueError(proc.stderr.strip())
        panel = json.loads(proc.stdout)
    if decision is None:
        return panel
    publication = panel["publication"]
    if publication["state"] != "settled" or not publication["rankable"] or panel["track"] != "task":
        raise ValueError("Panel has unresolved conditions")
    chosen = next(b for b in sci["ballots"] if b["judge"] == decision["adopt"])
    score = publication["score"]
    passed = score >= 60 and chosen["R"] not in ("R3", "R4")
    # A quality band is not a calibrated grade on the S scale.
    summary = f"评审已结算。综合分 S = {score}，S 等级未校准。"
    values = dict(score=score, grade=None, passed=passed)
    payload.update(values)
    review.update(**values, pending_review=False, rankable=True, review_status="settled", summary=summary)
    for row in review["stages"]:
        if row["id"] == "L5":
            row.update(status="settled", score=score, passed=passed)
    # The primary report may be a different vote. Keep evidence attributed to its own judge.
    reports = sci["reports"]
    sci.update(reports[chosen["judge"]])
    sci.update(panel=panel, decision=decision, version=panel["version"], Q=chosen["Q"], T=chosen["T"],
               S=score, rankable=True, revision_level=chosen["R"], review_status="settled", summary=summary)
    return payload


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("payload", type=Path)
    parser.add_argument("--boundary-status", required=True, choices=["boundary", "outside"])
    parser.add_argument("--decision", type=Path)
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    data = json.loads(args.payload.read_text(encoding="utf-8"))
    decision = json.loads(args.decision.read_text(encoding="utf-8")) if args.decision else None
    result = settle(data, decision, args.boundary_status, Path(__file__).resolve().parents[2] / "portal/skills/astro-paper-review")
    with args.out.open("x", encoding="utf-8") as out:
        json.dump(result, out, ensure_ascii=False, indent=2)

