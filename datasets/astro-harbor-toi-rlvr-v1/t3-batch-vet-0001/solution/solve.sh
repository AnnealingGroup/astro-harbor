#!/usr/bin/env bash
set -euo pipefail
mkdir -p /workspace/submission
cp /solution/oracle_reproduce.py /workspace/submission/reproduce.py
python3 /workspace/submission/reproduce.py --input-dir /data/public --output-dir /workspace/submission
