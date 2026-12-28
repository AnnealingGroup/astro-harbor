"""Versioned backend release & rollback management for non-public/governed assets:
  1. Official two private competition tasks (`exoplanet-triage`, `compact-object-triage`)
  2. Private evaluation pipeline (`eval_pipeline`: runtime ref + L0-L5 config snapshots)
  3. Legal documents (`legal_document`: Privacy Policy & Terms of Service)

All write/publish/rollback operations are strictly admin-only and auditable.
Public endpoints only consume public-safe overlays (never private blind-test files or secrets).
"""

from __future__ import annotations

import asyncio
import copy
import hashlib
import json
import os
import re
from pathlib import Path
from typing import Any

from fastapi import HTTPException
from sqlalchemy import desc, select
from sqlalchemy.ext.asyncio import AsyncSession

from backend.app.config import settings
from backend.app.db.models import ManagedAssetRelease, utcnow

ASSET_TYPE_OFFICIAL_TASK = "official_task"
ASSET_TYPE_EVAL_PIPELINE = "eval_pipeline"
ASSET_TYPE_LEGAL_DOCUMENT = "legal_document"

EVAL_PIPELINE_KEY = "gaia_eval_pipeline"
LEGAL_DOCUMENT_KEY = "platform_legal"

OFFICIAL_TASK_SLUGS: tuple[str, ...] = (
    "exoplanet-triage",
    "compact-object-triage",
)

DEFAULT_OFFICIAL_TASKS: dict[str, dict[str, Any]] = {
    "exoplanet-triage": {
        "slug": "exoplanet-triage",
        "competition": "astro-triage-bench-v3",
        "title": "Track A · Exoplanet Triage（两阶段 predict.py 盲测）",
        "top_k": 12,
        "physics_key": "radius_rearth",
        "weights": {"rank": 0.55, "physics": 0.25, "calibration": 0.20},
        "budget_hours": 4.0,
        "submission_mode": "inline_script",
        "required_files": ["predict.py (--stage scout / --stage final CLI)"],
        "sandbox_mode": "seccomp_nobody_bench_v3",
        "is_active_track": True,
        "data_version_sha256": "v3-builtin",
    },
    "compact-object-triage": {
        "slug": "compact-object-triage",
        "competition": "astro-triage-bench-v3",
        "title": "Track B · Compact Object Triage（两阶段 predict.py 盲测）",
        "top_k": 5,
        "physics_key": "fm_msun",
        "weights": {"rank": 0.70, "physics": 0.10, "calibration": 0.20},
        "budget_hours": 4.0,
        "submission_mode": "inline_script",
        "required_files": ["predict.py (--stage scout / --stage final CLI)"],
        "sandbox_mode": "seccomp_nobody_bench_v3",
        "is_active_track": True,
        "data_version_sha256": "v3-builtin",
    },
}

_VERSION_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$")
_GIT_REF_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._/-]{0,127}$")
_SAFE_FILENAME_RE = re.compile(r"[^A-Za-z0-9._-]+")

PUBLIC_OFFICIAL_TASK_FIELDS = {
    "slug",
    "competition",
    "title",
    "top_k",
    "physics_key",
    "weights",
    "budget_hours",
    "submission_mode",
    "required_files",
    "sandbox_mode",
    "is_active_track",
    "data_version_sha256",
    "public_summary",
}


