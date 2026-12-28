"""Official Python SDK for Annealing Connect."""

from .client import AnnealingConnectClient
from .config import ConnectConfig
from .exceptions import (
    ConnectAPIError,
    ConnectError,
    ConnectNotConfiguredError,
    ConnectUpstreamError,
)
from .models import PermissionSpec, PlatformManifest, RoleSpec, SyncReport
from .permissions import (
    CONNECT_ADMIN_APP_ROLES,
    CONNECT_ADMIN_GLOBAL_ROLES,
    generate_pkce_pair,
    has_admin_capability,
    has_admin_role,
    has_permission,
    is_connect_token,
    is_permission_denied,
    matches_permission,
    sign_pkce_cookie,
    verify_pkce_cookie,
)

__all__ = [
    "AnnealingConnectClient",
    "CONNECT_ADMIN_APP_ROLES",
    "CONNECT_ADMIN_GLOBAL_ROLES",
    "ConnectAPIError",
    "ConnectConfig",
    "ConnectError",
    "ConnectNotConfiguredError",
    "ConnectUpstreamError",
    "PermissionSpec",
    "PlatformManifest",
    "RoleSpec",
    "SyncReport",
    "generate_pkce_pair",
    "has_admin_capability",
    "has_admin_role",
    "has_permission",
    "is_connect_token",
    "is_permission_denied",
    "matches_permission",
    "sign_pkce_cookie",
    "verify_pkce_cookie",
]
