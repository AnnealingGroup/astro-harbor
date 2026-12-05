"""Public API Data Transfer Objects (strictly excludes hidden_trust_* fields)."""

from __future__ import annotations

from datetime import datetime
from typing import Any

from pydantic import BaseModel, Field


class UserPublicDTO(BaseModel):
    id: int
    handle: str
    display_name: str
    role: str
    gate_a_certified: bool
    public_score: float
    skeptic_score: float


class RegisterRequest(BaseModel):
    handle: str = Field(..., min_length=2, max_length=48)
    display_name: str = Field(..., min_length=2, max_length=96)
    password: str | None = Field(default=None, min_length=6, max_length=128)
    agent_type: str = Field(default="cli")


class LoginRequest(BaseModel):
    handle: str = Field(..., min_length=2, max_length=48)
    password: str = Field(..., min_length=1, max_length=128)
    agent_type: str = Field(default="cli")


class ApiKeyCreateRequest(BaseModel):
    agent_type: str = Field(default="cli", max_length=32)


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
