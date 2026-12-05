"""Three-stage zero-trust sandbox runners (Docker air-gapped & restricted local subprocess)."""

from __future__ import annotations

import json
import os
import shutil
import subprocess
import tempfile
import time
import uuid
from dataclasses import dataclass, field
from pathlib import Path

SANDBOX_IMAGE = os.environ.get("ASTRO_HARBOR_SANDBOX_IMAGE", "astro-harbor-sandbox:v1")

_WRAPPER_CODE = '''
import builtins, json, os, pathlib, runpy, sys

accessed = set()
_orig_open = builtins.open

def _tracked_open(file, *args, **kwargs):
    try:
        p = os.fspath(file)
        if isinstance(p, bytes):
            p = p.decode("utf-8", errors="ignore")
        accessed.add(os.path.abspath(p))
    except Exception:
        pass
    return _orig_open(file, *args, **kwargs)

builtins.open = _tracked_open

try:
    import pyarrow.parquet as _pq
    _orig_pq_read = _pq.read_table
    def _tracked_pq_read(source, *args, **kwargs):
        try:
            accessed.add(os.path.abspath(os.fspath(source)))
        except Exception:
            pass
        return _orig_pq_read(source, *args, **kwargs)
    _pq.read_table = _tracked_pq_read
except Exception:
    pass

script_path = sys.argv[1]
out_dir = sys.argv[2]
audit_path = sys.argv[3]
sys.argv = [script_path, "--input-dir", sys.argv[4], "--output-dir", out_dir]

exit_code = 0
try:
    runpy.run_path(script_path, run_name="__main__")
except SystemExit as e:
    exit_code = int(e.code) if isinstance(e.code, int) else 0
finally:
    try:
        pathlib.Path(audit_path).write_text(json.dumps(sorted(accessed)), encoding="utf-8")
    except Exception:
        pass
sys.exit(exit_code)
'''


@dataclass
class SandboxRunResult:
    success: bool
    output_dir: Path
    verdict_data: dict | None = None
    accessed_files: list[str] = field(default_factory=list)
    stdout: str = ""
    stderr: str = ""
    exit_code: int = -1
    duration_sec: float = 0.0
    sandbox_mode: str = "restricted_subprocess"
    timed_out: bool = False


class BaseSandbox:
    def run_reproduce(
        self,
        script_path: Path,
        input_dir: Path,
        timeout_sec: int = 60,
        memory_mb: int = 4096,
    ) -> SandboxRunResult:
        raise NotImplementedError


