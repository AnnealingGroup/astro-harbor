#!/usr/bin/env bash
set -uo pipefail
mkdir -p /logs/verifier
chmod 700 /tests
chmod 600 /tests/ground_truth.parquet
if ! python3 /tests/grade_batch.py \
      --sub-dir /workspace/submission \
      --pub-dir /data/public \
      --blind-dir /tests/blind_inputs \
      --truth /tests/ground_truth.parquet \
      --reward-txt /logs/verifier/reward.txt \
      --reward-json /logs/verifier/reward.json \
      --report-json /logs/verifier/report.json; then
  printf '0.0000\n' > /logs/verifier/reward.txt
  printf '{"reward": 0.0, "passed": 0, "l0_repro": 0.0, "l1_f1": 0.0}\n' > /logs/verifier/reward.json
fi
exit 0
