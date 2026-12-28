"""Server-side runner for the astro-triage-bench v3 two-stage blind verifier.

The verifier itself (``tests/evaluate.py``) is executed as root so it can keep
``tests/blind_sky`` and ``truth.json`` root-only before dropping each untrusted
prediction subprocess to uid/gid 65534 with a libseccomp socket/io_uring ban.
The web service does not run as root; when needed it calls the evaluator
through the host's passwordless ``sudo -n`` grant for the ``ubuntu`` account.
"""

from __future__ import annotations

import base64
import json
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path
from typing import Any

BENCH_V3_TRACKS: tuple[str, ...] = ("exoplanet-triage", "compact-object-triage")
BENCH_V3_TRACK_META: dict[str, dict[str, Any]] = {
    "exoplanet-triage": {
        "track_id": "exoplanet-triage",
        "label": "Track A · exoplanet-triage",
        "title": "兴隆系外行星巡天分诊",
        "top_k": 12,
        "physics_key": "radius_rearth",
        "weights": {"rank": 0.55, "physics": 0.25, "calibration": 0.20},
    },
    "compact-object-triage": {
        "track_id": "compact-object-triage",
        "label": "Track B · compact-object-triage",
        "title": "Gaia DR4 致密天体分诊",
        "top_k": 5,
        "physics_key": "fm_msun",
        "weights": {"rank": 0.70, "physics": 0.10, "calibration": 0.20},
    },
}


def run_bench_v3_evaluation_remote(
    script_path: str | Path,
    track: str,
    remote_url: str,
    remote_token: str,
    timeout_sec: int = 600,
) -> dict[str, Any]:
    """Dispatch bench v3 evaluation to a remote astro-eval-worker node."""
    import httpx

    if track not in BENCH_V3_TRACKS:
        raise ValueError(f"unsupported bench v3 track: {track}")
    source = Path(script_path)
    if not source.is_file():
        raise FileNotFoundError(f"submission script not found: {source}")

    payload = {
        "track": track,
        "script_b64": base64.b64encode(source.read_bytes()).decode("ascii"),
        "timeout_sec": int(timeout_sec),
    }
    url = remote_url.rstrip("/") + "/v1/evaluate/bench-v3"
    headers = {"Authorization": f"Bearer {remote_token}"}
    resp = httpx.post(
        url,
        json=payload,
        headers=headers,
        timeout=httpx.Timeout(connect=15.0, read=float(timeout_sec) + 30.0, write=30.0, pool=15.0),
    )
    if resp.status_code >= 400:
        raise RuntimeError(f"remote eval worker HTTP {resp.status_code}: {resp.text[:300]}")
    report = resp.json()
    if not isinstance(report, dict) or "reward" not in report:
        raise RuntimeError("remote eval worker returned a malformed report")
    return report


def run_bench_v3_evaluation(
    script_path: str | Path,
    track: str,
    bench_v3_dir: str | Path,
    timeout_sec: int = 600,
    python_bin: str | None = None,
    remote_url: str | None = None,
    remote_token: str | None = None,
) -> dict[str, Any]:
    """Run the real isolated v3 verifier and return its ``report.json`` payload.

    Raises on infrastructure/sandbox failure; a contract/cheating rejection is
    represented by the verifier's own ``{"reward": 0.0, "status": "rejected"}``
    report.
    """
    if track not in BENCH_V3_TRACKS:
        raise ValueError(f"unsupported bench v3 track: {track}")
    if remote_url:
        return run_bench_v3_evaluation_remote(
            script_path=script_path,
            track=track,
            remote_url=remote_url,
            remote_token=remote_token or "",
            timeout_sec=timeout_sec,
        )
    source = Path(script_path)
    if not source.is_file():
        raise FileNotFoundError(f"submission script not found: {source}")

    base = Path(bench_v3_dir) / track
    public_dir = base / "environment" / "data"
    blind_dir = base / "tests" / "blind_sky"
    evaluator = base / "tests" / "evaluate.py"

    tmp_dir = Path(tempfile.mkdtemp(prefix="astro_bench_v3_"))
    try:
        tmp_dir.chmod(0o755)
        staged_script = tmp_dir / "predict.py"
        shutil.copyfile(source, staged_script)
        staged_script.chmod(0o644)
        logs_dir = tmp_dir / "logs"
        python_exe = python_bin or sys.executable
        cmd = [
            python_exe,
            "-I",
            str(evaluator),
            str(staged_script),
            str(public_dir),
            str(blind_dir),
            str(logs_dir),
        ]
        if os.geteuid() != 0:
            cmd = ["sudo", "-n", *cmd]
        proc = subprocess.run(
            cmd,
            cwd=str(tmp_dir),
            capture_output=True,
            text=True,
            timeout=timeout_sec,
            check=False,
        )
        report_path = logs_dir / "report.json"
        if not report_path.is_file():
            detail = (proc.stderr or proc.stdout or "").strip()[-500:]
            raise RuntimeError(
                f"bench v3 evaluator produced no report (rc={proc.returncode}): {detail}"
            )
        report = json.loads(report_path.read_text(encoding="utf-8"))
        if not isinstance(report, dict) or "reward" not in report:
            raise RuntimeError("bench v3 evaluator returned a malformed report")
        return report
    finally:
        shutil.rmtree(tmp_dir, ignore_errors=True)