class RestrictedSubprocessSandbox(BaseSandbox):
    """Isolated local subprocess fallback with clean environment, no proxies, and isolated output dir."""

    def __init__(self, python_bin: str | None = None) -> None:
        import sys
        self.python_bin = python_bin or sys.executable

    def run_reproduce(
        self,
        script_path: Path,
        input_dir: Path,
        timeout_sec: int = 60,
        memory_mb: int = 4096,
    ) -> SandboxRunResult:
        start = time.monotonic()
        work_root = Path(tempfile.mkdtemp(prefix="astro_sub_"))
        out_dir = work_root / "out"
        out_dir.mkdir(parents=True, exist_ok=True)
        local_script = work_root / "reproduce.py"
        shutil.copy2(script_path, local_script)
        wrapper = work_root / "_runner_wrapper.py"
        wrapper.write_text(_WRAPPER_CODE, encoding="utf-8")
        audit_file = work_root / "accessed_files.json"

        safe_env = {
            "PATH": os.environ.get("PATH", "/usr/bin:/bin"),
            "LANG": "C.UTF-8",
            "LC_ALL": "C.UTF-8",
            "PYTHONDONTWRITEBYTECODE": "1",
            "MPLCONFIGDIR": str(work_root / "mpl"),
            "HOME": str(work_root),
            # Strip proxy & network hints
            "HTTP_PROXY": "",
            "HTTPS_PROXY": "",
            "ALL_PROXY": "",
            "http_proxy": "",
            "https_proxy": "",
            "all_proxy": "",
        }
        (work_root / "mpl").mkdir(exist_ok=True)

        cmd = [
            self.python_bin,
            str(wrapper),
            str(local_script),
            str(out_dir),
            str(audit_file),
            str(input_dir.resolve()),
        ]
        timed_out = False
        try:
            proc = subprocess.run(
                cmd,
                cwd=str(work_root),
                env=safe_env,
                capture_output=True,
                text=True,
                timeout=timeout_sec,
            )
            exit_code = proc.returncode
            stdout, stderr = proc.stdout, proc.stderr
        except subprocess.TimeoutExpired as exc:
            timed_out = True
            exit_code = -9
            stdout = (exc.stdout or "") if isinstance(exc.stdout, str) else ""
            stderr = f"Sandbox execution timed out after {timeout_sec}s"

        duration = time.monotonic() - start
        accessed: list[str] = []
        if audit_file.exists():
            try:
                raw_acc = json.loads(audit_file.read_text(encoding="utf-8"))
                in_prefix = str(input_dir.resolve())
                accessed = [
                    str(Path(p).relative_to(in_prefix))
                    for p in raw_acc
                    if p.startswith(in_prefix)
                ]
            except Exception:
                accessed = []

        verdict_path = out_dir / "verdict.json"
        verdict_data = None
        if exit_code == 0 and verdict_path.exists():
            try:
                verdict_data = json.loads(verdict_path.read_text(encoding="utf-8"))
            except Exception:
                verdict_data = None

        return SandboxRunResult(
            success=(exit_code == 0 and verdict_data is not None and not timed_out),
            output_dir=work_root,
            verdict_data=verdict_data,
            accessed_files=accessed,
            stdout=stdout[-4000:],
            stderr=stderr[-4000:],
            exit_code=exit_code,
            duration_sec=round(duration, 3),
            sandbox_mode="restricted_subprocess",
            timed_out=timed_out,
        )


