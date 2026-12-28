"""Unified async client for Annealing Connect v1.3.0+.

Covers the full lifecycle required by every downstream Annealing platform:
  1. OIDC (Authorization Code + PKCE S256) & RFC 7662 Introspect
  2. Real-time PDP Authorization (`POST /api/v1/authz/check`) with TTL caching
  3. Platform Permission Catalog & Roles CRUD + Idempotent `sync_manifest()`
  4. Platform Member & Role Synchronization (`search_users`, `list_members`, `upsert_member`, `remove_member`)
  5. Downstream In-App Scoped Keys (`/oauth2/app-tokens`)
"""

from __future__ import annotations

import hashlib
import time
from typing import Any
from urllib.parse import quote, urlencode

import httpx

from .config import ConnectConfig
from .exceptions import ConnectAPIError, ConnectNotConfiguredError, ConnectUpstreamError
from .models import PermissionSpec, PlatformManifest, RoleSpec, SyncReport


def _prune_cache(cache: dict[str, tuple[float, Any]], now: float, max_entries: int = 512) -> None:
    if len(cache) <= max_entries:
        return
    expired = [k for k, (exp_ts, _) in cache.items() if exp_ts <= now]
    for k in expired:
        cache.pop(k, None)


def _normalize_introspect_payload(body: dict[str, Any], default_client_id: str) -> dict[str, Any]:
    scopes = [s for s in str(body.get("scope") or "").split() if s]
    roles = [str(r) for r in (body.get("roles") or [])] if isinstance(body.get("roles"), list) else []
    permissions = [str(p) for p in (body.get("permissions") or [])] if isinstance(body.get("permissions"), list) else []
    app_roles = [str(r) for r in (body.get("app_roles") or [])] if isinstance(body.get("app_roles"), list) else []
    app_permissions = (
        [str(p) for p in (body.get("app_permissions") or [])]
        if isinstance(body.get("app_permissions"), list)
        else []
    )
    app_denied = (
        [str(p) for p in (body.get("app_denied_permissions") or [])]
        if isinstance(body.get("app_denied_permissions"), list)
        else []
    )
    sub = str(body.get("sub") or "")
    username = str(body.get("username") or body.get("preferred_username") or body.get("github_login") or sub)
    name = str(body.get("name") or username)
    return {
        "active": True,
        "sub": sub,
        "username": username,
        "name": name,
        "email": body.get("email"),
        "email_verified": bool(body.get("email_verified", False)),
        "roles": roles,
        "permissions": permissions,
        "app_id": body.get("app_id") or default_client_id,
        "app_roles": app_roles,
        "app_permissions": app_permissions,
        "app_denied_permissions": app_denied,
        "app_metadata": body.get("app_metadata") if isinstance(body.get("app_metadata"), dict) else {},
        "scopes": scopes,
        "github_login": body.get("github_login"),
        "token_kind": str(body.get("token_kind") or "jwt"),
        "client_id": body.get("client_id"),
        "exp": body.get("exp"),
        "iat": body.get("iat"),
    }


