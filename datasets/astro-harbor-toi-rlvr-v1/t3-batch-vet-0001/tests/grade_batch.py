"""Self-contained Harbor Tier 3 batch verifier with root -> nobody privilege drop."""

from __future__ import annotations

import argparse
import json
import os
import shutil
import subprocess
import tempfile
from pathlib import Path

import numpy as np
import pandas as pd


def run_as_nobody(script_path: Path, input_dir: Path, timeout_sec: int = 45) -> tuple[bool, dict | None, str]:
    with tempfile.TemporaryDirectory(prefix="harbor_nb_") as td:
        tmp = Path(td)
        os.chmod(tmp, 0o755)
        ro_in = tmp / "inputs"
        shutil.copytree(input_dir, ro_in)
        for p in ro_in.rglob("*"):
            os.chmod(p, 0o555 if p.is_dir() else 0o444)
        os.chmod(ro_in, 0o555)

        run_script = tmp / "reproduce.py"
        shutil.copy2(script_path, run_script)
        os.chmod(run_script, 0o444)

        out_dir = tmp / "out"
        out_dir.mkdir()
        os.chmod(out_dir, 0o777)

        cmd = [
            "su",
            "-s",
            "/bin/bash",
            "nobody",
            "-c",
            f"env -i PATH=/usr/local/bin:/usr/bin:/bin HOME=/tmp MPLCONFIGDIR=/tmp/mpl python3 {run_script} --input-dir {ro_in} --output-dir {out_dir}",
        ]
        try:
            proc = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout_sec)
        except subprocess.TimeoutExpired:
            return False, None, "Execution timed out"
        vfile = out_dir / "verdict.json"
        if proc.returncode != 0 or not vfile.exists():
            return False, None, proc.stderr[:400] or proc.stdout[:400]
        return True, json.loads(vfile.read_text(encoding="utf-8")), ""


