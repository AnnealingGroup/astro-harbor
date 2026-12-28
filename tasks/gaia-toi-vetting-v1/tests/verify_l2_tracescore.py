"""Harbor L2 entrypoint: AST soft risk & dynamic source audit."""

from __future__ import annotations

import json
import sys
from pathlib import Path

from verifier_engine.grader import analyze_ast_risk


def main() -> int:
    script_path = Path(sys.argv[1])
    res = analyze_ast_risk(script_path.read_text(encoding="utf-8"))
    print(json.dumps(res, indent=2))
    return 0 if not res["hard_violations"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
