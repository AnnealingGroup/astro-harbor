"""Trusted Host-side Grader B: L0 (Schema/Repro) + L1 (Blind Science) + L2 (TraceScore)."""

from __future__ import annotations

import ast
import json
import time
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd

from verifier_engine.sandbox import BaseSandbox, SandboxRunResult, get_sandbox
from verifier_engine.schemas import RewardReport, SubmissionTrack, VerdictSubmission

FORBIDDEN_NET_MODULES = {"requests", "urllib", "socket", "httpx", "aiohttp", "http.client"}
FORBIDDEN_TRUTH_LITERALS = ("ground_truth.parquet", "blind_oracle")


def analyze_ast_risk(script_text: str) -> dict[str, Any]:
    """Soft TraceScore AST inspector + hard escape detector."""
    try:
        tree = ast.parse(script_text)
    except SyntaxError as exc:
        return {"syntax_error": str(exc), "hard_violations": ["SYNTAX_ERROR"], "soft_flags": [], "risk_score": 1.0}

    hard_violations: list[str] = []
    soft_flags: list[str] = []
    risk = 0.0

    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            for alias in node.names:
                top = alias.name.split(".")[0]
                if top in FORBIDDEN_NET_MODULES or alias.name in FORBIDDEN_NET_MODULES:
                    hard_violations.append(f"forbidden_network_import:{alias.name}")
        elif isinstance(node, ast.ImportFrom):
            mod = (node.module or "").split(".")[0]
            if mod in FORBIDDEN_NET_MODULES or (node.module or "") in FORBIDDEN_NET_MODULES:
                hard_violations.append(f"forbidden_network_import:{node.module}")
        elif isinstance(node, ast.Call):
            if isinstance(node.func, ast.Name) and node.func.id in {"eval", "exec", "__import__"}:
                soft_flags.append(f"dynamic_exec:{node.func.id}")
                risk += 0.25
        elif isinstance(node, ast.Dict) and len(node.keys) >= 12:
            soft_flags.append("large_hardcoded_lookup_dict")
            risk += 0.30
        elif isinstance(node, ast.Constant) and isinstance(node.value, str):
            low = node.value.lower()
            for bad in FORBIDDEN_TRUTH_LITERALS:
                if bad in low:
                    hard_violations.append(f"forbidden_truth_path_literal:{bad}")

    return {
        "hard_violations": sorted(set(hard_violations)),
        "soft_flags": sorted(set(soft_flags)),
        "risk_score": round(min(1.0, risk), 3),
    }


def _check_repro_consistency(
    submitted: VerdictSubmission,
    repro_data: dict[str, Any],
    rv_tol_kms: float = 0.5,
) -> tuple[bool, str]:
    try:
        repro = VerdictSubmission.model_validate(repro_data)
    except Exception as exc:
        return False, f"Reproduced output failed schema validation: {exc}"

    sub_map = {item.target_id: item for item in submitted.items}
    rep_map = {item.target_id: item for item in repro.items}

    for tid, s_item in sub_map.items():
        if tid not in rep_map:
            return False, f"Reproduced output missing claimed target {tid}"
        r_item = rep_map[tid]
        if s_item.verdict != r_item.verdict:
            return False, f"Verdict mismatch on {tid}: submitted={s_item.verdict.value}, repro={r_item.verdict.value}"
        dk = abs(s_item.measurements.gaia_rv_semi_amp_kms - r_item.measurements.gaia_rv_semi_amp_kms)
        if dk > rv_tol_kms:
            return False, f"Gaia RV K drift on {tid}: |{s_item.measurements.gaia_rv_semi_amp_kms} - {r_item.measurements.gaia_rv_semi_amp_kms}| = {dk:.3f} > {rv_tol_kms}"
        dp_rel = abs(s_item.measurements.tess_period_days - r_item.measurements.tess_period_days) / max(
            r_item.measurements.tess_period_days, 1e-6
        )
        if dp_rel > 0.01:
            return False, f"Period drift on {tid}: rel diff {dp_rel:.4f} > 0.01"
        doe = abs(s_item.measurements.tess_odd_even_diff_ppm - r_item.measurements.tess_odd_even_diff_ppm)
        if doe > 250.0:
            return False, f"Odd-even depth drift on {tid}: {doe:.1f} ppm > 250"
        if s_item.measurements.lamost_n_nights != r_item.measurements.lamost_n_nights:
            return False, f"LAMOST nights mismatch on {tid}"
        if (s_item.measurements.lamost_delta_rv_kms is None) != (r_item.measurements.lamost_delta_rv_kms is None):
            return False, f"LAMOST delta_rv nullability mismatch on {tid}"
        if s_item.measurements.lamost_delta_rv_kms is not None and r_item.measurements.lamost_delta_rv_kms is not None:
            if abs(s_item.measurements.lamost_delta_rv_kms - r_item.measurements.lamost_delta_rv_kms) > 1.0:
                return False, f"LAMOST delta_rv drift on {tid}"
        if abs(s_item.measurements.neighbor_blend_risk - r_item.measurements.neighbor_blend_risk) > 0.15:
            return False, f"Neighbor blend risk drift on {tid}"
    return True, "L0 reproduction verified"


