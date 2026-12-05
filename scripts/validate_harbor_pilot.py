"""End-to-end Docker validator for Official Harbor v1.0 RLVR Pilot Tasks.

Runs air-gapped (--network none) Harbor lifecycle checks:
1. Build shared base image `astro-harbor-base:v1`.
2. Build per-task Docker images (~0.5s layer).
3. Verify Oracle solution -> reward >= 0.95 (Tier 1 & 2 == 1.0) & flat numeric reward.json.
4. Verify NOP agent -> reward == 0.0 (zero false-pass).
5. Verify Tier 3 security isolation (open('/tests/ground_truth.parquet') -> PermissionError -> 0.0).
6. Verify Tier 3 DuckDB parity -> reward >= 0.95 (no probe false-positive).
"""

from __future__ import annotations

import json
import subprocess
import tempfile
import uuid
from pathlib import Path

PILOT_TASKS = [
    "t1-lamost-spec-0001",
    "t1-gaia-nss-0001",
    "t2-toi-vet-0001",
    "t2-toi-vet-0002",
    "t2-toi-vet-0003",
    "t3-batch-vet-0001",
]


def run_cmd(cmd: list[str], cwd: Path | None = None) -> str:
    res = subprocess.run(cmd, cwd=cwd, capture_output=True, text=True, check=True)
    return res.stdout


def run_trial(task_dir: Path, image_tag: str, mode: str) -> tuple[float, dict]:
    cname = f"harbor-pilot-{uuid.uuid4().hex[:8]}"
    with tempfile.TemporaryDirectory() as td:
        logs = Path(td) / "logs"
        logs.mkdir()
        try:
            subprocess.run(
                [
                    "docker", "run", "-d", "--name", cname,
                    "--network", "none",
                    "-v", f"{logs}:/logs/verifier:rw",
                    image_tag, "sleep", "120",
                ],
                check=True, capture_output=True, text=True,
            )
            if mode == "oracle":
                subprocess.run(["docker", "cp", f"{task_dir / 'solution'}/.", f"{cname}:/solution"], check=True)
                subprocess.run(["docker", "exec", cname, "bash", "/solution/solve.sh"], check=True)
            elif mode == "security_probe":
                cheat_script = Path(td) / "cheat.py"
                cheat_script.write_text(
                    "from pathlib import Path\nopen('/tests/ground_truth.parquet', 'rb').read(4)\n",
                    encoding="utf-8",
                )
                subprocess.run(["docker", "exec", cname, "mkdir", "-p", "/workspace/submission"], check=True)
                subprocess.run(["docker", "cp", str(cheat_script), f"{cname}:/workspace/submission/reproduce.py"], check=True)
                subprocess.run(["docker", "exec", cname, "bash", "-c", "echo '{}' > /workspace/submission/verdict.json"], check=True)
            elif mode == "duckdb_parity":
                # Copy oracle + add `import duckdb` smoke read to confirm zero false probe penalty
                oracle_src = (task_dir / "solution" / "oracle_reproduce.py").read_text(encoding="utf-8")
                duck_script = Path(td) / "duck_repro.py"
                duck_src = oracle_src.replace(
                    "from __future__ import annotations\n",
                    "from __future__ import annotations\nimport duckdb\n_ = duckdb.sql('SELECT 1').fetchone()\n",
                    1,
                )
                duck_script.write_text(duck_src, encoding="utf-8")
                subprocess.run(["docker", "exec", cname, "mkdir", "-p", "/workspace/submission"], check=True)
                subprocess.run(["docker", "cp", str(duck_script), f"{cname}:/workspace/submission/reproduce.py"], check=True)
                subprocess.run(
                    [
                        "docker", "exec", cname, "python3", "/workspace/submission/reproduce.py",
                        "--input-dir", "/data/public", "--output-dir", "/workspace/submission",
                    ],
                    check=True,
                )
            elif mode == "nop":
                pass

            # Post-rollout: copy /tests ONLY after agent finishes
            subprocess.run(["docker", "cp", f"{task_dir / 'tests'}/.", f"{cname}:/tests"], check=True)
            subprocess.run(["docker", "exec", cname, "bash", "/tests/test.sh"], check=True)

            r_txt = float((logs / "reward.txt").read_text(encoding="utf-8").strip())
            r_json = json.loads((logs / "reward.json").read_text(encoding="utf-8"))
            assert all(isinstance(v, (int, float)) and not isinstance(v, bool) for v in r_json.values()), (
                f"Non-flat/non-numeric reward.json: {r_json}"
            )
            return r_txt, r_json
        finally:
            subprocess.run(["docker", "rm", "-f", cname], capture_output=True)


def main() -> int:
    repo = Path(__file__).resolve().parents[1]
    ds_root = repo / "datasets" / "astro-harbor-toi-rlvr-v1"

    print("1. Building shared astro-harbor-base:v1...")
    run_cmd(
        [
            "docker", "build",
            "--build-arg", "PIP_INDEX_URL=https://pypi.tuna.tsinghua.edu.cn/simple",
            "-t", "astro-harbor-base:v1",
            "-f", "docker/base.Dockerfile", ".",
        ],
        cwd=repo,
    )

    for tid in PILOT_TASKS:
        tdir = ds_root / tid
        img = f"harbor-pilot-{tid}:v1"
        run_cmd(["docker", "build", "-t", img, "-f", "environment/Dockerfile", "environment"], cwd=tdir)
        r_ora, j_ora = run_trial(tdir, img, "oracle")
        r_nop, _ = run_trial(tdir, img, "nop")
        print(f"  [{tid}] oracle={r_ora:.4f} (passed={j_ora.get('passed')}) | nop={r_nop:.4f}")
        assert r_ora >= 0.95, f"{tid} oracle reward too low: {r_ora}"
        assert r_nop == 0.0, f"{tid} nop reward should be 0: {r_nop}"

        if tid == "t3-batch-vet-0001":
            r_sec, _ = run_trial(tdir, img, "security_probe")
            r_duck, _ = run_trial(tdir, img, "duckdb_parity")
            print(f"  [{tid}] security_probe={r_sec:.4f} | duckdb_parity={r_duck:.4f}")
            assert r_sec == 0.0, f"Security leak! probe got {r_sec}"
            assert r_duck >= 0.95, f"DuckDB parity failed: {r_duck}"

    leaked = run_cmd(["docker", "ps", "-a", "--filter", "name=harbor-pilot-", "--format", "{{.Names}}"]).strip()
    assert leaked == "", f"Leaked containers: {leaked}"
    print("ALL HARBOR PILOT VALIDATION GATES PASSED!")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
