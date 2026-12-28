"""Configuration for Annealing Connect SDK."""

from __future__ import annotations

import os
from dataclasses import dataclass


@dataclass(frozen=True)
class ConnectConfig:
    issuer: str = "https://connect.annealing.cn"
    client_id: str = ""
    client_secret: str = ""
    redirect_uri: str = ""
    scopes: str = "openid profile email roles"
    timeout_sec: float = 10.0
    introspect_cache_ttl_sec: float = 20.0
    pdp_cache_ttl_sec: float = 15.0

    @property
    def normalized_issuer(self) -> str:
        return (self.issuer or "").strip().rstrip("/")

    @property
    def is_configured(self) -> bool:
        return bool(
            self.normalized_issuer
            and (self.client_id or "").strip()
            and (self.client_secret or "").strip()
        )

    @classmethod
    def from_env(cls, prefix: str = "ANNEALING_CONNECT_") -> "ConnectConfig":
        return cls(
            issuer=os.getenv(f"{prefix}ISSUER", "https://connect.annealing.cn"),
            client_id=os.getenv(f"{prefix}CLIENT_ID", ""),
            client_secret=os.getenv(f"{prefix}CLIENT_SECRET", ""),
            redirect_uri=os.getenv(f"{prefix}REDIRECT_URI", ""),
            scopes=os.getenv(f"{prefix}SCOPES", "openid profile email roles"),
            timeout_sec=float(os.getenv(f"{prefix}TIMEOUT_SEC", "10.0")),
        )
