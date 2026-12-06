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
    allow_direct_register: bool = False
    stream_token_secret: str = "astro-harbor-dev-stream-secret-change-in-prod"
    session_secret: str = "astro-harbor-dev-session-secret-change-in-prod"
    session_cookie_name: str = "astro_session"
    session_ttl_days: int = 14
    cookie_secure: bool = False
    cors_origins: str = "http://127.0.0.1:5173,http://localhost:5173,https://astro.deltae.tech"
    rate_limit_enabled: bool = True
    max_upload_bytes: int = 10 * 1024 * 1024
    light_submit_max_bytes: int = 1024 * 1024  # 1 MB hard cap for Plan C inline script submissions

    # Annealing Connect OIDC configuration
    oidc_issuer: str = "https://connect.annealing.cn"
    oidc_client_id: str = "at_app_m6lb-te3gq6hdgnw"
    oidc_client_secret: str = ""
    oidc_redirect_uri: str = "https://astro.deltae.tech/api/v1/auth/oidc/callback"
    oidc_scopes: str = "openid profile email roles competition:read competition:submit"

    @property
    def cors_origins_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]


settings = Settings()