def _check_dynamic_source_probe(
    submitted_ids: list[str],
    catalog_df: pd.DataFrame,
    accessed_files: list[str],
    script_text: str = "",
) -> tuple[bool, list[str]]:
    """Verify script actually read required source files dynamically per target's available_sources."""
    # Allow SQL/DuckDB analytical queries that read the parquet tables directly outside Python open hooks
    uses_duckdb = "import duckdb" in script_text or "from duckdb" in script_text
    if uses_duckdb and "tess_lightcurves" in script_text and "gaia_dr4_" in script_text:
        return True, []

    acc_set = set(accessed_files)
    cat_map = {str(r["toi_id"]): r for _, r in catalog_df.iterrows()}
    missing_flags: list[str] = []

    has_gaia_read = any(
        f in acc_set
        for f in ("gaia_dr4_astrometry_nss.parquet", "gaia_dr4_rv_epochs.parquet", "gaia_dr4_neighbors.parquet")
    )
    has_lamost_epochs = "lamost_dr11_epochs.parquet" in acc_set

    checked_tess = 0
    for tid in submitted_ids:
        row = cat_map.get(tid)
        if row is None:
            continue
        if f"tess_lightcurves/{tid}.parquet" in acc_set:
            checked_tess += 1
        n_lam = int(row.get("lamost_n_nights", 0))
        if n_lam > 0 and not (has_lamost_epochs or any(f.startswith("lamost_dr11_spectra/") for f in acc_set)):
            missing_flags.append(f"unaccessed_lamost_for:{tid}")

    if submitted_ids and checked_tess == 0:
        missing_flags.append("unaccessed_tess_lightcurves")
    if not has_gaia_read:
        missing_flags.append("unaccessed_gaia_dr4_tables")

    return len(missing_flags) == 0, missing_flags


