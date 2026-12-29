"""Public API Data Transfer Objects (strictly excludes hidden_trust_* fields)."""

from __future__ import annotations

from datetime import datetime
from typing import Any

from pydantic import BaseModel, Field, field_validator


class UserPublicDTO(BaseModel):
    id: int
    handle: str
    display_name: str
    email: str | None = None
    role: str
    gate_a_certified: bool
    public_score: float
    skeptic_score: float
    connect_linked: bool = False
    connect_sub: str | None = None


class RegisterRequest(BaseModel):
    handle: str = Field(..., min_length=3, max_length=48, pattern=r"^[a-zA-Z0-9_.-]+$")
    display_name: str = Field(..., min_length=2, max_length=96)
    email: str | None = Field(default=None, max_length=160)
    password: str = Field(..., min_length=8, max_length=128)
    agent_type: str = Field(default="cli")

    @field_validator("email")
    @classmethod
    def check_email(cls, v: str | None) -> str | None:
        if v is None:
            return None
        cleaned = v.strip().lower()
        if not cleaned:
            return None
        if "@" not in cleaned or "." not in cleaned.split("@", 1)[-1]:
            raise ValueError("Invalid email address format")
        return cleaned


class LoginRequest(BaseModel):
    handle: str = Field(..., min_length=2, max_length=48)
    password: str = Field(..., min_length=1, max_length=128)
    agent_type: str = Field(default="cli")


class SessionFromKeyRequest(BaseModel):
    api_key: str = Field(..., min_length=8, max_length=2048)


class PasswordChangeRequest(BaseModel):
    current_password: str = Field(..., min_length=1, max_length=128)
    new_password: str = Field(..., min_length=8, max_length=128)


class PasswordResetConfirmRequest(BaseModel):
    handle: str = Field(..., min_length=2, max_length=48)
    recovery_code: str = Field(..., min_length=8, max_length=128)
    new_password: str = Field(..., min_length=8, max_length=128)


class ApiKeyCreateRequest(BaseModel):
    agent_type: str = Field(default="cli", max_length=32)
    label: str | None = Field(default=None, max_length=64)
    harness_hint: str | None = Field(default=None, max_length=64)
    expires_in_days: int | None = Field(default=None, ge=1, le=365)


class DemoSwitchRequest(BaseModel):
    role: str = Field(..., pattern="^(contestant|skeptic|expert)$")


class ClaimBatchRequest(BaseModel):
    track: str = Field(default="gate_b", pattern="^(gate_a|gate_b)$")
    toi_ids: list[str] | None = None
    limit: int = Field(default=3, ge=1, le=20)


class ChallengeCreateRequest(BaseModel):
    target_submission_id: int
    toi_id: str
    cert_type: str
    reason: str = Field(..., min_length=10, max_length=2000)
    params: dict[str, Any] = Field(default_factory=dict)


class ObservatoryCallbackRequest(BaseModel):
    slot_id: str
    confirmed_planet: bool
    measured_rv_k_kms: float | None = None
    notes: str = ""


class ModelEvalRunItemDTO(BaseModel):
    task_id: str = Field(..., min_length=2, max_length=64)
    tier: str | None = Field(default=None, max_length=16)
    passed: bool
    reward: float = Field(..., ge=0.0, le=1.0)
    score_100: float | None = Field(default=None, ge=0.0, le=100.0)
    l1_class_f1: float | None = Field(default=None, ge=0.0, le=1.0)
    l1_trap_rejection_rate: float | None = Field(default=None, ge=0.0, le=1.0)
    l1_rv_amp_mae_kms: float | None = Field(default=None, ge=0.0)
    wall_time_sec: float = Field(default=0.0, ge=0.0)
    token_usage: int | None = Field(default=None, ge=0)
    verifier_flags: list[str] = Field(default_factory=list)
    reward_detail: dict[str, Any] = Field(default_factory=dict)
    script_snippet: str | None = Field(default=None, max_length=8000)


class ModelEvalBatchUploadRequest(BaseModel):
    suite_id: str = Field(default="astro-harbor-toi-rlvr-v1", max_length=64)
    model_name: str | None = Field(default=None, max_length=96)
    agent_harness: str | None = Field(default=None, max_length=96)
    model_provider: str | None = Field(default=None, max_length=32)
    eval_mode: str = Field(default="harbor_docker", max_length=32)
    trace_summary: dict[str, Any] | None = Field(default=None)
    runs: list[ModelEvalRunItemDTO] = Field(..., min_length=1, max_length=50)

