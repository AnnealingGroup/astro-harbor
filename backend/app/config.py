"""Application settings via environment variables (zero-config SQLite/local defaults)."""

from __future__ import annotations

from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict

REPO_ROOT = Path(__file__).resolve().parents[2]


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="ASTRO_")

    app_name: str = "AstroHarbor"
    database_url: str = f"sqlite+aiosqlite:///{REPO_ROOT / 'astro_harbor.db'}"
    dataset_dir: Path = REPO_ROOT / "data_registry" / "gaia-toi-vetting-v1"
    artifacts_dir: Path = REPO_ROOT / "artifacts"
    queue_backend: str = "memory"  # "memory" or "redis"
    redis_url: str = "redis://localhost:6379/0"
    prefer_docker_sandbox: bool = True
    enable_demo_role_switch: bool = True
    stream_token_secret: str = "astro-harbor-dev-stream-secret-change-in-prod"
    max_upload_bytes: int = 10 * 1024 * 1024


settings = Settings()