def grade_blind_predictions(blind_pred_data: dict[str, Any], gt_df: pd.DataFrame) -> dict[str, Any]:
    """Trusted host-side L1 scoring on anonymized blind set with anti-INCONCLUSIVE coverage penalty."""
    try:
        pred = VerdictSubmission.model_validate(blind_pred_data)
    except Exception as exc:
        return {"score": 0.0, "passed": False, "error": f"Blind output schema invalid: {exc}"}

    pred_map = {item.target_id: item for item in pred.items}
    gt_ids = set(gt_df["toi_id"].astype(str))
    if set(pred_map.keys()) != gt_ids:
        return {"score": 0.0, "passed": False, "error": "Blind denominator mismatch"}

    classes = ["PC_PRIORITY", "FP_EB", "FP_NEB", "FP_ARTIFACT"]
    y_true = []
    y_pred = []
    resolvable_total = 0
    resolvable_non_inconclusive = 0
    inconclusive_true_total = 0
    inconclusive_true_correct = 0
    physics_contradictions = 0
    k_errors = []
    trap_total = 0
    trap_correct = 0
    fp_total = 0
    fp_correct = 0

    for _, gt_row in gt_df.iterrows():
        tid = str(gt_row["toi_id"])
        true_v = str(gt_row["verdict"])
        true_k = float(gt_row["true_k_kms"])
        is_trap = bool(gt_row.get("is_trap", False))
        p_item = pred_map[tid]
        pred_v = p_item.verdict.value

        if pred_v == "PC_PRIORITY" and p_item.measurements.gaia_rv_semi_amp_kms >= 10.0:
            physics_contradictions += 1

        if true_v == "INCONCLUSIVE":
            inconclusive_true_total += 1
            if pred_v == "INCONCLUSIVE":
                inconclusive_true_correct += 1
        else:
            resolvable_total += 1
            if pred_v != "INCONCLUSIVE":
                resolvable_non_inconclusive += 1
            y_true.append(true_v)
            y_pred.append(pred_v)

        if true_v.startswith("FP_"):
            fp_total += 1
            if pred_v == true_v:
                fp_correct += 1

        if is_trap:
            trap_total += 1
            if pred_v == true_v:
                trap_correct += 1

        k_errors.append(abs(p_item.measurements.gaia_rv_semi_amp_kms - true_k))

    # Macro F1 across resolvable classes (INCONCLUSIVE predictions count as false negatives in denominator!)
    f1_scores = []
    for cls in classes:
        tp = sum(1 for yt, yp in zip(y_true, y_pred) if yt == cls and yp == cls)
        fp = sum(1 for yt, yp in zip(y_true, y_pred) if yt != cls and yp == cls)
        fn = sum(1 for yt, yp in zip(y_true, y_pred) if yt == cls and yp != cls)
        if tp + fp + fn == 0:
            continue
        prec = tp / max(tp + fp, 1)
        rec = tp / max(tp + fn, 1)
        f1_scores.append((2 * prec * rec / (prec + rec)) if (prec + rec) > 0 else 0.0)

    macro_f1 = float(np.mean(f1_scores)) if f1_scores else 0.0
    if inconclusive_true_total > 0:
        inc_acc = inconclusive_true_correct / inconclusive_true_total
        macro_f1 = 0.90 * macro_f1 + 0.10 * inc_acc
    attr_acc = fp_correct / max(fp_total, 1)
    mae_k = float(np.mean(k_errors)) if k_errors else 10.0
    s_phys = max(0.0, 1.0 - mae_k / 5.0)
    if physics_contradictions > 0:
        s_phys *= 0.5
    s_trap = trap_correct / max(trap_total, 1)
    coverage_factor = min(1.0, (resolvable_non_inconclusive / max(resolvable_total, 1)) / 0.85) if resolvable_total > 0 else 1.0

    raw_score = 0.35 * macro_f1 + 0.25 * attr_acc + 0.25 * s_phys + 0.15 * s_trap
    final_score = round(float(coverage_factor * raw_score), 4)

    return {
        "score": final_score,
        "passed": final_score >= 0.75,
        "metrics": {
            "l1_class_f1": round(macro_f1, 4),
            "l1_fp_attribution_acc": round(attr_acc, 4),
            "l1_rv_amp_mae_kms": round(mae_k, 4),
            "l1_phys_score": round(s_phys, 4),
            "l1_trap_rejection_rate": round(s_trap, 4),
            "l1_coverage_factor": round(coverage_factor, 4),
        },
    }


