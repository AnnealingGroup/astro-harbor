"""Harbor L1 entrypoint: host-side blind oracle grading."""

from __future__ import annotations

import json
import sys
from pathlib import Path

import pandas as pd

from verifier_engine.grader import grade_blind_predictions


def main() -> int:
    pred_path = Path(sys.argv[1])
    gt_path = Path(sys.argv[2])
    res = grade_blind_predictions(json.loads(pred_path.read_text(encoding="utf-8")), pd.read_parquet(gt_path))
    print(json.dumps(res, indent=2))
    return 0 if res.get("passed") else 1


if __name__ == "__main__":
    raise SystemExit(main())

