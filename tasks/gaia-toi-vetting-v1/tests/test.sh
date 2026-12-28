#!/usr/bin/env bash
set -euo pipefail

SUBMISSION_DIR="${1:-/workspace/submission}"
DATASET_DIR="${2:-/data_registry/gaia-toi-vetting-v1}"
REWARD_OUT="${3:-/logs/verifier/reward.json}"

mkdir -p "$(dirname "$REWARD_OUT")"
python3 -m verifier_engine.cli_verify \
  --verdict "$SUBMISSION_DIR/verdict.json" \
  --script "$SUBMISSION_DIR/reproduce.py" \
  --dataset "$DATASET_DIR" \
  --track gate_a \
  --out "$REWARD_OUT"

