"""Cross-dialect SQLAlchemy 2.0 async ORM models (10 core tables)."""

from __future__ import annotations

from datetime import datetime, timezone

from sqlalchemy import (
    JSON,
    Boolean,
    DateTime,
    Float,
    ForeignKey,
    Integer,
    String,
    Text,
)
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


class Base(DeclarativeBase):
    pass


class User(Base):
    __tablename__ = "users"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    handle: Mapped[str] = mapped_column(String(64), unique=True, index=True)
    display_name: Mapped[str] = mapped_column(String(128))
    email: Mapped[str | None] = mapped_column(String(160), nullable=True, index=True)
    connect_sub: Mapped[str | None] = mapped_column(String(64), nullable=True, unique=True, index=True)
    password_hash: Mapped[str | None] = mapped_column(String(256), nullable=True)
    password_changed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    role: Mapped[str] = mapped_column(String(32), default="contestant")  # contestant | skeptic | expert | admin
    hidden_trust_alpha: Mapped[float] = mapped_column(Float, default=2.0)
    hidden_trust_beta: Mapped[float] = mapped_column(Float, default=1.0)
    gate_a_certified: Mapped[bool] = mapped_column(Boolean, default=False)
    public_score: Mapped[float] = mapped_column(Float, default=500.0)
    skeptic_score: Mapped[float] = mapped_column(Float, default=0.0)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class ApiKey(Base):
    __tablename__ = "api_keys"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    key_hash: Mapped[str] = mapped_column(String(128), unique=True, index=True)
    key_prefix: Mapped[str] = mapped_column(String(24))
    agent_type: Mapped[str] = mapped_column(String(32), default="cli")  # openclaw | codex | cli | web | agent
    label: Mapped[str | None] = mapped_column(String(64), nullable=True)
    harness_hint: Mapped[str | None] = mapped_column(String(64), nullable=True)
    rate_limit_rpm: Mapped[int] = mapped_column(Integer, default=60)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class WebSession(Base):
    __tablename__ = "web_sessions"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    token_hash: Mapped[str] = mapped_column(String(128), unique=True, index=True)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class PasswordRecoveryToken(Base):
    __tablename__ = "password_recovery_tokens"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    token_hash: Mapped[str] = mapped_column(String(128), unique=True, index=True)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    used: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class Task(Base):
    __tablename__ = "tasks"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    slug: Mapped[str] = mapped_column(String(64), unique=True, index=True)
    title: Mapped[str] = mapped_column(String(256))
    harbor_toml_json: Mapped[dict] = mapped_column(JSON, default=dict)
    data_version_sha256: Mapped[str] = mapped_column(String(128), default="1.0.0-demo")
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)


class WeeklyBatch(Base):
    __tablename__ = "weekly_batches"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    task_id: Mapped[int] = mapped_column(ForeignKey("tasks.id"), index=True)
    batch_code: Mapped[str] = mapped_column(String(64), unique=True, index=True)
    title: Mapped[str] = mapped_column(String(256))
    release_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    challenge_close_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    target_count: Mapped[int] = mapped_column(Integer, default=20)


class ToiTarget(Base):
    __tablename__ = "toi_targets"

    toi_id: Mapped[str] = mapped_column(String(64), primary_key=True)
    gaia_dr4_source_id: Mapped[str] = mapped_column(String(32), index=True)
    batch_id: Mapped[int] = mapped_column(ForeignKey("weekly_batches.id"), index=True)
    ra_deg: Mapped[float] = mapped_column(Float)
    dec_deg: Mapped[float] = mapped_column(Float)
    tess_period_days: Mapped[float] = mapped_column(Float)
    tess_t0_bjd: Mapped[float] = mapped_column(Float)
    tess_depth_ppm: Mapped[float] = mapped_column(Float)
    tmag: Mapped[float] = mapped_column(Float, default=11.5)
    gaia_gmag: Mapped[float] = mapped_column(Float, default=11.6)
    exofop_spec_count: Mapped[int] = mapped_column(Integer, default=0)
    lamost_n_nights: Mapped[int] = mapped_column(Integer, default=0)
    available_sources: Mapped[list] = mapped_column(JSON, default=list)
    is_demo_benchmark: Mapped[bool] = mapped_column(Boolean, default=False)
    status: Mapped[str] = mapped_column(String(32), default="UNCLAIMED")


