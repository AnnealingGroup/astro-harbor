"""AstroHarbor adapter over the unified `annealing-connect` Python SDK.

All Annealing platforms share the same `annealing_connect.AnnealingConnectClient` for:
  - OIDC (PKCE S256) & RFC 7662 Introspect
  - Real-time PDP authorization (`POST /api/v1/authz/check`)
  - Declarative RBAC manifest sync (`ASTRO_HARBOR_MANIFEST` -> Connect)
  - Live member & role synchronization directly in Annealing Connect
"""

from __future__ import annotations

from typing import Any

from annealing_connect import (
    AnnealingConnectClient,
    CONNECT_ADMIN_APP_ROLES,
    CONNECT_ADMIN_GLOBAL_ROLES,
    ConnectConfig,
    PermissionSpec,
    PlatformManifest,
    RoleSpec,
    generate_pkce_pair,
    has_admin_capability as has_connect_admin_capability,
    has_admin_role as has_connect_admin_role,
    has_permission as has_connect_permission,
    is_connect_token,
    is_permission_denied as is_connect_permission_denied,
    matches_permission as matches_connect_permission,
    sign_pkce_cookie as _sdk_sign_pkce_cookie,
    verify_pkce_cookie as _sdk_verify_pkce_cookie,
)

from backend.app.config import settings

INTROSPECT_CACHE_TTL_SEC = 20.0
PDP_CACHE_TTL_SEC = 15.0
PKCE_COOKIE_NAME = "astro_oidc_pkce"

# Declarative RBAC manifest for AstroHarbor (aligned with live Annealing Connect catalog)
ASTRO_HARBOR_MANIFEST = PlatformManifest(
    permissions=(
        PermissionSpec("platform:access", "访问平台", category="基础访问", description="允许通过 Annealing Connect 登录并访问 AstroHarbor"),
        PermissionSpec("competition:read", "查看赛题与榜单", category="赛事权限", description="浏览赛题数据、目标星体详情与实时榜单"),
        PermissionSpec("competition:submit", "参赛提交与认领", category="赛事权限", description="认领星体批次、提交预测脚本与触发验证评分"),
        PermissionSpec("competition:challenge", "猎假质证挑战", category="赛事权限", description="提交反例证据链与猎假质证挑战"),
        PermissionSpec("benchmark:upload", "上传模型基准评测", category="专家审验", description="写入或更新模型 × Harness 基准评测记录"),
        PermissionSpec("observatory:approve", "观测站审核与规则晋升", category="专家审验", description="审批兴隆观测排期、晋升物理核验规则与回调结果"),
        PermissionSpec("admin:read", "查看后台总览与提交", category="后台管理", description="允许只读查看管理后台总览、解题与出题提交列表"),
        PermissionSpec("admin:override", "复核与覆写评分", category="后台管理", description="允许人工复核并覆写解题或出题评审得分与状态"),
        PermissionSpec("admin:audit:read", "查看审计日志", category="后台管理", description="允许查看不可篡改的后台操作审计日志"),
        PermissionSpec("admin:pipeline:manage", "管理评审流水线", category="后台管理", description="允许动态配置 Review Pipeline 与 Rubrics 参数"),
        PermissionSpec("admin:members:manage", "管理平台成员权限", category="后台管理", description="允许通过 Connect SDK 同步权限字典及分配成员角色"),
    ),
    roles=(
        RoleSpec(
            "member",
            "参赛者（默认）",
            permissions=(
                "platform:access",
                "competition:read",
                "competition:submit",
                "competition:challenge",
                "resource:read",
                "resource:write",
            ),
            description="默认参赛角色，可浏览赛题、提交解题脚本与发起质证挑战",
            is_default=True,
        ),
        RoleSpec(
            "viewer",
            "只读观摩者",
            permissions=("platform:access", "competition:read", "resource:read"),
            description="仅可浏览公开赛题与榜单，无提交权限",
        ),
        RoleSpec(
            "expert",
            "观测站专家",
            permissions=(
                "platform:access",
                "competition:read",
                "competition:submit",
                "competition:challenge",
                "observatory:approve",
                "benchmark:upload",
                "resource:read",
                "resource:write",
            ),
            description="具备兴隆望远镜后随观测窗口审批与基准评测上传权限",
        ),
        RoleSpec(
            "reviewer",
            "只读审核员",
            permissions=("platform:access", "competition:read", "admin:read", "admin:audit:read"),
            description="可进入管理后台查看提交与审计日志，不可修改分数",
        ),
        RoleSpec(
            "judge",
            "复核评委",
            permissions=("platform:access", "competition:read", "admin:read", "admin:override", "admin:audit:read"),
            description="可复核提交并人工覆写得分/等级（全部写入不可篡改审计日志）",
        ),
        RoleSpec(
            "admin",
            "赛事管理员",
            permissions=(
                "platform:access",
                "competition:*",
                "observatory:approve",
                "benchmark:upload",
                "resource:*",
                "member:manage",
                "settings:manage",
                "admin:*",
            ),
            description="拥有 AstroHarbor 全部赛事管理、后台复核、评审流水线与 Connect 成员授权权限",
        ),
    ),
)

