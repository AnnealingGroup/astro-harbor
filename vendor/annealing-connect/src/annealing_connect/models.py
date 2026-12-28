"""Typed data models for Annealing Connect platform RBAC manifest & member management."""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any


@dataclass(frozen=True)
class PermissionSpec:
    """Declarative permission definition in a platform's Connect catalog."""

    key: str
    name: str
    category: str = "自定义"
    description: str = ""

    def to_payload(self) -> dict[str, Any]:
        return {
            "key": self.key.strip(),
            "name": self.name.strip(),
            "category": self.category.strip(),
            "description": self.description.strip(),
        }


@dataclass(frozen=True)
class RoleSpec:
    """Declarative role definition in a platform's Connect catalog."""

    key: str
    name: str
    permissions: tuple[str, ...] = ()
    description: str = ""
    is_default: bool = False

    def to_payload(self) -> dict[str, Any]:
        return {
            "key": self.key.strip(),
            "name": self.name.strip(),
            "description": self.description.strip(),
            "permissions": list(dict.fromkeys(p.strip() for p in self.permissions if p.strip())),
            "isDefault": bool(self.is_default),
        }


@dataclass(frozen=True)
class PlatformManifest:
    """Declarative RBAC schema (permissions + roles) for a downstream Annealing platform."""

    permissions: tuple[PermissionSpec, ...] = ()
    roles: tuple[RoleSpec, ...] = ()


@dataclass
class SyncReport:
    """Result summary of an idempotent `sync_manifest()` run."""

    permissions_created: list[str] = field(default_factory=list)
    permissions_updated: list[str] = field(default_factory=list)
    permissions_unchanged: list[str] = field(default_factory=list)
    roles_created: list[str] = field(default_factory=list)
    roles_updated: list[str] = field(default_factory=list)
    roles_unchanged: list[str] = field(default_factory=list)

    def to_dict(self) -> dict[str, Any]:
        return {
            "permissions_created": self.permissions_created,
            "permissions_updated": self.permissions_updated,
            "permissions_unchanged": self.permissions_unchanged,
            "roles_created": self.roles_created,
            "roles_updated": self.roles_updated,
            "roles_unchanged": self.roles_unchanged,
        }