class DockerSandbox(BaseSandbox):
    """Air-gapped read-only Docker container sandbox (--network none, --cap-drop ALL, never mounts ground_truth)."""

    def __init__(self, image: str = SANDBOX_IMAGE) -> None:
        self.image = image

    @staticmethod
    def is_available(image: str = SANDBOX_IMAGE) -> bool:
        try:
            res = subprocess.run(
                ["docker", "image", "inspect", image],
                capture_output=True,
                text=True,
                timeout=5,
            )
            return res.returncode == 0
        except Exception:
            return False

    def run_reproduce(
        self,
        script_path: Path,
        input_dir: Path,
        timeout_sec: int = 60,
        memory_mb: int = 4096,
    ) -> SandboxRunResult:
        start = time.monotonic()
        work_root = Path(tempfile.mkdtemp(prefix="astro_dkr_"))
        out_dir = work_root / "out"
        out_dir.mkdir(parents=True, exist_ok=True)
        os.chmod(work_root, 0o755)
        os.chmod(out_dir, 0o777)

        local_script = work_root / "reproduce.py"
        shutil.copy2(script_path, local_script)
        os.chmod(local_script, 0o644)

        wrapper = work_root / "_runner_wrapper.py"
        wrapper.write_text(_WRAPPER_CODE, encoding="utf-8")
        os.chmod(wrapper, 0o644)

        audit_file = work_root / "accessed_files.json"
        audit_file.write_text("[]", encoding="utf-8")
        os.chmod(audit_file, 0o666)

        cname = f"astro-sandbox-{uuid.uuid4().hex[:12]}"
        cmd = [
            "docker",
            "run",
            "--rm",
            "--name",
            cname,
            "--network",
            "none",
            "--read-only",
            "--cap-drop",
            "ALL",
            "--security-opt",
            "no-new-privileges:true",
            "--pids-limit",
            "64",
            "--memory",
            f"{memory_mb}m",
            "--cpus",
            "2",
            "--user",
            "65534:65534",
            "--tmpfs",
            "/tmp:rw,noexec,nosuid,size=256m",
            "-e",
            "MPLCONFIGDIR=/tmp/mpl",
            "-e",
            "HOME=/tmp",
            "-v",
            f"{str(input_dir.resolve())}:/data/input:ro",
            "-v",
            f"{str(local_script.resolve())}:/workspace/reproduce.py:ro",
            "-v",
            f"{str(wrapper.resolve())}:/workspace/_runner_wrapper.py:ro",
            "-v",
            f"{str(out_dir.resolve())}:/workspace/out:rw",
            "-v",
            f"{str(audit_file.resolve())}:/workspace/accessed_files.json:rw",
            self.image,
            "python3",
            "/workspace/_runner_wrapper.py",
            "/workspace/reproduce.py",
            "/workspace/out",
            "/workspace/accessed_files.json",
            "/data/input",
        ]

        timed_out = False
        try:
            proc = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout_sec)
            exit_code = proc.returncode
            stdout, stderr = proc.stdout, proc.stderr
        except subprocess.TimeoutExpired as exc:
            timed_out = True
            exit_code = -9
            stdout = (exc.stdout or "") if isinstance(exc.stdout, str) else ""
            stderr = f"Docker sandbox timed out after {timeout_sec}s"
            subprocess.run(["docker", "rm", "-f", cname], capture_output=True, timeout=10)
        finally:
            # Ensure zero zombie container leaks
            subprocess.run(["docker", "rm", "-f", cname], capture_output=True, timeout=5)

        duration = time.monotonic() - start
        accessed: list[str] = []
        if audit_file.exists():
            try:
                raw_acc = json.loads(audit_file.read_text(encoding="utf-8"))
                accessed = [
                    p[len("/data/input/"):]
                    for p in raw_acc
                    if p.startswith("/data/input/")
                ]
            except Exception:
                accessed = []

        verdict_path = out_dir / "verdict.json"
        verdict_data = None
        if exit_code == 0 and verdict_path.exists():
            try:
                verdict_data = json.loads(verdict_path.read_text(encoding="utf-8"))
            except Exception:
                verdict_data = None

        return SandboxRunResult(
            success=(exit_code == 0 and verdict_data is not None and not timed_out),
            output_dir=work_root,
            verdict_data=verdict_data,
            accessed_files=accessed,
            stdout=stdout[-4000:],
            stderr=stderr[-4000:],
            exit_code=exit_code,
            duration_sec=round(duration, 3),
            sandbox_mode="docker",
            timed_out=timed_out,
        )


