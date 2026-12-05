"""Standalone CLI entrypoint for Harbor tests/test.sh."""

from __future__ import annotations

import argparse
from pathlib import Path

import pandas as pd

from verifier_engine.grader import evaluate_submission
from verifier_engine.schemas import SubmissionTrack


def main() -> int:
    parser = argparse.ArgumentParser(description="AstroHarbor standalone verifier")
    parser.add_argument("--verdict", type=Path, required=True)
    parser.add_argument("--script", type=Path, required=True)
    parser.add_argument("--dataset", type=Path, required=True)
    parser.add_argument("--track", choices=["gate_a", "gate_b"], default="gate_a")
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--reward-txt", type=Path, default=None)
    parser.add_argument("--no-docker", action="store_true")
    args = parser.parse_args()

    expected_ids: list[str] | None = None
    if args.track == "gate_a":
        pub_cat = args.dataset / "public" / "toi_catalog_batch_01.parquet"
        if pub_cat.exists():
            expected_ids = pd.read_parquet(pub_cat, columns=["toi_id"])["toi_id"].astype(str).tolist()

    report = evaluate_submission(
        verdict_json_bytes=args.verdict.read_bytes(),
        script_path=args.script,
        track=SubmissionTrack(args.track),
        dataset_dir=args.dataset,
        expected_batch_ids=expected_ids,
        prefer_docker=not args.no_docker,
        reward_out_path=args.out,
    )
    if args.reward_txt is not None:
        args.reward_txt.parent.mkdir(parents=True, exist_ok=True)
        args.reward_txt.write_text(f"{report.reward:.4f}\n", encoding="utf-8")
    print(report.model_dump_json(indent=2))
    return 0 if report.passed else 1


if __name__ == "__main__":
    raise SystemExit(main())