_client_singleton: AnnealingConnectClient | None = None
_client_signature: tuple[str, str, str, str, str] | None = None


def _current_config() -> ConnectConfig:
    return ConnectConfig(
        issuer=settings.oidc_issuer,
        client_id=settings.oidc_client_id,
        client_secret=settings.oidc_client_secret,
        redirect_uri=settings.oidc_redirect_uri,
        scopes=settings.oidc_scopes,
        introspect_cache_ttl_sec=INTROSPECT_CACHE_TTL_SEC,
        pdp_cache_ttl_sec=PDP_CACHE_TTL_SEC,
    )


def get_connect_client() -> AnnealingConnectClient:
    """Return the shared AnnealingConnectClient, recreating cleanly if settings changed."""
    global _client_singleton, _client_signature
    cfg = _current_config()
    sig = (cfg.normalized_issuer, cfg.client_id, cfg.client_secret, cfg.redirect_uri, cfg.scopes)
    if _client_singleton is None or _client_signature != sig:
        _client_singleton = AnnealingConnectClient(cfg)
        _client_signature = sig
    return _client_singleton


def clear_connect_caches() -> None:
    if _client_singleton is not None:
        _client_singleton.clear_caches()


def is_connect_configured() -> bool:
    return get_connect_client().is_configured


def get_connect_mgmt_token() -> str | None:
    """Optional per-app independent RBAC management token (`ASTRO_CONNECT_MGMT_TOKEN`)."""
    tok = (settings.connect_mgmt_token or "").strip()
    return tok or None


def sign_pkce_cookie(state: str, code_verifier: str) -> str:
    return _sdk_sign_pkce_cookie(state, code_verifier, settings.session_secret)


def verify_pkce_cookie(cookie_val: str | None, expected_state: str) -> str | None:
    return _sdk_verify_pkce_cookie(cookie_val, expected_state, settings.session_secret)


def map_connect_to_local_role(
    app_roles: list[str] | None,
    global_roles: list[str] | None,
    existing_role: str | None = None,
) -> str:
    """Map Connect app/global roles to AstroHarbor local role without losing expert/skeptic assignments."""
    ar = {str(r).strip().lower() for r in (app_roles or [])}
    gr = {str(r).strip().lower() for r in (global_roles or [])}
    if "owner" in ar or "admin" in ar or "super_admin" in gr or "admin" in gr:
        return "admin"
    if "expert" in ar:
        return "expert"
    if existing_role == "skeptic":
        return "skeptic"
    return "contestant"


async def exchange_oidc_code(
    code: str,
    *,
    code_verifier: str | None = None,
) -> tuple[int, dict[str, Any]]:
    return await get_connect_client().exchange_oidc_code(code, code_verifier=code_verifier)


async def introspect_connect_token(
    raw_token: str,
    *,
    use_cache: bool = True,
) -> tuple[dict[str, Any] | None, str]:
    return await get_connect_client().introspect_token(raw_token, use_cache=use_cache)


async def check_connect_authz(
    *,
    token: str | None = None,
    user_id: str | None = None,
    permissions: list[str] | None = None,
    roles: list[str] | None = None,
    mode: str = "all",
    use_cache: bool = True,
) -> tuple[int, dict[str, Any]]:
    return await get_connect_client().check_authz(
        token=token,
        user_id=user_id,
        permissions=permissions,
        roles=roles,
        mode=mode,
        use_cache=use_cache,
    )


__all__ = [
    "ASTRO_HARBOR_MANIFEST",
    "CONNECT_ADMIN_APP_ROLES",
    "CONNECT_ADMIN_GLOBAL_ROLES",
    "INTROSPECT_CACHE_TTL_SEC",
    "PDP_CACHE_TTL_SEC",
    "PKCE_COOKIE_NAME",
    "check_connect_authz",
    "clear_connect_caches",
    "exchange_oidc_code",
    "generate_pkce_pair",
    "get_connect_client",
    "get_connect_mgmt_token",
    "has_connect_admin_capability",
    "has_connect_admin_role",
    "has_connect_permission",
    "introspect_connect_token",
    "is_connect_configured",
    "is_connect_permission_denied",
    "is_connect_token",
    "map_connect_to_local_role",
    "matches_connect_permission",
    "sign_pkce_cookie",
    "verify_pkce_cookie",
]
