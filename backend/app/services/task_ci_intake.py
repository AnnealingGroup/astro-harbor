"""Internal Git intake dispatcher for Astro task-authoring quality CI.

Pushes sanitized, unpacked task packages to the configured internal CI repository
on branch `submissions/pkg-<id>-<slug>` to trigger automated Harbor validation CI.
Internal Git URLs, tokens, branches, and commit SHAs are never exposed to contestants.
"""

from __future__ import annotations

import json
import logging
import os
import re
import shutil
import subprocess
import tempfile
from pathlib import Path
from urllib.parse import quote, urlsplit, urlunsplit

logger = logging.getLogger(__name__)


def _build_auth_repo_url(repo_url: str, user: str, token: str) -> str:
    parsed = urlsplit(repo_url)
    host = parsed.hostname or "127.0.0.1"
    port = f":{parsed.port}" if parsed.port else ""
    auth = f"{quote(user, safe='')}:{quote(token, safe='')}@" if token else ""
    return urlunsplit((parsed.scheme, f"{auth}{host}{port}", parsed.path, parsed.query, parsed.fragment))


def _sanitize_err(text: str, token: str) -> str:
    if token and token in text:
        text = text.replace(token, "<REDACTED>")
    return text.strip()[-400:]


def _run_git(args: list[str], cwd: Path, token: str, timeout: int = 60) -> str:
    env = os.environ.copy()
    env["GIT_TERMINAL_PROMPT"] = "0"
    proc = subprocess.run(
        ["git", *args],
        cwd=str(cwd),
        env=env,
        capture_output=True,
        text=True,
        timeout=timeout,
        check=False,
    )
    if proc.returncode != 0:
        detail = _sanitize_err(proc.stderr or proc.stdout or f"rc={proc.returncode}", token)
        raise RuntimeError(f"git {' '.join(args[:2])} failed: {detail}")
    return proc.stdout.strip()


