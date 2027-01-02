#!/usr/bin/env python3
"""Local task validation and scientific review. Writes local results only."""

from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
import tomllib
from pathlib import Path
from typing import Any

from run_paper_review import PIPELINE_VERSION, RUBRICS_VERSION, run_scientific_review

REQUIRED_FILES = [
    "task.toml",
    "instruction.md",
    "environment/Dockerfile",
    "solution/solve.sh",
    "tests/test.sh",
]

CANARY_RE = re.compile(r"harbor-canary\s+GUID\s+[0-9a-fA-F-]{8,64}")
NET_CMD_RE = re.compile(r"\b(curl|wget|nc|ncat|ssh|scp|rsync|ftp|telnet)\b")
STAGE_NAMES = {
    "L0": "包结构",
    "L1": "规范预检",
    "L2": "安全与可执行性",
    "L3": "质量与完整性",
    "L4": "沙箱动态评测",
}


def find_submission_dir(repo_root: Path) -> Path:
    root = os.environ.get("INPUT_SUBMISSION_DIR", "").strip()
    if not root:
        raise ValueError("Set INPUT_SUBMISSION_DIR to a local directory with meta.json and task/")
    return Path(root).resolve(strict=True)


def post_callback(payload: dict[str, Any]) -> None:
    """Keep the wire format available to maintainers without a remote callback."""
    if payload.get("status") == "RUNNING":
        print(payload.get("message", ""), file=sys.stderr)
        return
    path = Path(os.environ.get("ASTRO_REVIEW_RESULT", "review-result.json"))
    with path.open("x", encoding="utf-8") as output:
        json.dump(payload, output, ensure_ascii=False, indent=2)


def check_sh_syntax(path: Path) -> tuple[bool, str]:
    proc = subprocess.run(["sh", "-n", str(path)], capture_output=True, text=True, timeout=15)
    if proc.returncode == 0:
        return True, "shell 语法检查通过"
    err = (proc.stderr or proc.stdout or "syntax error").strip()[:200]
    return False, f"shell 语法错误: {err}"


