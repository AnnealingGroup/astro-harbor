#!/usr/bin/env bash
set -uo pipefail
mkdir -p /logs/verifier
chmod 700 /tests
[ -f /tests/ground_truth.json ] && chmod 600 /tests/ground_truth.json

write_zero() {
  printf '0.0000\n' > /logs/verifier/reward.txt
  printf '{"reward": 0.0, "passed": 0, "schema_valid": 0.0, "verdict_score": 0.0, "physics_score": 0.0, "discipline_score": 0.0}\n' > /logs/verifier/reward.json
}

if ! python3 /tests/grade_task.py \
      --verdict-file /workspace/verdict.json \
      --truth /tests/ground_truth.json \
      --reward-txt /logs/verifier/reward.txt \
      --reward-json /logs/verifier/reward.json \
      --report-json /logs/verifier/report.json; then
  write_zero
fi
exit 0