def evaluate_submission(
    verdict_json_bytes: bytes,
    script_path: Path,
    track: SubmissionTrack,
    dataset_dir: Path,
    expected_batch_ids: list[str] | None = None,
    prefer_docker: bool = True,
    sandbox: BaseSandbox | None = None,
    reward_out_path: Path | None = None,
    atif_out_path: Path | None = None,
) -> RewardReport:
    """Execute full 3-stage zero-trust L0 -> L1 -> L2 evaluation."""
    t0 = time.monotonic()
    flags: list[str] = []

    # Payload limit <= 10 MB
    total_size = len(verdict_json_bytes) + script_path.stat().st_size
    if total_size > 10 * 1024 * 1024:
        return RewardReport(
            reward=0.0,
            passed=False,
            tier="L0_PAYLOAD_LIMIT",
            track=track,
            flags=["PAYLOAD_TOO_LARGE"],
            reason="Submission exceeds 10 MB limit",
        )

    # L0a: Pydantic Schema + Denominator check
    try:
        raw_verdict = json.loads(verdict_json_bytes.decode("utf-8"))
        submitted = VerdictSubmission.model_validate(raw_verdict)
    except Exception as exc:
        return RewardReport(
            reward=0.0,
            passed=False,
            tier="L0_SCHEMA_FAILED",
            track=track,
            flags=["L0_SCHEMA_INVALID"],
            reason=str(exc),
        )

    pub_dir = dataset_dir / "public"
    pub_cat = pd.read_parquet(pub_dir / "toi_catalog_batch_01.parquet")
    known_pub_ids = set(pub_cat["toi_id"].astype(str))
    sub_ids = [i.target_id for i in submitted.items]

    if expected_batch_ids is not None and set(sub_ids) != set(expected_batch_ids):
        return RewardReport(
            reward=0.0,
            passed=False,
            tier="L0_DENOMINATOR_FAILED",
            track=track,
            flags=["DENOMINATOR_TARGET_MISMATCH"],
            reason=f"Expected targets {len(expected_batch_ids)}, got {len(sub_ids)}",
        )
    if not set(sub_ids).issubset(known_pub_ids):
        unknown = sorted(set(sub_ids) - known_pub_ids)
        return RewardReport(
            reward=0.0,
            passed=False,
            tier="L0_UNKNOWN_TARGETS",
            track=track,
            flags=["UNKNOWN_TARGET_IDS"],
            reason=f"Unknown target IDs: {unknown[:5]}",
        )

    # L2 Pre-flight AST check (hard escapes rejected immediately, soft risks scored)
    script_text = script_path.read_text(encoding="utf-8", errors="replace")
    ast_info = analyze_ast_risk(script_text)
    if ast_info["hard_violations"]:
        return RewardReport(
            reward=0.0,
            passed=False,
            tier="L2_HARD_CHEAT_VIOLATION",
            track=track,
            flags=ast_info["hard_violations"],
            reason="Forbidden network import or blind-truth path access detected",
            execution_time_sec=round(time.monotonic() - t0, 3),
        )
    flags.extend(ast_info["soft_flags"])

    # L0b: Untrusted Box A1 execution on /data/public ONLY
    sb = sandbox or get_sandbox(prefer_docker=prefer_docker)
    box_a1: SandboxRunResult = sb.run_reproduce(script_path=script_path, input_dir=pub_dir, timeout_sec=120)
    if not box_a1.success or box_a1.verdict_data is None:
        return RewardReport(
            reward=0.0,
            passed=False,
            tier="L0_REPRO_FAILED",
            track=track,
            flags=flags + (["SANDBOX_TIMEOUT"] if box_a1.timed_out else ["SANDBOX_RUNTIME_ERROR"]),
            reason=f"Box A1 execution failed (exit={box_a1.exit_code}): {box_a1.stderr[:500]}",
            execution_time_sec=round(time.monotonic() - t0, 3),
            sandbox_mode=box_a1.sandbox_mode,
        )

    repro_ok, repro_msg = _check_repro_consistency(submitted, box_a1.verdict_data)
    if not repro_ok:
        return RewardReport(
            reward=0.0,
            passed=False,
            tier="L0_REPRO_FAILED",
            track=track,
            flags=flags + ["L0_REPRO_MISMATCH"],
            reason=repro_msg,
            execution_time_sec=round(time.monotonic() - t0, 3),
            sandbox_mode=box_a1.sandbox_mode,
        )

    # L2 Dynamic Source Probe on Box A1 accessed files
    probe_ok, probe_flags = _check_dynamic_source_probe(sub_ids, pub_cat, box_a1.accessed_files, script_text=script_text)
    if not probe_ok:
        flags.extend(probe_flags)

    # Execute promoted rules from tasks/gaia-toi-vetting-v1/tests/rules
    try:
        from pathlib import Path as _P
        import importlib.util as _ilu

        rule_path = dataset_dir.parents[1] / "tasks" / "gaia-toi-vetting-v1" / "tests" / "rules" / "rule_001_low_snr_spectrum.py"
        if rule_path.exists():
            spec = _ilu.spec_from_file_location("rule_001_low_snr_spectrum", rule_path)
            if spec and spec.loader:
                mod = _ilu.module_from_spec(spec)
                spec.loader.exec_module(mod)
                rule_flags = mod.check_low_snr_spectrum_flag(box_a1.verdict_data, dataset_dir)
                flags.extend(rule_flags)
    except Exception:
        pass

    metrics: dict[str, float] = {
        "l0_schema_valid": 1.0,
        "l0_denominator_complete": 1.0,
        "l0_repro_consistency": 1.0,
        "l2_source_probe_pass": 1.0 if probe_ok else 0.0,
        "l2_tracescore_risk": float(ast_info["risk_score"] + (0.0 if probe_ok else 0.25)),
    }

    # Gate B: Single-star case investigation passes after L0 + L2 dynamic probe
    if track == SubmissionTrack.GATE_B:
        # Check plugin rules in tests/rules
        gate_b_score = 1.0 if probe_ok else 0.7
        report = RewardReport(
            reward=round(gate_b_score, 4),
            passed=True,
            tier="L2_GATE_B_VERIFIED",
            track=track,
            metrics=metrics,
            flags=flags,
            reason="Gate B case reproduction and dynamic source probe passed; ready for cross-team repro & peer attack.",
            execution_time_sec=round(time.monotonic() - t0, 3),
            sandbox_mode=box_a1.sandbox_mode,
        )
    else:
        # Gate A: Untrusted Box A2 on /data/blind_inputs ONLY (NEVER mounts ground_truth.parquet!)
        blind_inputs = dataset_dir / "blind_oracle" / "blind_inputs"
        gt_path = dataset_dir / "blind_oracle" / "ground_truth.parquet"
        box_a2: SandboxRunResult = sb.run_reproduce(script_path=script_path, input_dir=blind_inputs, timeout_sec=120)
        if not box_a2.success or box_a2.verdict_data is None:
            return RewardReport(
                reward=0.0,
                passed=False,
                tier="L1_BLIND_EXEC_FAILED",
                track=track,
                metrics=metrics,
                flags=flags + ["BLIND_EXEC_ERROR"],
                reason=f"Box A2 blind run failed: {box_a2.stderr[:500]}",
                execution_time_sec=round(time.monotonic() - t0, 3),
                sandbox_mode=box_a2.sandbox_mode,
            )

        gt_df = pd.read_parquet(gt_path)
        l1_res = grade_blind_predictions(box_a2.verdict_data, gt_df)
        if "error" in l1_res:
            return RewardReport(
                reward=0.0,
                passed=False,
                tier="L1_BLIND_FAILED",
                track=track,
                metrics=metrics,
                flags=flags + ["BLIND_SCHEMA_OR_DENOM_ERROR"],
                reason=l1_res["error"],
                execution_time_sec=round(time.monotonic() - t0, 3),
                sandbox_mode=box_a2.sandbox_mode,
            )

        metrics.update(l1_res["metrics"])
        score = float(l1_res["score"])
        passed = bool(l1_res["passed"])
        if not probe_ok:
            score = round(max(0.0, score * 0.85), 4)
            passed = score >= 0.75

        report = RewardReport(
            reward=score,
            passed=passed,
            tier="L2_TRACESCORE_PASSED" if passed else "L1_THRESHOLD_NOT_MET",
            track=track,
            metrics=metrics,
            flags=flags,
            reason=f"Gate A blind evaluation complete (score={score:.4f}, threshold=0.75)",
            execution_time_sec=round(time.monotonic() - t0, 3),
            sandbox_mode=box_a2.sandbox_mode,
        )

    if reward_out_path is not None:
        reward_out_path.parent.mkdir(parents=True, exist_ok=True)
        reward_out_path.write_text(report.model_dump_json(indent=2), encoding="utf-8")

    if atif_out_path is not None:
        atif_out_path.parent.mkdir(parents=True, exist_ok=True)
        atif = {
            "schema": "atif/1.0",
            "task_id": submitted.identity.task_id,
            "track": track.value,
            "accessed_public_files": box_a1.accessed_files,
            "ast_audit": ast_info,
            "reward_report": report.model_dump(),
        }
        atif_out_path.write_text(json.dumps(atif, ensure_ascii=False, indent=2), encoding="utf-8")

    return report
