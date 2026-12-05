"""Standalone CLI entrypoint for Harbor tests/test.sh."""

from __future__ import annotations

import argparse
from pathlib import Path

from verifier_engine.grader import evaluate_submission
from verifier_engine.schemas import SubmissionTrack


def main() -> int:
    parser = argparse.ArgumentParser(description="AstroHarbor standalone verifier")
    parser.add_argument("--verdict", type=Path, required=True)
    parser.add_argument("--script", type=Path, required=True)
    parser.add_argument("--dataset", type=Path, required=True)
    parser.add_argument("--track", choices=["gate_a", "gate_b"], default="gate_a")
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--no-docker", action="store_true")
    args = parser.parse_args()

    report = evaluate_submission(
        verdict_json_bytes=args.verdict.read_bytes(),
        script_path=args.script,
        track=SubmissionTrack(args.track),
        dataset_dir=args.dataset,
        prefer_docker=not args.no_docker,
        reward_out_path=args.out,
    )
    print(report.model_dump_json(indent=2))
    return 0 if report.passed else 1


if __name__ == "__main__":
    raise SystemExit(main())
