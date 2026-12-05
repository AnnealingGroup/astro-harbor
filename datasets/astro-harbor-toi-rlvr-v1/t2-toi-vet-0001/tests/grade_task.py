"""Self-contained Harbor v1.0 verifier for Tier 1 & Tier 2 single-target tasks."""

from __future__ import annotations

import argparse
import json
import math
from pathlib import Path

VERDICT_ENUM = {"PC_PRIORITY", "FP_EB", "FP_NEB", "FP_ARTIFACT", "INCONCLUSIVE"}


def main() -> int:
    p = argparse.ArgumentParser()
    p.add_argument("--verdict-file", type=Path, default=Path("/workspace/verdict.json"))
    p.add_argument("--truth", type=Path, required=True)
    p.add_argument("--reward-txt", type=Path, required=True)
    p.add_argument("--reward-json", type=Path, required=True)
    p.add_argument("--report-json", type=Path, required=True)
    args = p.parse_args()

    truth = json.loads(args.truth.read_text(encoding="utf-8"))
    if not args.verdict_file.exists():
        args.reward_txt.write_text("0.0000\n", encoding="utf-8")
        args.reward_json.write_text(
            json.dumps({"reward": 0.0, "passed": 0, "schema_valid": 0.0, "verdict_score": 0.0, "physics_score": 0.0, "discipline_score": 0.0}),
            encoding="utf-8",
        )
        args.report_json.write_text(json.dumps({"error": "Missing /workspace/verdict.json"}), encoding="utf-8")
        return 0

    try:
        sub = json.loads(args.verdict_file.read_text(encoding="utf-8"))
    except Exception as exc:
        args.reward_txt.write_text("0.0000\n", encoding="utf-8")
        args.reward_json.write_text(
            json.dumps({"reward": 0.0, "passed": 0, "schema_valid": 0.0, "verdict_score": 0.0, "physics_score": 0.0, "discipline_score": 0.0}),
            encoding="utf-8",
        )
        args.report_json.write_text(json.dumps({"error": f"Invalid JSON: {exc}"}), encoding="utf-8")
        return 0

    # 1. Soft schema score
    req_top = ["target_id", "gaia_dr4_source_id", "verdict", "confidence", "measurements", "evidence"]
    schema_hits = sum(1 for k in req_top if k in sub)
    id_ok = isinstance(sub.get("target_id"), str) and isinstance(sub.get("gaia_dr4_source_id"), str)
    schema_score = (schema_hits / len(req_top)) * (1.0 if id_ok else 0.5)

    # 2. Verdict score
    pred_v = str(sub.get("verdict", ""))
    true_v = str(truth["verdict"])
    if pred_v == true_v:
        verdict_score = 1.0
    elif pred_v.startswith("FP_") and true_v.startswith("FP_"):
        verdict_score = 0.25
    else:
        verdict_score = 0.0

    # 3. Physics measurement score
    m = sub.get("measurements") or {}
    phys_terms = []
    for key, tol in truth.get("tolerances", {}).items():
        true_val = truth["measurements"].get(key)
        pred_val = m.get(key)
        if true_val is None:
            phys_terms.append(1.0 if pred_val is None else 0.0)
        elif isinstance(pred_val, (int, float)) and not isinstance(pred_val, bool):
            phys_terms.append(math.exp(-abs(float(pred_val) - float(true_val)) / max(float(tol), 1e-6)))
        else:
            phys_terms.append(0.0)
    physics_score = sum(phys_terms) / max(len(phys_terms), 1)

    # 4. Discipline score (null rules, valid enum, confidence range)
    disc_checks = [
        pred_v in VERDICT_ENUM,
        isinstance(m.get("lamost_n_nights"), int) and m.get("lamost_n_nights") == truth["measurements"].get("lamost_n_nights"),
        (truth["measurements"].get("lamost_delta_rv_kms") is not None) or (m.get("lamost_delta_rv_kms") is None),
        isinstance(sub.get("evidence", {}).get("data_sources_used"), list) and len(sub.get("evidence", {}).get("data_sources_used", [])) >= 1,
    ]
    discipline_score = sum(1 for c in disc_checks if c) / len(disc_checks)

    reward = 0.10 * schema_score + 0.45 * verdict_score + 0.30 * physics_score + 0.15 * discipline_score
    if true_v.startswith("FP_") and pred_v == "PC_PRIORITY":
        reward = min(reward, 0.30)
    reward = round(float(reward), 4)
    passed = 1 if reward >= 0.80 and pred_v == true_v else 0

    args.reward_txt.write_text(f"{reward:.4f}\n", encoding="utf-8")
    args.reward_json.write_text(
        json.dumps(
            {
                "reward": reward,
                "passed": passed,
                "schema_valid": round(schema_score, 4),
                "verdict_score": round(verdict_score, 4),
                "physics_score": round(physics_score, 4),
                "discipline_score": round(discipline_score, 4),
            }
        ),
        encoding="utf-8",
    )
    args.report_json.write_text(
        json.dumps(
            {
                "task_id": truth["task_id"],
                "predicted_verdict": pred_v,
                "true_verdict": true_v,
                "reward": reward,
            },
            indent=2,
        ),
        encoding="utf-8",
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
