"""Strict Annealing Connect v1.3.0+ OIDC (PKCE S256) + RFC 7662 Introspect + Real-Time PDP client.

Design principles (aligned with Annealing Connect v1.3.0 security contract):
  - Confidential client credentials (`ASTRO_OIDC_CLIENT_ID` + `ASTRO_OIDC_CLIENT_SECRET`) are used via
    HTTP Basic Auth for `/oauth2/token`, `/oauth2/introspect`, and `/api/v1/authz/check`.
  - No fallback to unauthenticated `/oauth2/userinfo` when `/oauth2/introspect` rejects a token
    (prevents bypassing `authz_enabled`, `access_mode=restricted`, or `app_denied_permissions`).
  - Supports real-time PDP authorization (`POST /api/v1/authz/check`) for both Connect Bearer tokens
    (JWT / `at_pat_` / `at_agent_`) and Connect-linked web sessions (`userId = user.connect_sub`).
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import secrets
import time
from typing import Any

import httpx

from backend.app.config import settings

INTROSPECT_CACHE_TTL_SEC = 20.0
PDP_CACHE_TTL_SEC = 15.0
PKCE_COOKIE_NAME = "astro_oidc_pkce"

_introspect_cache: dict[str, tuple[float, dict[str, Any]]] = {}
_pdp_cache: dict[str, tuple[float, tuple[int, dict[str, Any]]]] = {}


def clear_connect_caches() -> None:
    _introspect_cache.clear()
    _pdp_cache.clear()


def is_connect_configured() -> bool:
    return bool(
        (settings.oidc_issuer or "").strip()
        and (settings.oidc_client_id or "").strip()
        and (settings.oidc_client_secret or "").strip()
    )


def is_connect_token(token: str) -> bool:
    t = token.strip()
    if not t or t.startswith("astro_"):
        return False
    if t.startswith("at_pat_") or t.startswith("at_agent_"):
        return True
    return t.count(".") == 2 and len(t) >= 40


def generate_pkce_pair() -> tuple[str, str]:
    """Generate RFC 7636 PKCE (code_verifier, S256 code_challenge)."""
    verifier = secrets.token_urlsafe(48)
    digest = hashlib.sha256(verifier.encode("ascii")).digest()
    challenge = base64.urlsafe_b64encode(digest).decode("ascii").rstrip("=")
    return verifier, challenge


def sign_pkce_cookie(state: str, code_verifier: str) -> str:
    """Bind code_verifier to OIDC state with HMAC-SHA256 for stateless HttpOnly cookie storage."""
    state_hash = hashlib.sha256(state.encode("utf-8")).hexdigest()[:24]
    payload = f"{state_hash}.{code_verifier}"
    sig = hmac.new(
        settings.session_secret.encode("utf-8"),
        payload.encode("utf-8"),
        hashlib.sha256,
    ).hexdigest()[:24]
    return f"{payload}.{sig}"


def verify_pkce_cookie(cookie_val: str | None, expected_state: str) -> str | None:
    if not cookie_val:
        return None
    parts = cookie_val.split(".", 2)
    if len(parts) != 3:
        return None
    state_hash, verifier, sig = parts
    expected_hash = hashlib.sha256(expected_state.encode("utf-8")).hexdigest()[:24]
    if not hmac.compare_digest(state_hash, expected_hash):
        return None
    payload = f"{state_hash}.{verifier}"
    expected_sig = hmac.new(
        settings.session_secret.encode("utf-8"),
        payload.encode("utf-8"),
        hashlib.sha256,
    ).hexdigest()[:24]
    if not hmac.compare_digest(sig, expected_sig):
        return None
    return verifier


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


def _prune_cache(cache: dict[str, tuple[float, Any]], now: float, max_entries: int = 512) -> None:
    if len(cache) <= max_entries:
        return
    expired = [k for k, (exp_ts, _) in cache.items() if exp_ts <= now]
    for k in expired:
        cache.pop(k, None)


def _normalize_introspect_payload(body: dict[str, Any]) -> dict[str, Any]:
    scopes = [s for s in str(body.get("scope") or "").split() if s]
    roles = [str(r) for r in (body.get("roles") or [])] if isinstance(body.get("roles"), list) else []
    permissions = [str(p) for p in (body.get("permissions") or [])] if isinstance(body.get("permissions"), list) else []
    app_roles = [str(r) for r in (body.get("app_roles") or [])] if isinstance(body.get("app_roles"), list) else []
    app_permissions = [str(p) for p in (body.get("app_permissions") or [])] if isinstance(body.get("app_permissions"), list) else []
    app_denied = [str(p) for p in (body.get("app_denied_permissions") or [])] if isinstance(body.get("app_denied_permissions"), list) else []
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
        "app_id": body.get("app_id") or settings.oidc_client_id,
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


async def exchange_oidc_code(
    code: str,
    *,
    code_verifier: str | None = None,
) -> tuple[int, dict[str, Any]]:
    """Exchange OAuth 2.0 authorization code + PKCE code_verifier at Connect /oauth2/token."""
    if not is_connect_configured():
        return 503, {"error": "oidc_not_configured"}
    issuer = settings.oidc_issuer.rstrip("/")
    form: dict[str, str] = {
        "grant_type": "authorization_code",
        "code": code,
        "redirect_uri": settings.oidc_redirect_uri,
    }
    if code_verifier:
        form["code_verifier"] = code_verifier
    try:
        async with httpx.AsyncClient(timeout=12.0) as client:
            resp = await client.post(
                f"{issuer}/oauth2/token",
                auth=(settings.oidc_client_id, settings.oidc_client_secret),
                data=form,
            )
            try:
                data = resp.json()
            except Exception:
                data = {"error": f"http_{resp.status_code}", "raw": resp.text[:200]}
            return resp.status_code, data
    except Exception as exc:
        return 502, {"error": "oidc_network_error", "error_description": str(exc)}


async def introspect_connect_token(
    raw_token: str,
    *,
    use_cache: bool = True,
) -> tuple[dict[str, Any] | None, str]:
    """Validate an Annealing Connect Bearer token strictly via confidential POST /oauth2/introspect."""
    if not is_connect_configured():
        return None, "connect_not_configured"
    tok = raw_token.strip()
    if not tok:
        return None, "invalid_token"

    cache_key = hashlib.sha256(f"{settings.oidc_client_id}:{tok}".encode("utf-8")).hexdigest()
    now = time.time()
    if use_cache:
        cached = _introspect_cache.get(cache_key)
        if cached and cached[0] > now:
            return cached[1], ""

    issuer = settings.oidc_issuer.rstrip("/")
    try:
        async with httpx.AsyncClient(timeout=8.0) as client:
            resp = await client.post(
                f"{issuer}/oauth2/introspect",
                auth=(settings.oidc_client_id, settings.oidc_client_secret),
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
        _introspect_cache.pop(cache_key, None)
        reason = str(body.get("reason") or body.get("error") or "invalid_token")
        return None, reason

    normalized = _normalize_introspect_payload(body)
    exp = normalized.get("exp")
    ttl = INTROSPECT_CACHE_TTL_SEC
    if isinstance(exp, (int, float)) and exp > now:
        ttl = min(ttl, max(1.0, float(exp) - now))
    _introspect_cache[cache_key] = (now + ttl, normalized)
    _prune_cache(_introspect_cache, now)
    return normalized, ""


async def check_connect_authz(
    *,
    token: str | None = None,
    user_id: str | None = None,
    permissions: list[str] | None = None,
    roles: list[str] | None = None,
    mode: str = "all",
    use_cache: bool = True,
) -> tuple[int, dict[str, Any]]:
    """Query Annealing Connect v1.3.0 central PDP (POST /api/v1/authz/check) via confidential Basic Auth."""
    if not is_connect_configured():
        return 503, {"allowed": False, "reason": "connect_not_configured"}
    if not token and not user_id:
        return 400, {"allowed": False, "reason": "missing_subject"}

    perms_norm = sorted({p.strip() for p in (permissions or []) if p and p.strip()})
    roles_norm = sorted({r.strip() for r in (roles or []) if r and r.strip()})
    subj_key = (
        f"tok:{hashlib.sha256(token.strip().encode('utf-8')).hexdigest()}"
        if token
        else f"uid:{user_id.strip()}"
    )
    cache_key = f"{settings.oidc_client_id}|{subj_key}|{mode}|{','.join(perms_norm)}|{','.join(roles_norm)}"
    now = time.time()
    if use_cache:
        cached = _pdp_cache.get(cache_key)
        if cached and cached[0] > now:
            return cached[1]

    payload: dict[str, Any] = {
        "clientId": settings.oidc_client_id,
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

    issuer = settings.oidc_issuer.rstrip("/")
    try:
        async with httpx.AsyncClient(timeout=8.0) as client:
            resp = await client.post(
                f"{issuer}/api/v1/authz/check",
                auth=(settings.oidc_client_id, settings.oidc_client_secret),
                json=payload,
            )
    except Exception as exc:
        return 502, {"allowed": False, "reason": "upstream_unreachable", "detail": str(exc)}

    try:
        body = resp.json()
    except Exception:
        body = {"allowed": False, "reason": f"http_{resp.status_code}"}

    result = (resp.status_code, body)
    if resp.status_code == 200:
        _pdp_cache[cache_key] = (now + PDP_CACHE_TTL_SEC, result)
        _prune_cache(_pdp_cache, now)
    return result