def run_static_checks(task_dir: Path) -> list[dict[str, Any]]:
    checks: list[dict[str, Any]] = []

    def add(cid: str, stage: str, label: str, max_pts: int, critical: bool, passed: bool, detail: str) -> None:
        checks.append({
            "id": cid,
            "stage": stage,
            "label": label,
            "max_points": max_pts,
            "points": max_pts if passed else 0,
            "critical": critical,
            "passed": passed,
            "detail": detail,
        })

    # L0 (10 pts)
    missing = [f for f in REQUIRED_FILES if not (task_dir / f).is_file()]
    add("required_files", "L0", "包含 Harbor 1.0 必需文件", 10, True, not missing,
        "必需文件齐全" if not missing else f"缺少: {', '.join(missing)}")

    # L1 (18 pts)
    toml_path = task_dir / "task.toml"
    toml_data: dict[str, Any] = {}
    toml_ok = False
    if toml_path.is_file():
        try:
            toml_data = tomllib.loads(toml_path.read_text(encoding="utf-8"))
            toml_ok = isinstance(toml_data, dict)
        except Exception as exc:
            add("task_toml_parse", "L1", "task.toml 可解析为合法 TOML", 4, True, False, f"解析失败: {exc}")
        else:
            add("task_toml_parse", "L1", "task.toml 可解析为合法 TOML", 4, True, True, "TOML 语法合法")
    else:
        add("task_toml_parse", "L1", "task.toml 可解析为合法 TOML", 4, True, False, "缺少 task.toml")

    has_sections = bool(
        toml_ok
        and toml_data.get("schema_version")
        and isinstance(toml_data.get("environment"), dict)
        and isinstance(toml_data.get("agent"), dict)
        and isinstance(toml_data.get("verifier"), dict)
    )
    add("task_toml_sections", "L1", "task.toml 含 schema_version 与 environment/agent/verifier 段", 4, True,
        has_sections, "核心字段完整" if has_sections else "缺少 schema_version 或 environment/agent/verifier")

    env_cfg = toml_data.get("environment") if isinstance(toml_data.get("environment"), dict) else {}
    cpus = int(env_cfg.get("cpus", 1) or 1)
    mem_mb = int(env_cfg.get("memory_mb", 1024) or 1024)
    caps_ok = 1 <= cpus <= 8 and 128 <= mem_mb <= 16384
    add("resource_caps", "L1", "资源配置在平台上限内", 3, False, caps_ok,
        f"cpus={cpus}, memory_mb={mem_mb}")

    net_ok = str(env_cfg.get("network_mode", "")).strip() == "no-network"
    add("network_isolation", "L1", "environment.network_mode = no-network", 3, False, net_ok,
        "已声明无网络隔离" if net_ok else "建议设置 environment.network_mode = 'no-network'")

    instr_txt = (task_dir / "instruction.md").read_text(encoding="utf-8", errors="replace") if (task_dir / "instruction.md").is_file() else ""
    toml_txt = toml_path.read_text(encoding="utf-8", errors="replace") if toml_path.is_file() else ""
    canary_ok = bool(CANARY_RE.search(toml_txt) and CANARY_RE.search(instr_txt))
    add("canary_present", "L1", "task.toml 与 instruction.md 含 harbor-canary GUID", 4, False, canary_ok,
        "canary 标记完整" if canary_ok else "缺少 harbor-canary GUID")

    # L2 (14 pts)
    df_txt = (task_dir / "environment/Dockerfile").read_text(encoding="utf-8", errors="replace") if (task_dir / "environment/Dockerfile").is_file() else ""
    from_lines = [ln.strip() for ln in df_txt.splitlines() if ln.strip().upper().startswith("FROM ")]
    pinned_ok = bool(from_lines) and all((":" in ln and not ln.lower().endswith(":latest")) for ln in from_lines)
    add("dockerfile_base_pinned", "L2", "Dockerfile 基础镜像固定版本（非 latest）", 3, False, pinned_ok,
        "基础镜像版本已固定" if pinned_ok else "请固定基础镜像 tag，避免使用 latest")

    leak_bad = bool(re.search(r"^\s*(COPY|ADD)\s+.*(tests/|solution/|http://|https://)", df_txt, re.I | re.M))
    add("dockerfile_no_leak", "L2", "Dockerfile 不复制 tests/solution、不远程 ADD", 5, True, not leak_bad,
        "未发现测试集或解法泄漏" if not leak_bad else "检测到可疑 COPY/ADD 路径")

    test_sh = task_dir / "tests/test.sh"
    solve_sh = task_dir / "solution/solve.sh"
    t_ok, t_msg = check_sh_syntax(test_sh) if test_sh.is_file() else (False, "缺少 tests/test.sh")
    s_ok, s_msg = check_sh_syntax(solve_sh) if solve_sh.is_file() else (False, "缺少 solution/solve.sh")
    add("scripts_syntax", "L2", "solution/solve.sh 与 tests/test.sh 语法正确", 3, True, t_ok and s_ok,
        f"test.sh: {t_msg}; solve.sh: {s_msg}")

    test_txt = test_sh.read_text(encoding="utf-8", errors="replace") if test_sh.is_file() else ""
    solve_txt = solve_sh.read_text(encoding="utf-8", errors="replace") if solve_sh.is_file() else ""
    no_ref_sol = "solution/" not in test_txt and "/solution" not in test_txt
    no_net = not (NET_CMD_RE.search(test_txt) or NET_CMD_RE.search(solve_txt))
    add("scripts_hygiene", "L2", "脚本无引用 solution/ 且无联网命令", 3, True, no_ref_sol and no_net,
        "脚本安全合规" if (no_ref_sol and no_net) else "检测到引用 solution/ 或联网命令")

    # L3 (8 pts)
    meta = toml_data.get("metadata") if isinstance(toml_data.get("metadata"), dict) else {}
    meta_ok = all(bool(str(meta.get(k, "")).strip()) for k in ("id", "domain", "field", "difficulty"))
    add("metadata_quality", "L3", "task.toml metadata 字段完整", 4, False, meta_ok,
        "metadata 完整" if meta_ok else "缺少 id/domain/field/difficulty")

    data_dir = task_dir / "environment/data"
    has_data = data_dir.is_dir() and any(data_dir.rglob("*"))
    add("environment_data_present", "L3", "environment/data 存在且非空", 4, False, has_data,
        "数据目录非空" if has_data else "未发现 environment/data 数据文件")

    return checks