class Submission(Base):
    __tablename__ = "submissions"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    task_id: Mapped[int] = mapped_column(ForeignKey("tasks.id"), index=True)
    batch_id: Mapped[int] = mapped_column(ForeignKey("weekly_batches.id"), index=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    track: Mapped[str] = mapped_column(String(16), default="gate_b")  # gate_a | gate_b
    submission_type: Mapped[str] = mapped_column(String(32), default="PRIMARY")  # PRIMARY | CROSS_REPRO
    model_name: Mapped[str | None] = mapped_column(String(96), nullable=True, index=True)
    agent_harness: Mapped[str | None] = mapped_column(String(96), nullable=True, index=True)
    model_provider: Mapped[str | None] = mapped_column(String(32), nullable=True)
    target_ids_json: Mapped[list] = mapped_column(JSON, default=list)
    verdict_json: Mapped[dict] = mapped_column(JSON, default=dict)
    script_uri: Mapped[str] = mapped_column(String(512))
    stake_amount: Mapped[float] = mapped_column(Float, default=0.0)
    status: Mapped[str] = mapped_column(String(32), default="QUEUED")  # QUEUED|RUNNING|VERIFIED|FAILED|CHALLENGE_WINDOW|CROSS_CONFIRMED|REFUTED
    eval_state: Mapped[str] = mapped_column(String(32), default="QUEUED")  # QUEUED|EVALUATING|PROVISIONAL|SCORED|ZEROED|EVAL_FAILED
    zero_reason: Mapped[str | None] = mapped_column(String(256), nullable=True)
    counts_toward_quota: Mapped[bool] = mapped_column(Boolean, default=True)
    trust_tier: Mapped[str] = mapped_column(String(32), default="CLI-Inferred")
    trace_attestation_json: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    public_reward: Mapped[float] = mapped_column(Float, default=0.0)
    content_sha256: Mapped[str | None] = mapped_column(String(64), nullable=True, index=True)
    competition: Mapped[str | None] = mapped_column(String(64), nullable=True)
    submission_mode: Mapped[str] = mapped_column(String(32), default="multipart")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class VerificationRun(Base):
    __tablename__ = "verification_runs"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    submission_id: Mapped[int] = mapped_column(ForeignKey("submissions.id"), index=True)
    sandbox_mode: Mapped[str] = mapped_column(String(32), default="restricted_subprocess")
    l0_passed: Mapped[bool] = mapped_column(Boolean, default=False)
    l1_score: Mapped[float] = mapped_column(Float, default=0.0)
    l2_flags: Mapped[list] = mapped_column(JSON, default=list)
    reward_json: Mapped[dict] = mapped_column(JSON, default=dict)
    atif_log_uri: Mapped[str | None] = mapped_column(String(512), nullable=True)
    duration_sec: Mapped[float] = mapped_column(Float, default=0.0)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class PeerChallenge(Base):
    __tablename__ = "peer_challenges"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    target_submission_id: Mapped[int] = mapped_column(ForeignKey("submissions.id"), index=True)
    toi_id: Mapped[str] = mapped_column(ForeignKey("toi_targets.toi_id"), index=True)
    challenger_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    cert_type: Mapped[str] = mapped_column(String(64))
    reason: Mapped[str] = mapped_column(Text)
    cert_params_json: Mapped[dict] = mapped_column(JSON, default=dict)
    attack_script_uri: Mapped[str | None] = mapped_column(String(512), nullable=True)
    stake_amount: Mapped[float] = mapped_column(Float, default=50.0)
    verdict_status: Mapped[str] = mapped_column(String(32), default="PENDING")  # PENDING|UPHELD|REJECTED
    adjudication_reason: Mapped[str] = mapped_column(Text, default="")
    rule_promoted: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class ObservatorySlot(Base):
    __tablename__ = "observatory_slots"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    slot_id: Mapped[str] = mapped_column(String(64), unique=True, index=True)
    toi_id: Mapped[str] = mapped_column(String(64), index=True)
    gaia_dr4_source_id: Mapped[str] = mapped_column(String(32))
    observatory: Mapped[str] = mapped_column(String(64), default="XINGLONG_216_AND_SCHMIDT")
    ra_deg: Mapped[float] = mapped_column(Float)
    dec_deg: Mapped[float] = mapped_column(Float)
    window_start_utc: Mapped[str] = mapped_column(String(64))
    window_end_utc: Mapped[str] = mapped_column(String(64))
    max_alt_deg: Mapped[float] = mapped_column(Float)
    min_airmass: Mapped[float] = mapped_column(Float)
    sun_alt_deg: Mapped[float] = mapped_column(Float)
    transit_phase_hint: Mapped[str] = mapped_column(String(64), default="QUADRATURE_RV_MAX")
    expert_approver_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    obs_status: Mapped[str] = mapped_column(String(32), default="AVAILABLE")  # AVAILABLE|APPROVED|OBS_SCHEDULED|COMPLETED
    followup_result_json: Mapped[dict | None] = mapped_column(JSON, nullable=True)


class CreditLedger(Base):
    __tablename__ = "credit_ledger"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    toi_id: Mapped[str] = mapped_column(String(64), index=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    contribution_role: Mapped[str] = mapped_column(String(32))  # DISCOVERER|CROSS_VERIFIER|SKEPTIC_HUNTER
    weight: Mapped[float] = mapped_column(Float, default=1.0)
    points_delta: Mapped[float] = mapped_column(Float, default=0.0)
    evidence_hash: Mapped[str] = mapped_column(String(128))
    note: Mapped[str] = mapped_column(Text, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class ModelEvalRun(Base):
    __tablename__ = "model_eval_runs"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    suite_id: Mapped[str] = mapped_column(String(64), default="astro-harbor-toi-rlvr-v1", index=True)
    task_id: Mapped[str] = mapped_column(String(64), index=True)
    tier: Mapped[str] = mapped_column(String(16), default="T2")  # T1 | T2 | T3 | GATE_A
    model_name: Mapped[str] = mapped_column(String(96), index=True)
    agent_harness: Mapped[str] = mapped_column(String(96), index=True)
    model_provider: Mapped[str] = mapped_column(String(32), default="other")
    passed: Mapped[bool] = mapped_column(Boolean, default=False)
    reward: Mapped[float] = mapped_column(Float, default=0.0)
    score_100: Mapped[float] = mapped_column(Float, default=0.0)
    l1_class_f1: Mapped[float | None] = mapped_column(Float, nullable=True)
    l1_trap_rejection_rate: Mapped[float | None] = mapped_column(Float, nullable=True)
    l1_rv_amp_mae_kms: Mapped[float | None] = mapped_column(Float, nullable=True)
    wall_time_sec: Mapped[float] = mapped_column(Float, default=0.0)
    token_usage: Mapped[int | None] = mapped_column(Integer, nullable=True)
    is_reference_baseline: Mapped[bool] = mapped_column(Boolean, default=False)
    eval_mode: Mapped[str] = mapped_column(String(32), default="harbor_docker")
    trust_tier: Mapped[str] = mapped_column(String(32), default="Verified-Container")
    trace_attestation_json: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    verifier_flags_json: Mapped[list] = mapped_column(JSON, default=list)
    reward_detail_json: Mapped[dict] = mapped_column(JSON, default=dict)
    script_snippet: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
