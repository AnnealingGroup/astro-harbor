#!/usr/bin/env bash
set -euo pipefail

INPUT_DIR="${1:-/data/public}"
OUTPUT_DIR="${2:-/workspace/submission}"
mkdir -p "$OUTPUT_DIR"
cp "$(dirname "$0")/oracle_reproduce.py" "$OUTPUT_DIR/reproduce.py"
python3 "$OUTPUT_DIR/reproduce.py" --input-dir "$INPUT_DIR" --output-dir "$OUTPUT_DIR"

