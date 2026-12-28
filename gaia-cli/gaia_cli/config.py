"""Local configuration management for gaia-cli (~/.config/gaia/config.json)."""

from __future__ import annotations

import json
import os
from dataclasses import dataclass
from pathlib import Path

DEFAULT_API_URL = "https://astro.deltae.tech"


def config_path() -> Path:
    override = os.environ.get("GAIA_CONFIG_PATH", "").strip()
    if override:
        return Path(override).expanduser()
    xdg = os.environ.get("XDG_CONFIG_HOME", "").strip()
    base = Path(xdg).expanduser() if xdg else Path.home() / ".config"
    return base / "gaia" / "config.json"


@dataclass
class GaiaConfig:
    api_url: str = DEFAULT_API_URL
    api_key: str = ""

    def normalized_base_url(self) -> str:
        url = (self.api_url or DEFAULT_API_URL).strip().rstrip("/")
        if url.endswith("/api/v1"):
            url = url[: -len("/api/v1")]
        return url


def load_config() -> GaiaConfig:
    path = config_path()
    data: dict = {}
    if path.is_file():
        try:
            raw = json.loads(path.read_text(encoding="utf-8"))
            if isinstance(raw, dict):
                data = raw
        except Exception:
            data = {}
    api_url = (os.environ.get("GAIA_API_URL") or data.get("api_url") or DEFAULT_API_URL).strip()
    api_key = (os.environ.get("GAIA_API_KEY") or data.get("api_key") or "").strip()
    return GaiaConfig(api_url=api_url, api_key=api_key)


def save_config(cfg: GaiaConfig) -> Path:
    path = config_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    payload = {
        "api_url": cfg.normalized_base_url(),
        "api_key": cfg.api_key.strip(),
    }
    path.write_text(json.dumps(payload, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    try:
        os.chmod(path, 0o600)
    except OSError:
        pass
    return path


def clear_config() -> bool:
    path = config_path()
    if path.is_file():
        path.unlink()
        return True
    return False


def mask_key(key: str) -> str:
    if not key:
        return "(none)"
    if len(key) <= 10:
        return "*" * len(key)
    return f"{key[:6]}...{key[-4:]}"
