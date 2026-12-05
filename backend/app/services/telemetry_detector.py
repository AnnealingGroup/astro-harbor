"""Backend canonical normalizer & multi-signal Model / Agent Harness detector."""

from __future__ import annotations

import re
from typing import Any

from fastapi import Request

from backend.app.services.model_benchmark import infer_provider

HARNESS_ALIASES: list[tuple[str, str]] = [
    ("codex", "Codex CLI"),
    ("cudax", "Codex CLI"),
    ("claude code", "Claude Code"),
    ("claude-code", "Claude Code"),
    ("claude_code", "Claude Code"),
    ("claudecode", "Claude Code"),
    ("claude", "Claude Code"),
    ("antigravity", "Antigravity"),
    ("agy", "Antigravity"),
    ("openclaw", "OpenClaw"),
    ("opencode", "OpenCode"),
    ("cursor", "Cursor"),
    ("windsurf", "Windsurf"),
    ("aider", "Aider"),
    ("gemini cli", "Gemini CLI"),
    ("gemini-cli", "Gemini CLI"),
]

MODEL_PATTERNS: list[tuple[re.Pattern[str], str]] = [
    (re.compile(r"gpt[-_ ]?5\.3[-_ ]?codex", re.I), "GPT-5.3 Codex"),
    (re.compile(r"gpt[-_ ]?5\.2", re.I), "GPT-5.2"),
    (re.compile(r"gpt[-_ ]?5\.1[-_ ]?codex", re.I), "GPT-5.1 Codex"),
    (re.compile(r"gpt[-_ ]?5[-_ ]?codex", re.I), "GPT-5 Codex"),
    (re.compile(r"gpt[-_ ]?5", re.I), "GPT-5"),
    (re.compile(r"gpt[-_ ]?4o", re.I), "GPT-4o"),
    (re.compile(r"\bo4[-_ ]?mini\b", re.I), "o4-mini"),
    (re.compile(r"\bo3[-_ ]?pro\b", re.I), "o3-pro"),
    (re.compile(r"\bo3\b", re.I), "o3"),
    (re.compile(r"claude[-_ ]?opus[-_ ]?4(?:[.\-_ ]?6)", re.I), "Claude Opus 4.6"),
    (re.compile(r"claude[-_ ]?opus[-_ ]?4(?:[.\-_ ]?5)", re.I), "Claude Opus 4.5"),
    (re.compile(r"claude[-_ ]?opus[-_ ]?4", re.I), "Claude Opus 4"),
    (re.compile(r"claude[-_ ]?sonnet[-_ ]?4(?:[.\-_ ]?5)", re.I), "Claude Sonnet 4.5"),
    (re.compile(r"claude[-_ ]?sonnet[-_ ]?4", re.I), "Claude Sonnet 4"),
    (re.compile(r"claude[-_ ]?haiku[-_ ]?4", re.I), "Claude Haiku 4"),
    (re.compile(r"gemini[-_ ]?3[-_ ]?pro", re.I), "Gemini 3 Pro"),
    (re.compile(r"gemini[-_ ]?2\.5[-_ ]?pro", re.I), "Gemini 2.5 Pro"),
    (re.compile(r"gemini[-_ ]?2\.5[-_ ]?flash", re.I), "Gemini 2.5 Flash"),
    (re.compile(r"gemini[-_ ]?4[-_ ]?neon", re.I), "Gemini 4 Neon"),
    (re.compile(r"deepseek[-_ ]?r1", re.I), "DeepSeek-R1"),
    (re.compile(r"deepseek[-_ ]?v3", re.I), "DeepSeek-V3"),
    (re.compile(r"qwen[-_ ]?3[-_ ]?coder", re.I), "Qwen3 Coder"),
    (re.compile(r"qwen[-_ ]?3", re.I), "Qwen3"),
    (re.compile(r"glm[-_ ]?5", re.I), "GLM-5"),
    (re.compile(r"glm[-_ ]?4\.5", re.I), "GLM-4.5"),
]


def normalize_harness_name(raw: str | None) -> str | None:
    if not raw or not raw.strip():
        return None
    s = raw.strip()
    low = s.lower()
    if low in {"cli", "web", "terminal", "unknown", "unspecified", "unspecified harness"}:
        return "Astro CLI (Terminal)" if low in {"cli", "terminal"} else None
    for alias, canonical in HARNESS_ALIASES:
        if alias in low:
            return canonical
    return s


