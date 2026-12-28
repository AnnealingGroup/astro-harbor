"""Pure authorization matching, role mapping, and PKCE helpers aligned with Annealing Connect v1.3.0+."""

from __future__ import annotations

import base64
import hashlib
import hmac
import secrets
from typing import Iterable

CONNECT_ADMIN_APP_ROLES = frozenset({"owner", "admin"})
CONNECT_ADMIN_GLOBAL_ROLES = frozenset({"super_admin"})


def is_connect_token(token: str) -> bool:
    """Return True if a raw Bearer token looks like a Connect PAT, Agent Key, or OAuth JWT."""
    t = (token or "").strip()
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


def sign_pkce_cookie(state: str, code_verifier: str, secret: str) -> str:
    """Bind code_verifier to OIDC state with HMAC-SHA256 for stateless HttpOnly cookie storage."""
    state_hash = hashlib.sha256(state.encode("utf-8")).hexdigest()[:24]
    payload = f"{state_hash}.{code_verifier}"
    sig = hmac.new(secret.encode("utf-8"), payload.encode("utf-8"), hashlib.sha256).hexdigest()[:24]
    return f"{payload}.{sig}"


def verify_pkce_cookie(cookie_val: str | None, expected_state: str, secret: str) -> str | None:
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
    expected_sig = hmac.new(secret.encode("utf-8"), payload.encode("utf-8"), hashlib.sha256).hexdigest()[:24]
    if not hmac.compare_digest(sig, expected_sig):
        return None
    return verifier


def matches_permission(granted: Iterable[str], required: str) -> bool:
    """Match a required permission against Connect grant patterns (exact, `prefix:*`, or `*`)."""
    req = required.strip()
    if not req:
        return True
    for g in granted:
        gg = str(g).strip()
        if gg == "*" or gg == req:
            return True
        if gg.endswith(":*") and req.startswith(gg[:-1]):
            return True
    return False


def is_permission_denied(denied: Iterable[str], required: str) -> bool:
    """Check whether a required permission is blocked by Connect explicit denies."""
    req = required.strip()
    if not req:
        return False
    for d in denied:
        dd = str(d).strip()
        if dd == "*" or dd == req:
            return True
        if dd.endswith(":*") and req.startswith(dd[:-1]):
            return True
    return False


def has_permission(granted: Iterable[str], denied: Iterable[str], required: str) -> bool:
    """Evaluate a permission with strict explicit-deny precedence."""
    if is_permission_denied(denied, required):
        return False
    return matches_permission(granted, required)


def has_admin_role(
    app_roles: Iterable[str] | None,
    global_roles: Iterable[str] | None = None,
) -> bool:
    """Check whether app_roles / global_roles include Connect platform admin privileges."""
    ar = {str(r).strip().lower() for r in (app_roles or [])}
    gr = {str(r).strip().lower() for r in (global_roles or [])}
    return bool(ar & CONNECT_ADMIN_APP_ROLES) or bool(gr & CONNECT_ADMIN_GLOBAL_ROLES)


def has_admin_capability(
    required: str,
    *,
    app_permissions: Iterable[str] | None,
    app_denied_permissions: Iterable[str] | None,
    app_roles: Iterable[str] | None,
    global_roles: Iterable[str] | None = None,
    token_scoped: bool = False,
    allow_admin_role_fallback: bool = True,
) -> bool:
    """Evaluate an `admin:*` capability with strict deny-wins & narrowed-token safety.

    - Explicit denials (`app_denied_permissions`) ALWAYS override grants and roles (including `*`).
    - Narrowed PAT / Agent tokens (`token_scoped=True`) can NEVER escalate via role fallback.
    """
    denied = list(app_denied_permissions or [])
    if is_permission_denied(denied, required):
        return False
    if matches_permission(list(app_permissions or []), required):
        return True
    if allow_admin_role_fallback and not token_scoped and has_admin_role(app_roles, global_roles):
        return True
    return False
