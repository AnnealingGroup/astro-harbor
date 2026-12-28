"""Run an Agent Harness + Model across the Harbor v1.0 6-task suite and optionally upload results.

Usage examples:
  # Run deterministic Oracle baseline across all 6 tasks (local dry-run):
  python scripts/eval_model_harness.py --model "Oracle Reference" --harness "Harbor Docker" --mode oracle --dry-run

  # Evaluate a custom agent CLI command on the 6 tasks inside --network none containers and upload to AstroHarbor:
  python scripts/eval_model_harness.py \
      --model "Claude Opus 4" \
      --harness "Claude Code" \
      --mode cmd \
      --agent-cmd "claude -p 'Solve /workspace task per instruction' --cwd {workspace}" \
      --api-url https://astro.deltae.tech/api/v1 \
      --api-key astro_xxx
"""

from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
import tempfile
import time
import urllib.request
import uuid
from pathlib import Path
from typing import Any

PILOT_TASKS = [
    ("t1-lamost-spec-0001", "T1"),
    ("t1-gaia-nss-0001", "T1"),
    ("t2-toi-vet-0001", "T2"),
    ("t2-toi-vet-0002", "T2"),
    ("t2-toi-vet-0003", "T2"),
    ("t3-batch-vet-0001", "T3"),
]


def _run_checked(cmd: list[str], cwd: Path | None = None) -> subprocess.CompletedProcess[str]:
    return subprocess.run(cmd, cwd=cwd, capture_output=True, text=True, check=True)


def _ensure_images(repo: Path, ds_root: Path, task_ids: list[str], pip_index_url: str) -> dict[str, str]:
    _run_checked(
        [
            "docker", "build",
            "--build-arg", f"PIP_INDEX_URL={pip_index_url}",
            "-t", "astro-harbor-base:v1",
            "-f", "docker/base.Dockerfile", ".",
        ],
        cwd=repo,
    )
    tags: dict[str, str] = {}
    for tid in task_ids:
        tdir = ds_root / tid
        tag = f"astro-harbor-{tid}:v1"
        _run_checked(["docker", "build", "-f", "environment/Dockerfile", "-t", tag, "environment"], cwd=tdir)
        tags[tid] = tag
    return tags


def evaluate_task_docker(
    task_dir: Path,
    task_id: str,
    tier: str,
    image_tag: str,
    mode: str,
    agent_cmd: str | None = None,
    timeout_sec: int = 300,
) -> dict[str, Any]:
    cname = f"harbor-eval-{uuid.uuid4().hex[:8]}"
    with tempfile.TemporaryDirectory() as td:
        logs = Path(td) / "logs"
        logs.mkdir()
        ws = Path(td) / "workspace"
        ws.mkdir()
        t0 = time.monotonic()
        try:
            _run_checked(
                [
                    "docker", "run", "-d", "--name", cname,
                    "--network", "none",
                    "-v", f"{logs}:/logs/verifier:rw",
                    image_tag, "sleep", str(timeout_sec + 60),
                ]
            )
            if mode == "oracle":
                _run_checked(["docker", "cp", f"{task_dir / 'solution'}/.", f"{cname}:/solution"])
                _run_checked(["docker", "exec", cname, "bash", "/solution/solve.sh"])
            elif mode == "cmd":
                if not agent_cmd:
                    raise ValueError("--agent-cmd is required when --mode cmd")
                rendered = agent_cmd.format(
                    task_dir=str(task_dir),
                    workspace="/workspace",
                    container=cname,
                    task_id=task_id,
                )
                subprocess.run(rendered, shell=True, check=False, timeout=timeout_sec)
            elif mode == "nop":
                pass

            wall_time = round(time.monotonic() - t0, 2)
            _run_checked(["docker", "cp", f"{task_dir / 'tests'}/.", f"{cname}:/tests"])
            subprocess.run(["docker", "exec", cname, "bash", "/tests/test.sh"], capture_output=True, text=True, check=False)

            reward_txt = logs / "reward.txt"
            reward_json_path = logs / "reward.json"
            reward = float(reward_txt.read_text(encoding="utf-8").strip()) if reward_txt.exists() else 0.0
            detail = json.loads(reward_json_path.read_text(encoding="utf-8")) if reward_json_path.exists() else {"reward": reward}
            passed = bool(detail["passed"]) if "passed" in detail else (reward >= 0.75)

            snippet = None
            sub_py = Path(td) / "reproduce.py"
            subprocess.run(["docker", "cp", f"{cname}:/workspace/submission/reproduce.py", str(sub_py)], capture_output=True)
            if sub_py.exists():
                snippet = sub_py.read_text(encoding="utf-8", errors="replace")[:4000]

            return {
                "task_id": task_id,
                "tier": tier,
                "passed": passed,
                "reward": round(reward, 4),
                "score_100": round(reward * 100.0, 2),
                "l1_class_f1": detail.get("l1_class_f1"),
                "l1_trap_rejection_rate": detail.get("l1_trap_rejection_rate"),
                "l1_rv_amp_mae_kms": detail.get("l1_rv_amp_mae_kms"),
                "wall_time_sec": wall_time,
                "verifier_flags": [],
                "reward_detail": detail,
                "script_snippet": snippet,
            }
        finally:
            subprocess.run(["docker", "rm", "-f", cname], capture_output=True)