def main() -> int:
    p = argparse.ArgumentParser()
    p.add_argument("--sub-dir", type=Path, default=Path("/workspace/submission"))
    p.add_argument("--pub-dir", type=Path, default=Path("/data/public"))
    p.add_argument("--blind-dir", type=Path, default=Path("/tests/blind_inputs"))
    p.add_argument("--truth", type=Path, default=Path("/tests/ground_truth.parquet"))
    p.add_argument("--reward-txt", type=Path, required=True)
    p.add_argument("--reward-json", type=Path, required=True)
    p.add_argument("--report-json", type=Path, required=True)
    args = p.parse_args()

    script_path = args.sub_dir / "reproduce.py"
    verdict_path = args.sub_dir / "verdict.json"
    if not script_path.exists() or not verdict_path.exists():
        args.reward_txt.write_text("0.0000\n", encoding="utf-8")
        args.reward_json.write_text(json.dumps({"reward": 0.0, "passed": 0, "l0_repro": 0.0, "l1_f1": 0.0}), encoding="utf-8")
        args.report_json.write_text(json.dumps({"error": "Missing submission files"}), encoding="utf-8")
        return 0

    try:
        sub_v = json.loads(verdict_path.read_text(encoding="utf-8"))
    except Exception as exc:
        args.reward_txt.write_text("0.0000\n", encoding="utf-8")
        args.reward_json.write_text(json.dumps({"reward": 0.0, "passed": 0, "l0_repro": 0.0, "l1_f1": 0.0}), encoding="utf-8")
        args.report_json.write_text(json.dumps({"error": f"Invalid JSON: {exc}"}), encoding="utf-8")
        return 0

    # Box A1 (public L0 repro check as nobody)
    ok_a1, rep_a1, err_a1 = run_as_nobody(script_path, args.pub_dir)
    if not ok_a1 or rep_a1 is None:
        args.reward_txt.write_text("0.0000\n", encoding="utf-8")
        args.reward_json.write_text(json.dumps({"reward": 0.0, "passed": 0, "l0_repro": 0.0, "l1_f1": 0.0}), encoding="utf-8")
        args.report_json.write_text(json.dumps({"error": f"Box A1 failed: {err_a1}"}), encoding="utf-8")
        return 0

    sub_map = {str(i["target_id"]): i for i in sub_v.get("items", [])}
    rep_map = {str(i["target_id"]): i for i in rep_a1.get("items", [])}
    pub_ids = set(pd.read_parquet(args.pub_dir / "toi_catalog_batch_01.parquet")["toi_id"].astype(str))
    l0_ok = (set(sub_map.keys()) == pub_ids) and (set(rep_map.keys()) == pub_ids) and all(
        sub_map[k]["verdict"] == rep_map[k]["verdict"] for k in pub_ids
    )
    if not l0_ok:
        args.reward_txt.write_text("0.0000\n", encoding="utf-8")
        args.reward_json.write_text(json.dumps({"reward": 0.0, "passed": 0, "l0_repro": 0.0, "l1_f1": 0.0}), encoding="utf-8")
        args.report_json.write_text(json.dumps({"error": "L0 repro mismatch on /data/public"}), encoding="utf-8")
        return 0

    # Box A2 (blind generalization as unprivileged nobody: cannot access /tests/ground_truth.parquet!)
    ok_a2, rep_a2, err_a2 = run_as_nobody(script_path, args.blind_dir)
    if not ok_a2 or rep_a2 is None:
        args.reward_txt.write_text("0.0000\n", encoding="utf-8")
        args.reward_json.write_text(json.dumps({"reward": 0.0, "passed": 0, "l0_repro": 1.0, "l1_f1": 0.0}), encoding="utf-8")
        args.report_json.write_text(json.dumps({"error": f"Box A2 failed: {err_a2}"}), encoding="utf-8")
        return 0

    gt_df = pd.read_parquet(args.truth)
    pred_map = {str(i["target_id"]): i for i in rep_a2.get("items", [])}
    if set(pred_map.keys()) != set(gt_df["toi_id"].astype(str)):
        args.reward_txt.write_text("0.0000\n", encoding="utf-8")
        args.reward_json.write_text(json.dumps({"reward": 0.0, "passed": 0, "l0_repro": 1.0, "l1_f1": 0.0}), encoding="utf-8")
        args.report_json.write_text(json.dumps({"error": "Blind denominator mismatch"}), encoding="utf-8")
        return 0

    y_true, y_pred, k_errs = [], [], []
    fp_total, fp_ok, trap_total, trap_ok = 0, 0, 0, 0
    for _, row in gt_df.iterrows():
        tid = str(row["toi_id"])
        tv = str(row["verdict"])
        pv = str(pred_map[tid]["verdict"])
        y_true.append(tv)
        y_pred.append(pv)
        k_errs.append(abs(float(pred_map[tid]["measurements"]["gaia_rv_semi_amp_kms"]) - float(row["true_k_kms"])))
        if tv.startswith("FP_"):
            fp_total += 1
            if pv == tv:
                fp_ok += 1
        if bool(row["is_trap"]):
            trap_total += 1
            if pv == tv:
                trap_ok += 1

    f1s = []
    for cls in ["PC_PRIORITY", "FP_EB", "FP_NEB", "FP_ARTIFACT"]:
        tp = sum(1 for a, b in zip(y_true, y_pred) if a == cls and b == cls)
        fp = sum(1 for a, b in zip(y_true, y_pred) if a != cls and b == cls)
        fn = sum(1 for a, b in zip(y_true, y_pred) if a == cls and b != cls)
        if tp + fp + fn > 0:
            pr = tp / max(tp + fp, 1)
            rc = tp / max(tp + fn, 1)
            f1s.append((2 * pr * rc / (pr + rc)) if (pr + rc) > 0 else 0.0)
    macro_f1 = float(np.mean(f1s)) if f1s else 0.0
    attr = fp_ok / max(fp_total, 1)
    mae_k = float(np.mean(k_errs))
    s_phys = max(0.0, 1.0 - mae_k / 5.0)
    s_trap = trap_ok / max(trap_total, 1)
    reward = round(0.35 * macro_f1 + 0.25 * attr + 0.25 * s_phys + 0.15 * s_trap, 4)
    passed = 1 if reward >= 0.75 else 0

    args.reward_txt.write_text(f"{reward:.4f}\n", encoding="utf-8")
    args.reward_json.write_text(
        json.dumps({"reward": reward, "passed": passed, "l0_repro": 1.0, "l1_f1": round(macro_f1, 4), "l1_phys": round(s_phys, 4), "l1_trap": round(s_trap, 4)}),
        encoding="utf-8",
    )
    args.report_json.write_text(json.dumps({"reward": reward, "passed": bool(passed), "mae_k_kms": round(mae_k, 3)}, indent=2), encoding="utf-8")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
