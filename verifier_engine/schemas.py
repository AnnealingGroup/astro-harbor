"""Pydantic v2 data contracts for AstroHarbor submissions, rewards, and falsification certificates."""

from __future__ import annotations

from enum import Enum
from pathlib import PurePosixPath
from typing import Any

from pydantic import BaseModel, Field, field_validator, model_validator


class VerdictLabel(str, Enum):
    PC_PRIORITY = "PC_PRIORITY"
    FP_EB = "FP_EB"
    FP_NEB = "FP_NEB"
    FP_ARTIFACT = "FP_ARTIFACT"
    INCONCLUSIVE = "INCONCLUSIVE"


class SubmissionTrack(str, Enum):
    GATE_A = "gate_a"
    GATE_B = "gate_b"


class CertType(str, Enum):
    CERT_NEIGHBOR_BLEND = "CERT_NEIGHBOR_BLEND"
    CERT_LOW_SNR_SPECTRUM = "CERT_LOW_SNR_SPECTRUM"
    CERT_GAIA_NSS_MISMATCH = "CERT_GAIA_NSS_MISMATCH"
    CERT_REPRO_DRIFT = "CERT_REPRO_DRIFT"
    CERT_FALSE_REJECTION = "CERT_FALSE_REJECTION"


class IdentityBlock(BaseModel):
    task_id: str = Field(..., min_length=1, max_length=128)
    batch_id: str = Field(..., min_length=1, max_length=64)
    data_version_sha256: str = Field(..., min_length=4, max_length=128)
    submitter_type: str = Field(default="human_plus_agent", max_length=64)


class DenominatorBlock(BaseModel):
    n_input: int = Field(..., ge=1)
    n_valid: int = Field(..., ge=0)
    n_inconclusive: int = Field(..., ge=0)
    n_planet_candidate: int = Field(..., ge=0)
    n_false_positive: int = Field(..., ge=0)

    @model_validator(mode="after")
    def check_accounting(self) -> DenominatorBlock:
        if self.n_valid + self.n_inconclusive != self.n_input:
            raise ValueError(
                f"Denominator mismatch: n_valid ({self.n_valid}) + n_inconclusive ({self.n_inconclusive}) != n_input ({self.n_input})"
            )
        if self.n_planet_candidate + self.n_false_positive > self.n_valid:
            raise ValueError("n_planet_candidate + n_false_positive cannot exceed n_valid")
        return self


class MeasurementsBlock(BaseModel):
    tess_period_days: float = Field(..., gt=0.0, lt=10000.0)
    tess_odd_even_diff_ppm: float = Field(..., ge=0.0, lt=1e6)
    gaia_rv_semi_amp_kms: float = Field(..., ge=0.0, lt=2000.0)
    gaia_rv_n_epochs: int = Field(..., ge=0, le=5000)
    lamost_delta_rv_kms: float | None = Field(default=None, ge=0.0, lt=2000.0)
    lamost_n_nights: int = Field(..., ge=0, le=1000)
    neighbor_blend_risk: float = Field(..., ge=0.0, le=1.0)


class EvidenceBlock(BaseModel):
    rejection_or_support_reason: str = Field(..., min_length=10, max_length=2000)
    data_sources_used: list[str] = Field(..., min_length=1)
    diagnostic_plot_relpath: str | None = Field(default=None, max_length=256)

    @field_validator("diagnostic_plot_relpath")
    @classmethod
    def validate_safe_relpath(cls, v: str | None) -> str | None:
        if v is None or v == "":
            return None
        if "\\" in v or v.startswith("/"):
            raise ValueError("diagnostic_plot_relpath must be a relative POSIX path")
        posix = PurePosixPath(v)
        if ".." in posix.parts:
            raise ValueError("Path traversal '..' is forbidden in diagnostic_plot_relpath")
        if posix.suffix.lower() not in {".png", ".svg", ".webp"}:
            raise ValueError("diagnostic_plot_relpath must end with .png, .svg, or .webp")
        return str(posix)


class TargetVerdictItem(BaseModel):
    target_id: str = Field(..., min_length=1, max_length=64)
    gaia_dr4_source_id: str = Field(..., min_length=5, max_length=32)
    verdict: VerdictLabel
    confidence: float = Field(..., ge=0.0, le=1.0)
    measurements: MeasurementsBlock
    evidence: EvidenceBlock

    @field_validator("target_id", "gaia_dr4_source_id", mode="before")
    @classmethod
    def force_string_id(cls, v: Any) -> str:
        if isinstance(v, float):
            raise ValueError("ID fields must be exact strings, never floating-point numbers")
        return str(v).strip()


class ProvenanceBlock(BaseModel):
    script_sha256: str = Field(..., min_length=8, max_length=128)
    random_seed: int = 42
    dependencies: dict[str, str] = Field(default_factory=dict)


class VerdictSubmission(BaseModel):
    identity: IdentityBlock
    denominator: DenominatorBlock
    items: list[TargetVerdictItem] = Field(..., min_length=1)
    provenance: ProvenanceBlock

    @model_validator(mode="after")
    def check_items_match_denominator(self) -> VerdictSubmission:
        if len(self.items) != self.denominator.n_input:
            raise ValueError(
                f"items count ({len(self.items)}) does not match denominator.n_input ({self.denominator.n_input})"
            )
        seen_ids = [item.target_id for item in self.items]
        if len(set(seen_ids)) != len(seen_ids):
            raise ValueError("Duplicate target_id entries in submission items")
        n_inc = sum(1 for i in self.items if i.verdict == VerdictLabel.INCONCLUSIVE)
        if n_inc != self.denominator.n_inconclusive:
            raise ValueError("denominator.n_inconclusive does not match items count")
        return self


class RewardReport(BaseModel):
    reward: float = Field(..., ge=0.0, le=1.0)
    passed: bool
    tier: str
    track: SubmissionTrack
    metrics: dict[str, float] = Field(default_factory=dict)
    flags: list[str] = Field(default_factory=list)
    reason: str = ""
    execution_time_sec: float = 0.0
    sandbox_mode: str = "restricted_subprocess"
    data_version_sha256: str = "1.0.0-demo"


class FalsificationCertificate(BaseModel):
    cert_type: CertType
    toi_id: str = Field(..., min_length=1, max_length=64)
    reason: str = Field(..., min_length=10, max_length=2000)
    params: dict[str, Any] = Field(default_factory=dict)