def canonical_payload_sha256(payload: dict[str, Any]) -> str:
    raw = json.dumps(payload, sort_keys=True, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    return hashlib.sha256(raw).hexdigest()


def validate_version_tag(version: str) -> str:
    cleaned = (version or "").strip()
    if not cleaned or not _VERSION_RE.match(cleaned) or ".." in cleaned:
        raise HTTPException(
            status_code=422,
            detail="Invalid version tag: use 1-64 chars of [A-Za-z0-9._-], starting with alphanumeric, no '..'",
        )
    return cleaned


def validate_git_ref(ref: str) -> str:
    cleaned = (ref or "").strip()
    if (
        not cleaned
        or not _GIT_REF_RE.match(cleaned)
        or ".." in cleaned
        or cleaned.startswith("-")
        or cleaned.endswith("/")
        or "//" in cleaned
    ):
        raise HTTPException(
            status_code=422,
            detail="Invalid git_ref: use safe branch/tag/commit ref without '..' or shell characters",
        )
    return cleaned


def validate_official_task_slug(slug: str) -> str:
    cleaned = (slug or "").strip().lower()
    if cleaned not in OFFICIAL_TASK_SLUGS:
        raise HTTPException(
            status_code=404,
            detail=f"Unknown official task '{slug}'. Supported official tasks: {', '.join(OFFICIAL_TASK_SLUGS)}",
        )
    return cleaned


def serialize_release(row: ManagedAssetRelease, *, include_payload: bool = True) -> dict[str, Any]:
    out: dict[str, Any] = {
        "id": row.id,
        "asset_type": row.asset_type,
        "asset_key": row.asset_key,
        "version": row.version,
        "status": row.status,
        "is_active": bool(row.is_active),
        "has_artifact": bool(row.artifact_uri),
        "artifact_sha256": row.artifact_sha256,
        "release_notes": row.release_notes or "",
        "created_by": row.created_by,
        "published_by": row.published_by,
        "created_at": row.created_at.isoformat() if row.created_at else None,
        "published_at": row.published_at.isoformat() if row.published_at else None,
    }
    if include_payload:
        out["payload"] = copy.deepcopy(row.payload_json or {})
    return out


async def get_active_release(
    session: AsyncSession,
    asset_type: str,
    asset_key: str,
) -> ManagedAssetRelease | None:
    stmt = (
        select(ManagedAssetRelease)
        .where(
            ManagedAssetRelease.asset_type == asset_type,
            ManagedAssetRelease.asset_key == asset_key,
            ManagedAssetRelease.is_active == True,  # noqa: E712
        )
        .order_by(desc(ManagedAssetRelease.published_at), desc(ManagedAssetRelease.id))
        .limit(1)
    )
    return (await session.execute(stmt)).scalar_one_or_none()


async def get_release_by_version(
    session: AsyncSession,
    asset_type: str,
    asset_key: str,
    version: str,
) -> ManagedAssetRelease | None:
    stmt = (
        select(ManagedAssetRelease)
        .where(
            ManagedAssetRelease.asset_type == asset_type,
            ManagedAssetRelease.asset_key == asset_key,
            ManagedAssetRelease.version == version,
        )
        .limit(1)
    )
    return (await session.execute(stmt)).scalar_one_or_none()


async def list_releases(
    session: AsyncSession,
    asset_type: str,
    asset_key: str | None = None,
    *,
    limit: int = 50,
) -> list[ManagedAssetRelease]:
    stmt = select(ManagedAssetRelease).where(ManagedAssetRelease.asset_type == asset_type)
    if asset_key is not None:
        stmt = stmt.where(ManagedAssetRelease.asset_key == asset_key)
    stmt = stmt.order_by(desc(ManagedAssetRelease.created_at), desc(ManagedAssetRelease.id)).limit(limit)
    return list((await session.execute(stmt)).scalars().all())


async def create_release(
    session: AsyncSession,
    *,
    asset_type: str,
    asset_key: str,
    version: str,
    payload: dict[str, Any],
    release_notes: str,
    actor: str,
    publish: bool = False,
    artifact_uri: str | None = None,
    artifact_sha256: str | None = None,
) -> tuple[ManagedAssetRelease, bool, dict[str, Any] | None]:
    """Create a versioned release idempotently.

    Returns (release_row, idempotent_hit, previous_active_summary).
    If the exact (asset_type, asset_key, version) already exists with the same payload digest,
    returns idempotent_hit=True (and activates it if publish=True and not yet active).
    If it exists with a different payload, raises 409 Conflict.
    """
    ver = validate_version_tag(version)
    digest = artifact_sha256 or canonical_payload_sha256(payload)
    existing = await get_release_by_version(session, asset_type, asset_key, ver)
    prev_active = await get_active_release(session, asset_type, asset_key)
    prev_summary = serialize_release(prev_active, include_payload=False) if prev_active else None

    if existing is not None:
        existing_digest = canonical_payload_sha256(existing.payload_json or {})
        incoming_digest = canonical_payload_sha256(payload)
        if existing_digest != incoming_digest:
            raise HTTPException(
                status_code=409,
                detail=f"Release version '{ver}' already exists for {asset_type}/{asset_key} with different content; bump the version tag",
            )
        if publish and not existing.is_active:
            existing, prev_summary = await publish_release(
                session,
                asset_type=asset_type,
                asset_key=asset_key,
                version=ver,
                actor=actor,
            )
        return existing, True, prev_summary

    now = utcnow()
    row = ManagedAssetRelease(
        asset_type=asset_type,
        asset_key=asset_key,
        version=ver,
        status="draft",
        is_active=False,
        payload_json=payload,
        artifact_uri=artifact_uri,
        artifact_sha256=digest,
        release_notes=(release_notes or "").strip()[:2000],
        created_by=actor[:64],
        published_by=None,
        created_at=now,
        published_at=None,
    )
    session.add(row)
    await session.flush()

    if publish:
        row, prev_summary = await publish_release(
            session,
            asset_type=asset_type,
            asset_key=asset_key,
            version=ver,
            actor=actor,
        )
    return row, False, prev_summary


async def publish_release(
    session: AsyncSession,
    *,
    asset_type: str,
    asset_key: str,
    version: str,
    actor: str,
) -> tuple[ManagedAssetRelease, dict[str, Any] | None]:
    ver = validate_version_tag(version)
    target = await get_release_by_version(session, asset_type, asset_key, ver)
    if target is None:
        raise HTTPException(
            status_code=404,
            detail=f"Release '{ver}' not found for {asset_type}/{asset_key}",
        )

    prev_active = await get_active_release(session, asset_type, asset_key)
    prev_summary = serialize_release(prev_active, include_payload=False) if prev_active else None

    if prev_active is not None and prev_active.id != target.id:
        prev_active.is_active = False
        if prev_active.status == "published":
            prev_active.status = "archived"

    now = utcnow()
    target.status = "published"
    target.is_active = True
    target.published_by = actor[:64]
    target.published_at = now
    await session.flush()
    return target, prev_summary


async def rollback_release(
    session: AsyncSession,
    *,
    asset_type: str,
    asset_key: str,
    target_version: str | None,
    actor: str,
) -> tuple[ManagedAssetRelease, dict[str, Any] | None]:
    current_active = await get_active_release(session, asset_type, asset_key)
    if target_version:
        ver = validate_version_tag(target_version)
        target = await get_release_by_version(session, asset_type, asset_key, ver)
        if target is None:
            raise HTTPException(
                status_code=404,
                detail=f"Rollback target version '{ver}' not found for {asset_type}/{asset_key}",
            )
    else:
        stmt = (
            select(ManagedAssetRelease)
            .where(
                ManagedAssetRelease.asset_type == asset_type,
                ManagedAssetRelease.asset_key == asset_key,
                ManagedAssetRelease.is_active == False,  # noqa: E712
                ManagedAssetRelease.published_at.is_not(None),
            )
            .order_by(desc(ManagedAssetRelease.published_at), desc(ManagedAssetRelease.id))
            .limit(1)
        )
        target = (await session.execute(stmt)).scalar_one_or_none()
        if target is None:
            raise HTTPException(
                status_code=404,
                detail=f"No previous published release found to roll back for {asset_type}/{asset_key}",
            )

    if current_active is not None and current_active.id == target.id:
        return target, serialize_release(current_active, include_payload=False)

    return await publish_release(
        session,
        asset_type=asset_type,
        asset_key=asset_key,
        version=target.version,
        actor=actor,
    )


# ------------------------------------------------------------------
# Official Two Tasks (exoplanet-triage, compact-object-triage)
# ------------------------------------------------------------------


def normalize_official_task_payload(slug: str, raw: dict[str, Any]) -> dict[str, Any]:
    base = copy.deepcopy(DEFAULT_OFFICIAL_TASKS[slug])
    if not isinstance(raw, dict):
        return base

    if isinstance(raw.get("title"), str) and raw["title"].strip():
        base["title"] = raw["title"].strip()[:200]
    if raw.get("top_k") is not None:
        base["top_k"] = max(1, min(1000, int(raw["top_k"])))
    if isinstance(raw.get("physics_key"), str) and raw["physics_key"].strip():
        base["physics_key"] = raw["physics_key"].strip()[:64]
    if isinstance(raw.get("weights"), dict):
        w: dict[str, float] = {}
        for k, v in raw["weights"].items():
            ks = str(k).strip()[:32]
            if ks and v is not None:
                w[ks] = round(max(0.0, min(1.0, float(v))), 4)
        if w:
            base["weights"] = w
    if raw.get("budget_hours") is not None:
        base["budget_hours"] = round(max(0.1, min(168.0, float(raw["budget_hours"]))), 2)
    if raw.get("is_active_track") is not None:
        base["is_active_track"] = bool(raw["is_active_track"])
    if isinstance(raw.get("data_version_sha256"), str) and raw["data_version_sha256"].strip():
        base["data_version_sha256"] = raw["data_version_sha256"].strip()[:128]
    if isinstance(raw.get("public_summary"), str):
        base["public_summary"] = raw["public_summary"].strip()[:2000]

    # Private admin-only fields (never exposed on public endpoints)
    if isinstance(raw.get("private_instruction_md"), str):
        base["private_instruction_md"] = raw["private_instruction_md"]
    if isinstance(raw.get("private_task_toml"), str):
        base["private_task_toml"] = raw["private_task_toml"]
    if isinstance(raw.get("eval_overrides"), dict):
        base["eval_overrides"] = raw["eval_overrides"]
    if isinstance(raw.get("private_notes"), str):
        base["private_notes"] = raw["private_notes"].strip()[:2000]

    return base


def get_official_task_runtime_summary(slug: str) -> dict[str, Any]:
    """Return non-secret filesystem metadata for an official task directory."""
    task_dir = settings.bench_v3_dir / slug
    if not task_dir.is_dir():
        return {"exists": False, "path_present": False, "entries": []}
    entries: list[dict[str, Any]] = []
    for name in ("instruction.md", "task.toml", "environment", "solution", "tests"):
        p = task_dir / name
        if p.exists():
            entries.append(
                {
                    "name": name,
                    "kind": "dir" if p.is_dir() else "file",
                    "size_bytes": p.stat().st_size if p.is_file() else None,
                }
            )
    return {
        "exists": True,
        "path_present": True,
        "entries": entries,
    }


def save_private_task_bundle(
    slug: str,
    version: str,
    filename: str,
    raw_bytes: bytes,
) -> tuple[str, str]:
    """Persist a private official-task bundle with 0600 permissions under artifacts/private_releases."""
    safe_name = _SAFE_FILENAME_RE.sub("_", Path(filename or "bundle.zip").name).strip("._") or "bundle.zip"
    if not safe_name.endswith((".zip", ".tar.gz", ".tgz")):
        raise HTTPException(status_code=400, detail="Task bundle must be a .zip, .tar.gz, or .tgz archive")
    if len(raw_bytes) == 0:
        raise HTTPException(status_code=400, detail="Uploaded bundle is empty")
    if len(raw_bytes) > 50 * 1024 * 1024:
        raise HTTPException(status_code=413, detail="Task bundle exceeds 50 MB limit")

    dest_dir = settings.artifacts_dir / "private_releases" / "official_tasks" / slug / version
    dest_dir.mkdir(parents=True, exist_ok=True)
    try:
        os.chmod(dest_dir, 0o700)
    except OSError:
        pass
    dest_path = dest_dir / safe_name
    dest_path.write_bytes(raw_bytes)
    try:
        os.chmod(dest_path, 0o600)
    except OSError:
        pass
    digest = hashlib.sha256(raw_bytes).hexdigest()
    return str(dest_path), digest


async def get_active_official_tasks_public_map(session: AsyncSession) -> dict[str, dict[str, Any]]:
    """Return public-safe official track definitions merged with any active published release."""
    result: dict[str, dict[str, Any]] = {}
    for slug in OFFICIAL_TASK_SLUGS:
        base = copy.deepcopy(DEFAULT_OFFICIAL_TASKS[slug])
        active = await get_active_release(session, ASSET_TYPE_OFFICIAL_TASK, slug)
        if active is not None:
            merged = normalize_official_task_payload(slug, active.payload_json or {})
            public_only = {k: v for k, v in merged.items() if k in PUBLIC_OFFICIAL_TASK_FIELDS}
            public_only["active_version"] = active.version
            public_only["published_at"] = active.published_at.isoformat() if active.published_at else None
            result[slug] = public_only
        else:
            base["active_version"] = "builtin"
            base["published_at"] = None
            result[slug] = base
    return result


# ------------------------------------------------------------------
# Private Evaluation Pipeline Runtime & Sync
# ------------------------------------------------------------------


async def _run_exec(argv: list[str], *, timeout: float = 120.0) -> tuple[int, str, str]:
    proc = await asyncio.create_subprocess_exec(
        *argv,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE,
    )
    try:
        out_b, err_b = await asyncio.wait_for(proc.communicate(), timeout=timeout)
    except asyncio.TimeoutError as exc:
        try:
            proc.kill()
        except ProcessLookupError:
            pass
        raise HTTPException(status_code=504, detail=f"Command timed out after {int(timeout)}s") from exc
    return int(proc.returncode or 0), out_b.decode("utf-8", errors="replace").strip(), err_b.decode("utf-8", errors="replace").strip()


async def get_pipeline_runtime_status() -> dict[str, Any]:
    """Inspect non-secret metadata of the local private eval pipeline runtime directory."""
    rdir = settings.pipeline_runtime_dir
    status: dict[str, Any] = {
        "runtime_dir_present": rdir.is_dir(),
        "manifest": None,
        "git_head_sha": None,
        "git_describe": None,
        "sync_script_available": (rdir / "deploy" / "sync-to-control-plane.sh").is_file(),
    }
    manifest_path = rdir / "manifest.json"
    if manifest_path.is_file():
        try:
            status["manifest"] = json.loads(manifest_path.read_text(encoding="utf-8"))
        except Exception:
            status["manifest"] = {"error": "failed_to_parse_manifest"}

    if (rdir / ".git").exists():
        rc, out, _ = await _run_exec(
            ["git", "-c", f"safe.directory={rdir}", "-C", str(rdir), "rev-parse", "--short", "HEAD"],
            timeout=10.0,
        )
        if rc == 0 and out:
            status["git_head_sha"] = out
        rc2, out2, _ = await _run_exec(
            ["git", "-c", f"safe.directory={rdir}", "-C", str(rdir), "describe", "--tags", "--always"],
            timeout=10.0,
        )
        if rc2 == 0 and out2:
            status["git_describe"] = out2
    return status


async def sync_pipeline_runtime(
    git_ref: str,
    *,
    sync_forgejo: bool = False,
) -> dict[str, Any]:
    """Execute the private control-plane pipeline sync script for a validated git ref."""
    clean_ref = validate_git_ref(git_ref)
    script_path = settings.pipeline_runtime_dir / "deploy" / "sync-to-control-plane.sh"
    if not script_path.is_file():
        raise HTTPException(
            status_code=409,
            detail="Private pipeline sync script is not present on this host",
        )
    argv = ["bash", str(script_path), "--ref", clean_ref]
    if sync_forgejo:
        argv.append("--sync-forgejo")
    rc, stdout, stderr = await _run_exec(argv, timeout=120.0)
    if rc != 0:
        raise HTTPException(
            status_code=502,
            detail=f"Pipeline runtime sync failed (exit={rc}): {(stderr or stdout)[:400]}",
        )
    runtime_after = await get_pipeline_runtime_status()
    return {
        "synced": True,
        "git_ref": clean_ref,
        "sync_forgejo": bool(sync_forgejo),
        "git_head_sha": runtime_after.get("git_head_sha"),
        "manifest": runtime_after.get("manifest"),
        "output": stdout[:1000],
    }