def push_task_package_to_ci(
    *,
    repo_url: str,
    git_user: str,
    git_token: str,
    callback_url: str,
    package_id: int,
    task_slug: str,
    target_track: str,
    title: str,
    package_sha256: str,
    files: dict[str, bytes],
    pipeline_config: dict[str, object] | None = None,
    pipeline_config_version: int | None = None,
) -> tuple[str, str]:
    """Commit unpacked task package to a dedicated branch and push to internal Forgejo."""
    if not repo_url or not git_token:
        raise RuntimeError("Internal CI Git repository URL or token is not configured")

    safe_slug = re.sub(r"[^a-z0-9-]+", "-", task_slug.lower()).strip("-")[:48] or f"task-{package_id}"
    branch = f"submissions/pkg-{package_id}-{safe_slug}"
    auth_url = _build_auth_repo_url(repo_url, git_user or "oushigang", git_token)

    tmp_dir = Path(tempfile.mkdtemp(prefix=f"astro_ci_intake_{package_id}_"))
    try:
        repo_dir = tmp_dir / "repo"
        _run_git(["clone", "--depth", "1", "--branch", "main", auth_url, str(repo_dir)], cwd=tmp_dir, token=git_token)
        _run_git(["config", "user.name", "Annealing CI Intake"], cwd=repo_dir, token=git_token)
        _run_git(["config", "user.email", "ci-intake@annealing.cn"], cwd=repo_dir, token=git_token)
        _run_git(["checkout", "-B", branch], cwd=repo_dir, token=git_token)

        sub_dir = repo_dir / "submissions" / f"pkg-{package_id}"
        if sub_dir.exists():
            shutil.rmtree(sub_dir)
        task_dir = sub_dir / "task"
        task_dir.mkdir(parents=True, exist_ok=True)

        meta: dict[str, object] = {
            "package_id": package_id,
            "task_slug": safe_slug,
            "target_track": target_track,
            "title": title,
            "package_sha256": package_sha256,
            "callback_url": callback_url,
        }
        if pipeline_config is not None:
            meta["pipeline_config"] = pipeline_config
        if pipeline_config_version is not None:
            meta["pipeline_config_version"] = pipeline_config_version
        (sub_dir / "meta.json").write_text(json.dumps(meta, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

        for rel_path, content in files.items():
            target = (task_dir / rel_path).resolve()
            if not str(target).startswith(str(task_dir.resolve()) + os.sep):
                raise ValueError(f"Unsafe path rejected during CI intake: {rel_path}")
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(content)

        _run_git(["add", "-A"], cwd=repo_dir, token=git_token)
        _run_git(
            ["commit", "-m", f"intake(pkg-{package_id}): {safe_slug} ({target_track})"],
            cwd=repo_dir,
            token=git_token,
        )
        commit_sha = _run_git(["rev-parse", "--short", "HEAD"], cwd=repo_dir, token=git_token)
        _run_git(["push", "--force", "origin", branch], cwd=repo_dir, token=git_token, timeout=90)
        logger.info("Dispatched task package #%s to internal CI branch %s @ %s", package_id, branch, commit_sha)
        return branch, commit_sha
    finally:
        shutil.rmtree(tmp_dir, ignore_errors=True)


def push_solution_eval_to_ci(
    *,
    repo_url: str,
    git_user: str,
    git_token: str,
    callback_url: str,
    solution_submission_id: int,
    task_submission_id: int,
    task_slug: str,
    solution_sha256: str,
    files: dict[str, bytes],
) -> tuple[str, str]:
    """Commit original task package with replacement solution/ to internal Forgejo for isolated verifier scoring."""
    if not repo_url or not git_token:
        raise RuntimeError("Internal CI Git repository URL or token is not configured")

    safe_slug = re.sub(r"[^a-z0-9-]+", "-", task_slug.lower()).strip("-")[:40] or f"task-{task_submission_id}"
    branch = f"submissions/sol-{solution_submission_id}-{safe_slug}"
    auth_url = _build_auth_repo_url(repo_url, git_user or "oushigang", git_token)

    tmp_dir = Path(tempfile.mkdtemp(prefix=f"astro_sol_ci_{solution_submission_id}_"))
    try:
        repo_dir = tmp_dir / "repo"
        _run_git(["clone", "--depth", "1", "--branch", "main", auth_url, str(repo_dir)], cwd=tmp_dir, token=git_token)
        _run_git(["config", "user.name", "Annealing CI Intake"], cwd=repo_dir, token=git_token)
        _run_git(["config", "user.email", "ci-intake@annealing.cn"], cwd=repo_dir, token=git_token)
        _run_git(["checkout", "-B", branch], cwd=repo_dir, token=git_token)

        sub_dir = repo_dir / "submissions" / f"sol-{solution_submission_id}"
        if sub_dir.exists():
            shutil.rmtree(sub_dir)
        task_dir = sub_dir / "task"
        task_dir.mkdir(parents=True, exist_ok=True)

        meta: dict[str, object] = {
            "mode": "solution_eval",
            "solution_submission_id": solution_submission_id,
            "task_submission_id": task_submission_id,
            "task_slug": safe_slug,
            "solution_sha256": solution_sha256,
            "callback_url": callback_url,
        }
        (sub_dir / "meta.json").write_text(json.dumps(meta, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

        for rel_path, content in files.items():
            target = (task_dir / rel_path).resolve()
            if not str(target).startswith(str(task_dir.resolve()) + os.sep):
                raise ValueError(f"Unsafe path rejected during solution CI intake: {rel_path}")
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(content)

        _run_git(["add", "-A"], cwd=repo_dir, token=git_token)
        _run_git(
            ["commit", "-m", f"intake(sol-{solution_submission_id}): task #{task_submission_id} ({safe_slug})"],
            cwd=repo_dir,
            token=git_token,
        )
        commit_sha = _run_git(["rev-parse", "--short", "HEAD"], cwd=repo_dir, token=git_token)
        _run_git(["push", "--force", "origin", branch], cwd=repo_dir, token=git_token, timeout=90)
        logger.info(
            "Dispatched solution #%s for task #%s to internal CI branch %s @ %s",
            solution_submission_id,
            task_submission_id,
            branch,
            commit_sha,
        )
        return branch, commit_sha
    finally:
        shutil.rmtree(tmp_dir, ignore_errors=True)