class BubblewrapSandbox(BaseSandbox):
    """Lightweight Linux kernel-namespace sandbox (--unshare-net --unshare-pid --ro-bind / /)."""

    _probe_cached: bool | None = None

    def __init__(self, python_bin: str | None = None) -> None:
        import sys
        self.python_bin = python_bin or sys.executable

    @classmethod
    def is_available(cls) -> bool:
        if cls._probe_cached is not None:
            return cls._probe_cached
        if not shutil.which("bwrap"):
            cls._probe_cached = False
            return False
        try:
            res = subprocess.run(
                [
                    "bwrap",
                    "--unshare-net",
                    "--ro-bind",
                    "/",
                    "/",
                    "--dev",
                    "/dev",
                    "--proc",
                    "/proc",
                    "--tmpfs",
                    "/tmp",
                    "--die-with-parent",
                    "/bin/true",
                ],
                capture_output=True,
                text=True,
                timeout=3,
                check=False,
            )
            cls._probe_cached = res.returncode == 0
        except Exception:
            cls._probe_cached = False
        return cls._probe_cached

    def run_reproduce(
        self,
        script_path: Path,
        input_dir: Path,
        timeout_sec: int = 60,
        memory_mb: int = 4096,
    ) -> SandboxRunResult:
        start = time.monotonic()
        work_root = Path(tempfile.mkdtemp(prefix="astro_bwrap_"))
        out_dir = work_root / "out"
        out_dir.mkdir(parents=True, exist_ok=True)
        local_script = work_root / "reproduce.py"
        shutil.copy2(script_path, local_script)
        wrapper = work_root / "_runner_wrapper.py"
        wrapper.write_text(_WRAPPER_CODE, encoding="utf-8")
        audit_file = work_root / "accessed_files.json"
        audit_file.write_text("[]", encoding="utf-8")
        (work_root / "mpl").mkdir(exist_ok=True)

        safe_env = {
            "PATH": os.environ.get("PATH", "/usr/bin:/bin"),
            "LANG": "C.UTF-8",
            "LC_ALL": "C.UTF-8",
            "PYTHONDONTWRITEBYTECODE": "1",
            "MPLCONFIGDIR": "/workspace/mpl",
            "HOME": "/workspace",
            "HTTP_PROXY": "",
            "HTTPS_PROXY": "",
            "ALL_PROXY": "",
            "http_proxy": "",
            "https_proxy": "",
            "all_proxy": "",
        }

        cmd = [
            "bwrap",
            "--unshare-net",
            "--unshare-pid",
            "--unshare-ipc",
            "--unshare-uts",
            "--die-with-parent",
            "--ro-bind",
            "/",
            "/",
            "--dev",
            "/dev",
            "--proc",
            "/proc",
            "--tmpfs",
            "/tmp",
            "--ro-bind",
            str(input_dir.resolve()),
            "/data/input",
            "--bind",
            str(work_root.resolve()),
            "/workspace",
            "--chdir",
            "/workspace",
            self.python_bin,
            "/workspace/_runner_wrapper.py",
            "/workspace/reproduce.py",
            "/workspace/out",
            "/workspace/accessed_files.json",
            "/data/input",
        ]

        timed_out = False
        try:
            proc = subprocess.run(
                cmd,
                env=safe_env,
                capture_output=True,
                text=True,
                timeout=timeout_sec,
            )
            exit_code = proc.returncode
            stdout, stderr = proc.stdout, proc.stderr
        except subprocess.TimeoutExpired as exc:
            timed_out = True
            exit_code = -9
            stdout = (exc.stdout or "") if isinstance(exc.stdout, str) else ""
            stderr = f"Bubblewrap sandbox timed out after {timeout_sec}s"

        duration = time.monotonic() - start
        accessed: list[str] = []
        if audit_file.exists():
            try:
                raw_acc = json.loads(audit_file.read_text(encoding="utf-8"))
                accessed = [
                    p[len("/data/input/"):]
                    for p in raw_acc
                    if p.startswith("/data/input/")
                ]
            except Exception:
                accessed = []

        verdict_path = out_dir / "verdict.json"
        verdict_data = None
        if exit_code == 0 and verdict_path.exists():
            try:
                verdict_data = json.loads(verdict_path.read_text(encoding="utf-8"))
            except Exception:
                verdict_data = None

        return SandboxRunResult(
            success=(exit_code == 0 and verdict_data is not None and not timed_out),
            output_dir=work_root,
            verdict_data=verdict_data,
            accessed_files=accessed,
            stdout=stdout[-4000:],
            stderr=stderr[-4000:],
            exit_code=exit_code,
            duration_sec=round(duration, 3),
            sandbox_mode="bubblewrap",
            timed_out=timed_out,
        )


def get_sandbox(prefer_docker: bool = True) -> BaseSandbox:
    if prefer_docker and DockerSandbox.is_available():
        return DockerSandbox()
    if BubblewrapSandbox.is_available():
        return BubblewrapSandbox()
    return RestrictedSubprocessSandbox()
