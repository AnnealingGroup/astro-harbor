"""Harbor L0 entrypoint: delegates to trusted grader L0 verification."""

from __future__ import annotations

import json
import sys
from pathlib import Path

from verifier_engine.schemas import VerdictSubmission


def main() -> int:
    verdict_path = Path(sys.argv[1])
    data = json.loads(verdict_path.read_text(encoding="utf-8"))
    VerdictSubmission.model_validate(data)
    print("L0 schema and denominator valid.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