def parse_harbor_trial(job_dir: Path) -> tuple[bool, float | None, str]:
    result_file = job_dir / "result.json"
    if not result_file.is_file():
        return False, None, "未生成 Harbor 评测结果文件"
    summary = json.loads(result_file.read_text(encoding="utf-8"))
    n_err = int(summary.get("stats", {}).get("n_errored_trials", 0) or 0)
    trial_files = sorted(job_dir.glob("*/result.json"))
    if not trial_files:
        return False, None, f"无 trial 结果 (errored={n_err})"
    trial = json.loads(trial_files[0].read_text(encoding="utf-8"))
    exc_info = trial.get("exception_info")
    if n_err > 0 or exc_info:
        etype = exc_info.get("exception_type") if isinstance(exc_info, dict) else "ExecutionError"
        emsg = str(exc_info.get("exception_message", ""))[:180] if isinstance(exc_info, dict) else str(exc_info)[:180]
        return False, None, f"沙箱运行异常 ({etype}): {emsg}"
    rewards = (trial.get("verifier_result") or {}).get("rewards") or {}
    if "reward" not in rewards:
        return False, None, "评测器未输出 reward 字段"
    val = float(rewards["reward"])
    return True, val, f"reward={val:.4f}"


def run_dynamic_harbor_checks(task_dir: Path, pkg_id: int, task_slug: str) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    checks: list[dict[str, Any]] = []
    dyn_meta: dict[str, Any] = {
        "docker_build_ok": False,
        "oracle_reward": None,
        "nop_reward": None,
        "wall_sec": 0.0,
    }
    t0 = time.monotonic()

    if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.-]{0,119}", task_slug):
        raise ValueError("Invalid task slug")
    run_dir = Path(tempfile.mkdtemp(prefix="local-harbor-"))
    staged_task = run_dir / task_slug
    out_dir = run_dir / "out"
    image_tag = f"local-test-{run_dir.name}:verify"

    try:
        shutil.copytree(task_dir, staged_task)
        for rel in ("solution/solve.sh", "tests/test.sh"):
            f = staged_task / rel
            if f.is_file():
                f.chmod(0o755)

        # 1. Explicit Docker build gate (10 pts, critical)
        build_proc = subprocess.run(
            ["docker", "build", "-t", image_tag, str(staged_task / "environment")],
            capture_output=True,
            text=True,
            timeout=600,
        )
        build_ok = build_proc.returncode == 0
        dyn_meta["docker_build_ok"] = build_ok
        build_detail = "容器镜像构建成功" if build_ok else f"镜像构建失败: {(build_proc.stderr or build_proc.stdout)[-220:].strip()}"
        checks.append({
            "id": "docker_build",
            "stage": "L4",
            "label": "题目容器镜像可正常构建",
            "max_points": 10,
            "points": 10 if build_ok else 0,
            "critical": True,
            "passed": build_ok,
            "detail": build_detail,
        })

        if not build_ok:
            checks.append({
                "id": "harbor_oracle",
                "stage": "L4",
                "label": "Harbor 沙箱参考解法验证（oracle >= 0.90）",
                "max_points": 25,
                "points": 0,
                "critical": True,
                "passed": False,
                "detail": "因镜像构建失败跳过 oracle 验证",
            })
            checks.append({
                "id": "harbor_nop",
                "stage": "L4",
                "label": "Harbor 沙箱空提交防白送验证（nop == 0）",
                "max_points": 15,
                "points": 0,
                "critical": True,
                "passed": False,
                "detail": "因镜像构建失败跳过 nop 验证",
            })
            return checks, dyn_meta

        # 2. Harbor oracle run (25 pts, critical)
        oracle_proc = subprocess.run(
            [
                "harbor", "run", "--env", "docker",
                "-p", str(staged_task),
                "-a", "oracle", "-n", "1",
                "-o", str(out_dir), "--job-name", "oracle",
            ],
            capture_output=True,
            text=True,
            timeout=600,
        )
        o_ok, o_val, o_msg = parse_harbor_trial(out_dir / "oracle")
        dyn_meta["oracle_reward"] = o_val
        oracle_passed = bool(oracle_proc.returncode == 0 and o_ok and o_val is not None and 0.90 <= o_val <= 1.0001)
        checks.append({
            "id": "harbor_oracle",
            "stage": "L4",
            "label": "Harbor 沙箱参考解法验证（oracle >= 0.90）",
            "max_points": 25,
            "points": 25 if oracle_passed else 0,
            "critical": True,
            "passed": oracle_passed,
            "detail": f"oracle {o_msg}" if o_ok else f"oracle 失败: {o_msg}",
        })

        # 3. Harbor nop run (15 pts, critical)
        nop_proc = subprocess.run(
            [
                "harbor", "run", "--env", "docker",
                "-p", str(staged_task),
                "-a", "nop", "-n", "1",
                "-o", str(out_dir), "--job-name", "nop",
            ],
            capture_output=True,
            text=True,
            timeout=600,
        )
        n_ok, n_val, n_msg = parse_harbor_trial(out_dir / "nop")
        dyn_meta["nop_reward"] = n_val
        nop_passed = bool(nop_proc.returncode == 0 and n_ok and n_val is not None and abs(n_val) <= 1e-6)
        checks.append({
            "id": "harbor_nop",
            "stage": "L4",
            "label": "Harbor 沙箱空提交防白送验证（nop == 0）",
            "max_points": 15,
            "points": 15 if nop_passed else 0,
            "critical": True,
            "passed": nop_passed,
            "detail": f"nop {n_msg}" if n_ok else f"nop 失败: {n_msg}",
        })
    finally:
        dyn_meta["wall_sec"] = round(time.monotonic() - t0, 2)
        subprocess.run(["docker", "rmi", "-f", image_tag], capture_output=True, check=False)
        shutil.rmtree(run_dir, ignore_errors=True)

    return checks, dyn_meta