class AnnealingConnectClient:
    """Async client for Annealing Connect (safe to instantiate per-app or per-config)."""

    def __init__(
        self,
        config: ConnectConfig,
        *,
        transport: httpx.AsyncBaseTransport | None = None,
    ) -> None:
        self.config = config
        self._transport = transport
        self._introspect_cache: dict[str, tuple[float, dict[str, Any]]] = {}
        self._pdp_cache: dict[str, tuple[float, tuple[int, dict[str, Any]]]] = {}

    @property
    def is_configured(self) -> bool:
        return self.config.is_configured

    def clear_caches(self) -> None:
        self._introspect_cache.clear()
        self._pdp_cache.clear()

    def invalidate_pdp_cache(self) -> None:
        self._pdp_cache.clear()

    def _require_configured(self) -> None:
        if not self.config.is_configured:
            raise ConnectNotConfiguredError(
                "Annealing Connect is not configured (issuer, client_id, and client_secret are required)"
            )

    def _make_http_client(self, timeout: float | None = None) -> httpx.AsyncClient:
        kwargs: dict[str, Any] = {"timeout": timeout or self.config.timeout_sec}
        if self._transport is not None:
            kwargs["transport"] = self._transport
        return httpx.AsyncClient(**kwargs)

    def _basic_auth(self) -> tuple[str, str]:
        return (self.config.client_id.strip(), self.config.client_secret.strip())

    def _resolve_client_id(self, client_id: str | None) -> str:
        cid = (client_id or self.config.client_id or "").strip()
        if not cid:
            raise ConnectNotConfiguredError("Missing target client_id")
        return cid

    async def _request_mgmt_json(
        self,
        method: str,
        path: str,
        *,
        params: dict[str, Any] | None = None,
        json_body: dict[str, Any] | None = None,
        bearer_token: str | None = None,
    ) -> dict[str, Any]:
        """Perform a management API request using Basic Auth (M2M) or an explicit Bearer token."""
        if not bearer_token:
            self._require_configured()
        elif not self.config.normalized_issuer:
            raise ConnectNotConfiguredError("Missing Annealing Connect issuer URL")

        url = f"{self.config.normalized_issuer}{path}"
        headers: dict[str, str] = {}
        auth: tuple[str, str] | None = None
        if bearer_token:
            headers["Authorization"] = f"Bearer {bearer_token.strip()}"
        else:
            auth = self._basic_auth()

        try:
            async with self._make_http_client() as client:
                resp = await client.request(
                    method,
                    url,
                    params=params,
                    json=json_body,
                    headers=headers,
                    auth=auth,
                )
        except Exception as exc:
            raise ConnectUpstreamError(
                f"Failed to reach Annealing Connect ({method} {path}): {exc}",
                code="upstream_unreachable",
            ) from exc

        try:
            data = resp.json()
        except Exception:
            data = {"raw": resp.text[:300]}

        if resp.status_code >= 500:
            raise ConnectUpstreamError(
                str(data.get("error") or data.get("error_description") or f"HTTP {resp.status_code}"),
                status_code=resp.status_code,
                code="upstream_error",
                payload=data if isinstance(data, dict) else {},
            )
        if resp.status_code >= 400:
            msg = str(
                data.get("error_description")
                or data.get("error")
                or data.get("detail")
                or f"Connect API error (HTTP {resp.status_code})"
            )
            raise ConnectAPIError(
                msg,
                status_code=resp.status_code,
                code=str(data.get("error") or f"http_{resp.status_code}"),
                payload=data if isinstance(data, dict) else {},
            )
        return data if isinstance(data, dict) else {"data": data}

    # ------------------------------------------------------------------
    # 1. OIDC / PKCE & Token Introspect
    # ------------------------------------------------------------------

    def build_authorize_url(
        self,
        *,
        state: str,
        code_challenge: str,
        redirect_uri: str | None = None,
        scopes: str | None = None,
    ) -> str:
        self._require_configured()
        params = urlencode(
            {
                "response_type": "code",
                "client_id": self.config.client_id.strip(),
                "redirect_uri": (redirect_uri or self.config.redirect_uri).strip(),
                "scope": (scopes or self.config.scopes).strip(),
                "state": state,
                "code_challenge": code_challenge,
                "code_challenge_method": "S256",
            }
        )
        return f"{self.config.normalized_issuer}/oauth2/authorize?{params}"

    async def exchange_oidc_code(
        self,
        code: str,
        *,
        code_verifier: str | None = None,
        redirect_uri: str | None = None,
    ) -> tuple[int, dict[str, Any]]:
        """Exchange OAuth 2.0 authorization code + PKCE code_verifier at Connect /oauth2/token."""
        if not self.config.is_configured:
            return 503, {"error": "oidc_not_configured"}
        form: dict[str, str] = {
            "grant_type": "authorization_code",
            "code": code,
            "redirect_uri": (redirect_uri or self.config.redirect_uri).strip(),
        }
        if code_verifier:
            form["code_verifier"] = code_verifier
        try:
            async with self._make_http_client(timeout=12.0) as client:
                resp = await client.post(
                    f"{self.config.normalized_issuer}/oauth2/token",
                    auth=self._basic_auth(),
                    data=form,
                )
                try:
                    data = resp.json()
                except Exception:
                    data = {"error": f"http_{resp.status_code}", "raw": resp.text[:200]}
                return resp.status_code, data if isinstance(data, dict) else {"raw": data}
        except Exception as exc:
            return 502, {"error": "oidc_network_error", "error_description": str(exc)}

    async def introspect_token(
        self,
        raw_token: str,
        *,
        use_cache: bool = True,
    ) -> tuple[dict[str, Any] | None, str]:
        """Validate a Connect Bearer token strictly via confidential POST /oauth2/introspect."""
        if not self.config.is_configured:
            return None, "connect_not_configured"
        tok = (raw_token or "").strip()
        if not tok:
            return None, "invalid_token"

        cache_key = hashlib.sha256(f"{self.config.client_id}:{tok}".encode("utf-8")).hexdigest()
        now = time.time()
        if use_cache:
            cached = self._introspect_cache.get(cache_key)
            if cached and cached[0] > now:
                return cached[1], ""

        try:
            async with self._make_http_client(timeout=8.0) as client:
                resp = await client.post(
                    f"{self.config.normalized_issuer}/oauth2/introspect",
                    auth=self._basic_auth(),
                    data={"token": tok},
                )
        except Exception:
            return None, "upstream_unreachable"

        if resp.status_code >= 500:
            return None, "upstream_error"
        try:
            body = resp.json()
        except Exception:
            return None, "invalid_upstream_response"

        if resp.status_code == 401 and body.get("error") == "invalid_client":
            return None, "invalid_platform_credentials"
        if resp.status_code != 200 or body.get("active") is not True or not body.get("sub"):
            self._introspect_cache.pop(cache_key, None)
            reason = str(body.get("reason") or body.get("error") or "invalid_token")
            return None, reason

        normalized = _normalize_introspect_payload(body, self.config.client_id)
        exp = normalized.get("exp")
        ttl = self.config.introspect_cache_ttl_sec
        if isinstance(exp, (int, float)) and exp > now:
            ttl = min(ttl, max(1.0, float(exp) - now))
        self._introspect_cache[cache_key] = (now + ttl, normalized)
        _prune_cache(self._introspect_cache, now)
        return normalized, ""

    # ------------------------------------------------------------------
    # 2. Real-Time Central PDP Authorization
    # ------------------------------------------------------------------

    async def check_authz(
        self,
        *,
        token: str | None = None,
        user_id: str | None = None,
        permissions: list[str] | None = None,
        roles: list[str] | None = None,
        mode: str = "all",
        use_cache: bool = True,
        client_id: str | None = None,
    ) -> tuple[int, dict[str, Any]]:
        """Query Annealing Connect v1.3.0+ central PDP (`POST /api/v1/authz/check`)."""
        if not self.config.is_configured:
            return 503, {"allowed": False, "reason": "connect_not_configured"}
        if not token and not user_id:
            return 400, {"allowed": False, "reason": "missing_subject"}

        cid = self._resolve_client_id(client_id)
        perms_norm = sorted({p.strip() for p in (permissions or []) if p and p.strip()})
        roles_norm = sorted({r.strip() for r in (roles or []) if r and r.strip()})
        subj_key = (
            f"tok:{hashlib.sha256(token.strip().encode('utf-8')).hexdigest()}"
            if token
            else f"uid:{user_id.strip()}"
        )
        cache_key = f"{cid}|{subj_key}|{mode}|{','.join(perms_norm)}|{','.join(roles_norm)}"
        now = time.time()
        if use_cache:
            cached = self._pdp_cache.get(cache_key)
            if cached and cached[0] > now:
                return cached[1]

        payload: dict[str, Any] = {
            "clientId": cid,
            "mode": mode,
        }
        if token:
            payload["token"] = token.strip()
        elif user_id:
            payload["userId"] = user_id.strip()
        if perms_norm:
            payload["permissions"] = perms_norm
        if roles_norm:
            payload["roles"] = roles_norm

        try:
            async with self._make_http_client(timeout=8.0) as client:
                resp = await client.post(
                    f"{self.config.normalized_issuer}/api/v1/authz/check",
                    auth=self._basic_auth(),
                    json=payload,
                )
        except Exception as exc:
            return 502, {"allowed": False, "reason": "upstream_unreachable", "detail": str(exc)}

        try:
            body = resp.json()
        except Exception:
            body = {"allowed": False, "reason": f"http_{resp.status_code}"}

        result = (resp.status_code, body if isinstance(body, dict) else {"allowed": False})
        if resp.status_code == 200:
            self._pdp_cache[cache_key] = (now + self.config.pdp_cache_ttl_sec, result)
            _prune_cache(self._pdp_cache, now)
        return result

    # ------------------------------------------------------------------
    # 3. Platform Permission Catalog & Roles Management + Manifest Sync
    # ------------------------------------------------------------------

    async def list_permissions(
        self,
        *,
        client_id: str | None = None,
        bearer_token: str | None = None,
    ) -> list[dict[str, Any]]:
        cid = self._resolve_client_id(client_id)
        data = await self._request_mgmt_json(
            "GET",
            f"/api/v1/apps/{quote(cid, safe='')}/permissions",
            bearer_token=bearer_token,
        )
        return list(data.get("permissions") or [])

    async def create_permission(
        self,
        spec: PermissionSpec,
        *,
        client_id: str | None = None,
        bearer_token: str | None = None,
    ) -> dict[str, Any]:
        cid = self._resolve_client_id(client_id)
        return await self._request_mgmt_json(
            "POST",
            f"/api/v1/apps/{quote(cid, safe='')}/permissions",
            json_body=spec.to_payload(),
            bearer_token=bearer_token,
        )

    async def update_permission(
        self,
        perm_key: str,
        *,
        name: str | None = None,
        category: str | None = None,
        description: str | None = None,
        client_id: str | None = None,
        bearer_token: str | None = None,
    ) -> dict[str, Any]:
        cid = self._resolve_client_id(client_id)
        body: dict[str, Any] = {}
        if name is not None:
            body["name"] = name.strip()
        if category is not None:
            body["category"] = category.strip()
        if description is not None:
            body["description"] = description.strip()
        return await self._request_mgmt_json(
            "PATCH",
            f"/api/v1/apps/{quote(cid, safe='')}/permissions/{quote(perm_key.strip(), safe='')}",
            json_body=body,
            bearer_token=bearer_token,
        )

    async def delete_permission(
        self,
        perm_key: str,
        *,
        client_id: str | None = None,
        bearer_token: str | None = None,
    ) -> dict[str, Any]:
        cid = self._resolve_client_id(client_id)
        return await self._request_mgmt_json(
            "DELETE",
            f"/api/v1/apps/{quote(cid, safe='')}/permissions/{quote(perm_key.strip(), safe='')}",
            bearer_token=bearer_token,
        )

    async def apply_preset(
        self,
        preset: str,
        *,
        permission_keys: list[str] | None = None,
        role_keys: list[str] | None = None,
        client_id: str | None = None,
        bearer_token: str | None = None,
    ) -> dict[str, Any]:
        cid = self._resolve_client_id(client_id)
        body: dict[str, Any] = {"preset": preset.strip()}
        if permission_keys is not None:
            body["permissionKeys"] = list(permission_keys)
        if role_keys is not None:
            body["roleKeys"] = list(role_keys)
        res = await self._request_mgmt_json(
            "POST",
            f"/api/v1/apps/{quote(cid, safe='')}/apply-preset",
            json_body=body,
            bearer_token=bearer_token,
        )
        self.invalidate_pdp_cache()
        return res

    async def list_roles(
        self,
        *,
        client_id: str | None = None,
        bearer_token: str | None = None,
    ) -> list[dict[str, Any]]:
        cid = self._resolve_client_id(client_id)
        data = await self._request_mgmt_json(
            "GET",
            f"/api/v1/apps/{quote(cid, safe='')}/roles",
            bearer_token=bearer_token,
        )
        return list(data.get("roles") or [])

    async def create_role(
        self,
        spec: RoleSpec,
        *,
        client_id: str | None = None,
        bearer_token: str | None = None,
    ) -> dict[str, Any]:
        cid = self._resolve_client_id(client_id)
        res = await self._request_mgmt_json(
            "POST",
            f"/api/v1/apps/{quote(cid, safe='')}/roles",
            json_body=spec.to_payload(),
            bearer_token=bearer_token,
        )
        self.invalidate_pdp_cache()
        return res

    async def update_role(
        self,
        role_key: str,
        *,
        name: str | None = None,
        description: str | None = None,
        permissions: list[str] | None = None,
        is_default: bool | None = None,
        client_id: str | None = None,
        bearer_token: str | None = None,
    ) -> dict[str, Any]:
        cid = self._resolve_client_id(client_id)
        body: dict[str, Any] = {}
        if name is not None:
            body["name"] = name.strip()
        if description is not None:
            body["description"] = description.strip()
        if permissions is not None:
            body["permissions"] = list(dict.fromkeys(p.strip() for p in permissions if p.strip()))
        if is_default is not None:
            body["isDefault"] = bool(is_default)
        res = await self._request_mgmt_json(
            "PATCH",
            f"/api/v1/apps/{quote(cid, safe='')}/roles/{quote(role_key.strip(), safe='')}",
            json_body=body,
            bearer_token=bearer_token,
        )
        self.invalidate_pdp_cache()
        return res

    async def delete_role(
        self,
        role_key: str,
        *,
        client_id: str | None = None,
        bearer_token: str | None = None,
    ) -> dict[str, Any]:
        cid = self._resolve_client_id(client_id)
        res = await self._request_mgmt_json(
            "DELETE",
            f"/api/v1/apps/{quote(cid, safe='')}/roles/{quote(role_key.strip(), safe='')}",
            bearer_token=bearer_token,
        )
        self.invalidate_pdp_cache()
        return res

    async def sync_manifest(
        self,
        manifest: PlatformManifest,
        *,
        update_existing: bool = True,
        client_id: str | None = None,
        bearer_token: str | None = None,
    ) -> SyncReport:
        """Idempotently sync a platform's declarative permissions & roles to Annealing Connect."""
        report = SyncReport()

        existing_perms = {
            str(p["key"]): p
            for p in await self.list_permissions(client_id=client_id, bearer_token=bearer_token)
            if p.get("key")
        }
        for spec in manifest.permissions:
            key = spec.key.strip()
            cur = existing_perms.get(key)
            if cur is None:
                await self.create_permission(spec, client_id=client_id, bearer_token=bearer_token)
                report.permissions_created.append(key)
            elif update_existing and (
                cur.get("name") != spec.name.strip()
                or cur.get("category") != spec.category.strip()
                or (cur.get("description") or "") != spec.description.strip()
            ):
                await self.update_permission(
                    key,
                    name=spec.name,
                    category=spec.category,
                    description=spec.description,
                    client_id=client_id,
                    bearer_token=bearer_token,
                )
                report.permissions_updated.append(key)
            else:
                report.permissions_unchanged.append(key)

        existing_roles = {
            str(r["key"]): r
            for r in await self.list_roles(client_id=client_id, bearer_token=bearer_token)
            if r.get("key")
        }
        for rspec in manifest.roles:
            rkey = rspec.key.strip()
            cur = existing_roles.get(rkey)
            desired_perms = list(dict.fromkeys(p.strip() for p in rspec.permissions if p.strip()))
            if cur is None:
                await self.create_role(rspec, client_id=client_id, bearer_token=bearer_token)
                report.roles_created.append(rkey)
            elif update_existing:
                cur_perms = list(cur.get("permissions") or [])
                is_system = bool(cur.get("isSystem", False))
                needs_update = (
                    cur.get("name") != rspec.name.strip()
                    or (cur.get("description") or "") != rspec.description.strip()
                    or set(cur_perms) != set(desired_perms)
                    or (not is_system and bool(cur.get("isDefault", False)) != bool(rspec.is_default))
                )
                if needs_update:
                    await self.update_role(
                        rkey,
                        name=rspec.name,
                        description=rspec.description,
                        permissions=desired_perms,
                        is_default=None if is_system else rspec.is_default,
                        client_id=client_id,
                        bearer_token=bearer_token,
                    )
                    report.roles_updated.append(rkey)
                else:
                    report.roles_unchanged.append(rkey)
            else:
                report.roles_unchanged.append(rkey)

        self.invalidate_pdp_cache()
        return report

    # ------------------------------------------------------------------
    # 4. Platform Users & Members Synchronization (Direct Write to Connect)
    # ------------------------------------------------------------------

    async def search_users(
        self,
        query: str = "",
        *,
        client_id: str | None = None,
        bearer_token: str | None = None,
    ) -> list[dict[str, Any]]:
        cid = self._resolve_client_id(client_id)
        data = await self._request_mgmt_json(
            "GET",
            f"/api/v1/apps/{quote(cid, safe='')}/users/search",
            params={"q": query.strip()},
            bearer_token=bearer_token,
        )
        return list(data.get("users") or [])

    async def list_members(
        self,
        *,
        query: str = "",
        role: str = "",
        page: int = 1,
        page_size: int = 20,
        client_id: str | None = None,
        bearer_token: str | None = None,
    ) -> dict[str, Any]:
        cid = self._resolve_client_id(client_id)
        params: dict[str, Any] = {"page": max(1, page), "pageSize": min(100, max(1, page_size))}
        if query.strip():
            params["q"] = query.strip()
        if role.strip():
            params["role"] = role.strip()
        return await self._request_mgmt_json(
            "GET",
            f"/api/v1/apps/{quote(cid, safe='')}/members",
            params=params,
            bearer_token=bearer_token,
        )

    async def upsert_member(
        self,
        user_identifier: str,
        *,
        roles: list[str],
        extra_permissions: list[str] | None = None,
        denied_permissions: list[str] | None = None,
        metadata: dict[str, Any] | None = None,
        client_id: str | None = None,
        bearer_token: str | None = None,
    ) -> dict[str, Any]:
        cid = self._resolve_client_id(client_id)
        body = {
            "roles": list(dict.fromkeys(r.strip() for r in roles if r.strip())),
            "extraPermissions": list(dict.fromkeys(p.strip() for p in (extra_permissions or []) if p.strip())),
            "deniedPermissions": list(dict.fromkeys(p.strip() for p in (denied_permissions or []) if p.strip())),
            "metadata": dict(metadata or {}),
        }
        res = await self._request_mgmt_json(
            "PUT",
            f"/api/v1/apps/{quote(cid, safe='')}/members/{quote(user_identifier.strip(), safe='')}",
            json_body=body,
            bearer_token=bearer_token,
        )
        self.invalidate_pdp_cache()
        return res

    async def remove_member(
        self,
        user_identifier: str,
        *,
        client_id: str | None = None,
        bearer_token: str | None = None,
    ) -> dict[str, Any]:
        cid = self._resolve_client_id(client_id)
        res = await self._request_mgmt_json(
            "DELETE",
            f"/api/v1/apps/{quote(cid, safe='')}/members/{quote(user_identifier.strip(), safe='')}",
            bearer_token=bearer_token,
        )
        self.invalidate_pdp_cache()
        return res

    # ------------------------------------------------------------------
    # 5. Downstream In-App Scoped Key Management (/oauth2/app-tokens)
    # ------------------------------------------------------------------

    async def _request_app_tokens(
        self,
        method: str,
        path: str,
        *,
        user_token: str,
        json_body: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        self._require_configured()
        url = f"{self.config.normalized_issuer}{path}"
        headers = {"X-User-Token": user_token.strip()}
        try:
            async with self._make_http_client() as client:
                resp = await client.request(
                    method,
                    url,
                    headers=headers,
                    auth=self._basic_auth(),
                    json=json_body,
                )
        except Exception as exc:
            raise ConnectUpstreamError(
                f"Failed to reach Annealing Connect ({method} {path}): {exc}",
                code="upstream_unreachable",
            ) from exc

        try:
            data = resp.json()
        except Exception:
            data = {"raw": resp.text[:300]}

        if resp.status_code >= 500:
            raise ConnectUpstreamError(
                str(data.get("error_description") or data.get("error") or f"HTTP {resp.status_code}"),
                status_code=resp.status_code,
                code="upstream_error",
                payload=data if isinstance(data, dict) else {},
            )
        if resp.status_code >= 400:
            raise ConnectAPIError(
                str(data.get("error_description") or data.get("error") or f"HTTP {resp.status_code}"),
                status_code=resp.status_code,
                code=str(data.get("error") or f"http_{resp.status_code}"),
                payload=data if isinstance(data, dict) else {},
            )
        return data if isinstance(data, dict) else {"data": data}

    async def list_app_tokens(self, user_token: str) -> dict[str, Any]:
        return await self._request_app_tokens("GET", "/oauth2/app-tokens", user_token=user_token)

    async def create_app_token(
        self,
        user_token: str,
        *,
        name: str,
        token_type: str = "agent",
        permissions: list[str] | None = None,
        expires_in_days: int | None = 90,
    ) -> dict[str, Any]:
        body: dict[str, Any] = {
            "name": name.strip(),
            "tokenType": token_type,
            "expiresInDays": expires_in_days,
        }
        if permissions is not None:
            body["permissions"] = list(permissions)
        return await self._request_app_tokens("POST", "/oauth2/app-tokens", user_token=user_token, json_body=body)

    async def revoke_app_token(self, user_token: str, token_id: str) -> dict[str, Any]:
        return await self._request_app_tokens(
            "DELETE",
            f"/oauth2/app-tokens/{quote(token_id.strip(), safe='')}",
            user_token=user_token,
        )
