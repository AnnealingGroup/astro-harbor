# `annealing-connect` — Annealing Connect 官方 Python SDK

统一封装 **Annealing Connect v1.3.0+** 的全部下游平台接入与权限同步能力，让退火科技旗下所有平台（`AstroHarbor`、`Gaia.AI`、端砚赛事平台及未来任意新业务）使用完全一致的 SDK 操作身份认证、实时 PDP 鉴权、权限字典同步与成员角色管理。

## 核心能力

- **OIDC / PKCE (`S256`) & RFC 7662 Introspect**：构造授权跳转、回调换 Token、严格机密客户端 Introspect（带 TTL 缓存）。
- **实时中央 PDP 鉴权 (`POST /api/v1/authz/check`)**：支持 Web 会话 (`userId`) 与 Connect PAT/JWT (`token`)，内置通配符匹配、`appDeniedPermissions` 显式拒绝优先与 `tokenScoped` 防越权判定。
- **平台权限字典与角色声明式同步 (`sync_manifest`)**：用代码声明本平台的权限点和角色，幂等同步至 Connect，无需手工在后台逐条配置。
- **业务后台成员角色直连同步 (`search_users` / `list_members` / `upsert_member` / `remove_member`)**：在业务后台内直接给用户授予/撤销角色或临时禁权，实时写回 Connect 并自动失效本地 PDP 缓存。
- **应用内作用域 Key 管理 (`/oauth2/app-tokens`)**：在下游平台 UI 内代用户签发、列举与吊销绑定本平台的 PAT/Agent Key。

## 安装

```bash
pip install -e ./annealing-auth/sdks/python
# 或从仓库直接安装
pip install "annealing-connect @ git+https://github.com/AnnealingGroup/annealing-auth.git#subdirectory=sdks/python"
```

## 快速上手

```python
from annealing_connect import (
    AnnealingConnectClient,
    ConnectConfig,
    PermissionSpec,
    PlatformManifest,
    RoleSpec,
)

connect = AnnealingConnectClient(
    ConnectConfig(
        issuer="https://connect.annealing.cn",
        client_id="at_app_xxx",
        client_secret="at_sec_xxx",
        redirect_uri="https://your-app.example.com/api/v1/auth/oidc/callback",
    )
)

# 1. 声明式幂等同步本平台权限字典与角色
manifest = PlatformManifest(
    permissions=(
        PermissionSpec("admin:read", "查看管理后台", category="后台管理"),
        PermissionSpec("admin:override", "复核与覆写分数", category="后台管理"),
        PermissionSpec("admin:audit:read", "查看审计日志", category="后台管理"),
    ),
    roles=(
        RoleSpec("reviewer", "只读审核员", permissions=("platform:access", "admin:read", "admin:audit:read")),
        RoleSpec("judge", "复核评委", permissions=("platform:access", "admin:read", "admin:override", "admin:audit:read")),
    ),
)
report = await connect.sync_manifest(manifest)

# 2. 在业务后台直接给成员授权（实时写回 Connect）
await connect.upsert_member("alice", roles=["judge"], denied_permissions=[])

# 3. 实时 PDP 校验
status, decision = await connect.check_authz(user_id="usr_123", permissions=["admin:override"])
```