def compute_grade(score: float, critical_ok: bool) -> str:
    if not critical_ok:
        return "D"
    if score >= 90:
        return "S"
    if score >= 80:
        return "A"
    if score >= 70:
        return "B"
    if score >= 60:
        return "C"
    return "D"


def main() -> int:
    repo_root = Path.cwd()
    sub_dir = find_submission_dir(repo_root)
    meta = json.loads((sub_dir / "meta.json").read_text(encoding="utf-8"))
    pkg_id = int(meta["package_id"])
    task_slug = str(meta.get("task_slug") or f"task-{pkg_id}")
    task_dir = sub_dir / "task"

    # Notify RUNNING
    try:
        post_callback({
            "package_id": pkg_id,
            "status": "RUNNING",
            "stage": "sandbox_validation",
            "message": "正在执行静态规范复检与容器化沙箱动态验证（oracle / nop）",
        })
    except Exception as exc:
        print(f"[ci] warning: running callback failed: {exc}", file=sys.stderr)

    try:
        static_checks = run_static_checks(task_dir)
        static_critical_ok = all(c["passed"] for c in static_checks if c["critical"])

        if static_critical_ok:
            dyn_checks, dyn_meta = run_dynamic_harbor_checks(task_dir, pkg_id, task_slug)
        else:
            dyn_meta = {"docker_build_ok": False, "oracle_reward": None, "nop_reward": None, "wall_sec": 0.0}
            dyn_checks = [
                {"id": "docker_build", "stage": "L4", "label": "题目容器镜像可正常构建", "max_points": 10, "points": 0, "critical": True, "passed": False, "detail": "静态关键项未通过，跳过动态验证"},
                {"id": "harbor_oracle", "stage": "L4", "label": "Harbor 沙箱参考解法验证（oracle >= 0.90）", "max_points": 25, "points": 0, "critical": True, "passed": False, "detail": "静态关键项未通过，跳过动态验证"},
                {"id": "harbor_nop", "stage": "L4", "label": "Harbor 沙箱空提交防白送验证（nop == 0）", "max_points": 15, "points": 0, "critical": True, "passed": False, "detail": "静态关键项未通过，跳过动态验证"},
            ]

        all_checks = static_checks + dyn_checks
        static_score = round(sum(c["points"] for c in static_checks), 2)
        gate_score = round(sum(c["points"] for c in all_checks), 2)
        critical_ok = all(c["passed"] for c in all_checks if c["critical"])
        gate_grade = compute_grade(gate_score, critical_ok)
        # Format gate (L0-L3 static critical checks) gates entry to L5 formal scoring.
        # L4 sandbox execution is recorded as engineering verification and does not block L5 review.
        gate_passed = bool(static_critical_ok)
        sandbox_passed = all(c["passed"] for c in dyn_checks)
        format_gate = {
            "passed": gate_passed,
            "static_critical_ok": static_critical_ok,
            "static_score": static_score,
            "sandbox_passed": sandbox_passed,
            "critical_ok": critical_ok,
            "gate_score": gate_score,
            "gate_grade": gate_grade,
        }

        stages = []
        for sid in ("L0", "L1", "L2", "L3", "L4"):
            sc = [c for c in all_checks if c["stage"] == sid]
            stages.append({
                "id": sid,
                "name": STAGE_NAMES[sid],
                "score": sum(c["points"] for c in sc),
                "max_points": sum(c["max_points"] for c in sc),
                "passed": all(c["passed"] for c in sc),
            })

        failed_labels = [c["label"] for c in all_checks if not c["passed"]]

        # L5: Astro Paper Review scientific quality & taste pipeline (FORMAL SCORING)
        # Format & sandbox checks (L0-L4) are strictly a gate; never award official score from format alone.
        if not gate_passed:
            sci_review = {
                "enabled": True,
                "status": "skipped",
                "pipeline": "astro-paper-review",
                "reason": "未通过格式/沙箱门槛（L0-L4），跳过正式科学评审",
            }
            review_status = "gate_failed"
            official_score = None
            official_grade = None
            official_passed = False
            stages.append({
                "id": "L5",
                "name": "科学评审（astro-paper-review）",
                "score": None,
                "max_points": 100.0,
                "passed": False,
            })
            summary = (
                f"未通过格式与沙箱门槛（L0-L4 {gate_score}/100，等级 {gate_grade}），"
                f"待修复项：{'; '.join(failed_labels[:4])}｜未进入科学评分"
            )
        else:
            try:
                post_callback({
                    "package_id": pkg_id,
                    "status": "RUNNING",
                    "stage": "scientific_review",
                    "message": "静态门槛通过，正在执行 L5 送审前核查。",
                })
            except Exception as exc:
                print(f"[ci] warning: scientific_review running callback failed: {exc}", file=sys.stderr)

            try:
                sci_review = run_scientific_review(task_dir, meta, repo_root=repo_root)
            except Exception as exc:
                err_msg = f"科学评审（astro-paper-review）执行异常，未出正式分: {str(exc)[:260]}"
                print(f"[ci] ERROR: {err_msg}", file=sys.stderr)
                post_callback({
                    "package_id": pkg_id,
                    "status": "FAILED",
                    "error_message": err_msg,
                })
                return 1

            intake_state = sci_review.get("status")
            if intake_state not in {"completed", "desk_reject", "screen_pending"}:
                raise RuntimeError("L5 未完成，未出分。" + str(sci_review.get("reason") or intake_state))
            # COMPLETED describes the worker job, not a final panel decision.
            review_status = intake_state if intake_state != "completed" else sci_review.get("review_status")
            if review_status not in {"desk_reject", "screen_pending", "pending_review", "provisional"}:
                raise ValueError("L5 result requires a recognized intake or panel state")
            official_score, official_grade, official_passed = None, None, False
            summary = sci_review["summary"]
            stages.append({"id": "L5", "name": "科学初筛与评审", "status": review_status,
                           "score": None, "max_points": 100.0, "passed": False})

        review = {
            "schema_version": "3.0",
            "package_sha256": meta.get("package_sha256"),
            "review_status": review_status,
            "rankable": False,
            "pending_review": review_status in {"pending_review", "screen_pending"},
            "pipeline_version": PIPELINE_VERSION,
            "rubrics_version": RUBRICS_VERSION,
            "mode": "sandbox_ci",
            "scoring_basis": "astro-paper-review",
            "scoring_note": "初筛退回和待核不出分。正式分仅来自本版有效票据的独立裁决。",
            "score": official_score,
            "grade": official_grade,
            "passed": official_passed,
            "critical_ok": critical_ok,
            "gate_score": gate_score,
            "gate_passed": gate_passed,
            "format_gate": format_gate,
            "summary": summary,
            "stages": stages,
            "checks": all_checks,
            "dynamic_eval": dyn_meta,
            "scientific_review": sci_review,
        }

        print(json.dumps({"package_id": pkg_id, "review_status": review_status}, ensure_ascii=False))
        post_callback({
            "package_id": pkg_id,
            "status": "COMPLETED",
            "score": official_score,
            "grade": official_grade,
            "passed": official_passed,
            "review": review,
        })
        return 0
    except Exception as exc:
        err_msg = f"沙箱质检流程异常: {str(exc)[:300]}"
        print(f"[ci] ERROR: {err_msg}", file=sys.stderr)
        post_callback({
            "package_id": pkg_id,
            "status": "FAILED",
            "error_message": err_msg,
        })
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