def upload_results(api_url: str, api_key: str, payload: dict[str, Any]) -> dict[str, Any]:
    url = api_url.rstrip("/") + "/model-benchmark/runs"
    req = urllib.request.Request(
        url,
        data=json.dumps(payload).encode("utf-8"),
        headers={
            "Content-Type": "application/json",
            "Authorization": f"Bearer {api_key}",
        },
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=30) as resp:
        return json.loads(resp.read().decode("utf-8"))


def main() -> int:
    parser = argparse.ArgumentParser(description="Evaluate a Model x Agent Harness on AstroHarbor Harbor v1.0 pilot tasks.")
    parser.add_argument("--model", required=True, help="Evaluated model name (e.g. 'Claude Opus 4')")
    parser.add_argument("--harness", required=True, help="Agent harness name (e.g. 'Claude Code', 'Codex CLI', 'Antigravity')")
    parser.add_argument("--provider", default=None, help="Optional provider override (google/openai/anthropic/deepseek/qwen/zhipu/other)")
    parser.add_argument("--dataset", default="datasets/astro-harbor-toi-rlvr-v1", help="Path to Harbor v1.0 dataset directory")
    parser.add_argument("--mode", choices=("oracle", "nop", "cmd"), default="oracle")
    parser.add_argument("--agent-cmd", default=None, help="Command template when --mode cmd ({container}, {task_dir}, {workspace}, {task_id})")
    parser.add_argument("--tasks", default=None, help="Comma-separated subset of task IDs to run")
    parser.add_argument("--pip-index-url", default=os.environ.get("PIP_INDEX_URL", "https://pypi.tuna.tsinghua.edu.cn/simple"))
    parser.add_argument("--output", default=None, help="Optional JSON output path")
    parser.add_argument("--api-url", default=None, help="AstroHarbor API base URL (e.g. https://astro.deltae.tech/api/v1)")
    parser.add_argument("--api-key", default=os.environ.get("ASTRO_API_KEY"), help="AstroHarbor API key")
    parser.add_argument("--dry-run", action="store_true", help="Do not upload results to server")
    args = parser.parse_args()

    repo = Path(__file__).resolve().parents[1]
    ds_root = Path(args.dataset) if Path(args.dataset).is_absolute() else repo / args.dataset
    selected_ids = [s.strip() for s in args.tasks.split(",")] if args.tasks else [t[0] for t in PILOT_TASKS]
    tier_by_id = dict(PILOT_TASKS)
    selected = [(tid, tier_by_id.get(tid, "T2")) for tid in selected_ids]

    print(f"Preparing Docker images for {len(selected)} Harbor v1.0 tasks...")
    tags = _ensure_images(repo, ds_root, [tid for tid, _ in selected], args.pip_index_url)

    results: list[dict[str, Any]] = []
    for tid, tier in selected:
        tdir = ds_root / tid
        res = evaluate_task_docker(tdir, tid, tier, tags[tid], mode=args.mode, agent_cmd=args.agent_cmd)
        status = "PASS" if res["passed"] else "FAIL"
        print(f"  [{status}] {tid} ({tier}) -> score={res['score_100']:6.2f} | wall={res['wall_time_sec']:.2f}s")
        results.append(res)

    index_score = round(sum(r["score_100"] for r in results) / len(PILOT_TASKS), 2)
    print(f"\nSummary: {args.model} x {args.harness} | solved={sum(1 for r in results if r['passed'])}/{len(results)} | pilot_index={index_score:.2f}")

    payload = {
        "suite_id": ds_root.name,
        "model_name": args.model,
        "agent_harness": args.harness,
        "model_provider": args.provider,
        "eval_mode": "harbor_docker",
        "runs": results,
    }
    if args.output:
        Path(args.output).write_text(json.dumps(payload, indent=2, ensure_ascii=False), encoding="utf-8")
        print(f"Saved report -> {args.output}")

    if not args.dry_run and args.api_url and args.api_key:
        resp = upload_results(args.api_url, args.api_key, payload)
        print(f"Uploaded {resp.get('count', len(results))} runs to {args.api_url}")

    return 0


if __name__ == "__main__":
    sys.exit(main())
