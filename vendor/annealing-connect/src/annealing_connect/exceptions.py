"""Structured exception hierarchy for Annealing Connect SDK."""

from __future__ import annotations

from typing import Any


class ConnectError(Exception):
    """Base exception for all Annealing Connect SDK errors."""

    def __init__(
        self,
        message: str,
        *,
        status_code: int | None = None,
        code: str | None = None,
        payload: dict[str, Any] | None = None,
    ) -> None:
        super().__init__(message)
        self.message = message
        self.status_code = status_code
        self.code = code
        self.payload = payload or {}


class ConnectNotConfiguredError(ConnectError):
    """Raised when issuer / client_id / client_secret are missing."""


class ConnectUpstreamError(ConnectError):
    """Raised when Annealing Connect is unreachable or returns a 5xx response."""


class ConnectAPIError(ConnectError):
    """Raised when Annealing Connect returns a non-2xx API error (400/401/403/404/409)."""