def normalize_model_name(raw: str | None) -> str | None:
    if not raw or not raw.strip():
        return None
    s = raw.strip()
    if s.lower() in {"unknown", "unspecified", "unspecified model"}:
        return None
    for pat, canonical in MODEL_PATTERNS:
        if pat.search(s):
            return canonical
    return s


def _extract_from_script_header(script_text: str | None) -> tuple[str | None, str | None]:
    if not script_text:
        return None, None
    head = "\n".join(script_text.splitlines()[:25])
    model_hit: str | None = None
    harness_hit: str | None = None
    for pat, canonical in MODEL_PATTERNS:
        if pat.search(head):
            model_hit = canonical
            break
    low_head = head.lower()
    for alias, canonical in HARNESS_ALIASES:
        if alias in low_head:
            harness_hit = canonical
            break
    return model_hit, harness_hit


def resolve_telemetry(
    request: Request | None = None,
    explicit_model: str | None = None,
    explicit_harness: str | None = None,
    explicit_provider: str | None = None,
    verdict_obj: dict[str, Any] | None = None,
    script_text: str | None = None,
    api_key_agent_type: str | None = None,
) -> dict[str, Any]:
    """Automatically resolve canonical Model, Agent Harness, and Provider from multi-source telemetry."""
    signals: list[str] = []
    source = "none"

    hdr_model = request.headers.get("x-astro-detected-model") if request else None
    hdr_harness = request.headers.get("x-astro-detected-harness") if request else None
    hdr_signals = request.headers.get("x-astro-detection-signals") if request else None
    ua = request.headers.get("user-agent") if request else None

    if hdr_signals:
        signals.extend(s.strip() for s in hdr_signals.split(",") if s.strip())

    # 1. Explicit override > Header telemetry > Identity block > Script header > User-Agent > API Key agent_type
    ident = verdict_obj.get("identity") if isinstance(verdict_obj, dict) else {}
    prov = verdict_obj.get("provenance") if isinstance(verdict_obj, dict) else {}
    id_model = ident.get("model_name") if isinstance(ident, dict) else None
    id_harness = ident.get("agent_harness") if isinstance(ident, dict) else None
    if not id_model and isinstance(prov, dict):
        id_model = prov.get("model_name")
    if not id_harness and isinstance(prov, dict):
        id_harness = prov.get("agent_harness")

    sc_model, sc_harness = _extract_from_script_header(script_text)

    raw_model = None
    if explicit_model and explicit_model.strip():
        raw_model = explicit_model
        source = "explicit"
        signals.append("explicit:model")
    elif hdr_model and hdr_model.strip():
        raw_model = hdr_model
        source = "cli_auto"
        signals.append("header:x_astro_detected_model")
    elif id_model:
        raw_model = str(id_model)
        source = "verdict_identity"
        signals.append("verdict:model")
    elif sc_model:
        raw_model = sc_model
        source = "script_signature"
        signals.append("script:header")

    raw_harness = None
    if explicit_harness and explicit_harness.strip():
        raw_harness = explicit_harness
        if source == "none":
            source = "explicit"
        signals.append("explicit:harness")
    elif hdr_harness and hdr_harness.strip():
        raw_harness = hdr_harness
        if source == "none":
            source = "cli_auto"
        signals.append("header:x_astro_detected_harness")
    elif id_harness:
        raw_harness = str(id_harness)
        if source == "none":
            source = "verdict_identity"
        signals.append("verdict:harness")
    elif sc_harness:
        raw_harness = sc_harness
        if source == "none":
            source = "script_signature"
        signals.append("script:harness")
    elif ua:
        ua_harness = normalize_harness_name(ua)
        if ua_harness:
            raw_harness = ua_harness
            if source == "none":
                source = "user_agent"
            signals.append("header:user_agent")
    if raw_harness is None and api_key_agent_type:
        mapped = normalize_harness_name(api_key_agent_type)
        if mapped:
            raw_harness = mapped
            signals.append(f"key_type:{api_key_agent_type}")

    model_name = normalize_model_name(raw_model)
    agent_harness = normalize_harness_name(raw_harness)
    provider = infer_provider(model_name, explicit_provider) if model_name else (explicit_provider or None)

    return {
        "model_name": model_name,
        "agent_harness": agent_harness,
        "model_provider": provider,
        "detection_source": source,
        "signals": list(dict.fromkeys(signals)),
    }
