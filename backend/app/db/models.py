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
    UniqueConstraint,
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
    key_scope: Mapped[str] = mapped_column(String(24), default="participant")  # participant | admin
    scopes_json: Mapped[list[str] | None] = mapped_column(JSON, nullable=True)
    rate_limit_rpm: Mapped[int] = mapped_column(Integer, default=60)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    last_used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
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
    track: Mapped[str] = mapped_column(String(64), default="gate_b")  # legacy gate_a/gate_b or v3 track ids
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


class TaskPackageSubmission(Base):
    """Task-authoring track: uploaded Harbor task package + static review pipeline result."""

    __tablename__ = "task_package_submissions"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    title: Mapped[str] = mapped_column(String(200))
    task_slug: Mapped[str] = mapped_column(String(64), index=True)
    target_track: Mapped[str] = mapped_column(String(64), default="new-track")
    description: Mapped[str] = mapped_column(Text, default="")
    package_filename: Mapped[str] = mapped_column(String(200))
    package_uri: Mapped[str] = mapped_column(String(512))
    package_bytes: Mapped[int] = mapped_column(Integer, default=0)
    package_sha256: Mapped[str] = mapped_column(String(64), index=True)
    status: Mapped[str] = mapped_column(String(32), default="QUEUED", index=True)  # QUEUED|RUNNING|COMPLETED|FAILED
    score: Mapped[float] = mapped_column(Float, default=0.0)
    grade: Mapped[str] = mapped_column(String(4), default="D")
    passed: Mapped[bool] = mapped_column(Boolean, default=False)
    review_json: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    error_message: Mapped[str | None] = mapped_column(Text, nullable=True)
    parent_submission_id: Mapped[int | None] = mapped_column(Integer, nullable=True, index=True)
    version_tag: Mapped[str] = mapped_column(String(32), default="v1")
    tags_json: Mapped[list] = mapped_column(JSON, default=list)
    dedup_json: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    checklist_feedback_json: Mapped[list] = mapped_column(JSON, default=list)
    in_public_bank: Mapped[bool] = mapped_column(Boolean, default=False, index=True)
    effective_submission: Mapped[bool] = mapped_column(Boolean, default=True)
    score_penalty_total: Mapped[float] = mapped_column(Float, default=0.0)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, index=True)
    reviewed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class TaskCommunityReview(Base):
    """Stage 3: Public community peer review / discussion / counterexample / fork improvement."""

    __tablename__ = "task_community_reviews"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    task_submission_id: Mapped[int] = mapped_column(ForeignKey("task_package_submissions.id"), index=True)
    reviewer_user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    reviewer_handle: Mapped[str] = mapped_column(String(64), default="")
    reviewer_display_name: Mapped[str] = mapped_column(String(128), default="")
    review_type: Mapped[str] = mapped_column(String(32), default="critique")  # critique | counterexample | fork_improvement
    title: Mapped[str] = mapped_column(String(200), default="")
    summary: Mapped[str] = mapped_column(String(500), default="")
    details: Mapped[str] = mapped_column(Text, default="")
    counterexample_code: Mapped[str | None] = mapped_column(Text, nullable=True)
    evidence_bundle_uri: Mapped[str | None] = mapped_column(String(512), nullable=True)
    evidence_bundle_filename: Mapped[str | None] = mapped_column(String(200), nullable=True)
    evidence_bundle_sha256: Mapped[str | None] = mapped_column(String(64), nullable=True)
    forked_submission_id: Mapped[int | None] = mapped_column(Integer, nullable=True, index=True)
    tags_json: Mapped[list] = mapped_column(JSON, default=list)
    status: Mapped[str] = mapped_column(String(24), default="open", index=True)  # open | accepted | rejected | superseded
    verdict_note: Mapped[str] = mapped_column(Text, default="")
    score_penalty: Mapped[float] = mapped_column(Float, default=0.0)
    reviewer_points: Mapped[float] = mapped_column(Float, default=0.0)
    triggered_patch_code: Mapped[str | None] = mapped_column(String(32), nullable=True)
    adjudicated_by: Mapped[str | None] = mapped_column(String(64), nullable=True)
    adjudicated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, index=True)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow)


class TaskSolutionSubmission(Base):
    """Standalone solution submission evaluated against an existing public bank task's original verifier."""

    __tablename__ = "task_solution_submissions"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    task_submission_id: Mapped[int] = mapped_column(ForeignKey("task_package_submissions.id"), index=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    summary: Mapped[str] = mapped_column(String(500), default="")
    solution_filename: Mapped[str] = mapped_column(String(200), default="solve.sh")
    solution_uri: Mapped[str] = mapped_column(String(512), default="")
    solution_bytes: Mapped[int] = mapped_column(Integer, default=0)
    solution_sha256: Mapped[str] = mapped_column(String(64), index=True)
    status: Mapped[str] = mapped_column(String(32), default="QUEUED", index=True)  # QUEUED|RUNNING|COMPLETED|FAILED
    reward: Mapped[float | None] = mapped_column(Float, nullable=True)
    baseline_reward: Mapped[float | None] = mapped_column(Float, nullable=True)
    reward_delta: Mapped[float | None] = mapped_column(Float, nullable=True)
    improvement_points: Mapped[float] = mapped_column(Float, default=0.0)
    metrics_json: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    error_message: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, index=True)
    evaluated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class PipelinePatchRule(Base):
    """Stage 4: Editor / RSI Loop forward-compatible Checklist patch rules (e.g. D1: 题目过于简单 -5)."""

    __tablename__ = "pipeline_patch_rules"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    code: Mapped[str] = mapped_column(String(32), unique=True, index=True)
    category: Mapped[str] = mapped_column(String(32), default="deduction")  # deduction | veto | check | quality | taste
    title: Mapped[str] = mapped_column(String(160))
    description: Mapped[str] = mapped_column(Text, default="")
    default_delta: Mapped[float] = mapped_column(Float, default=-5.0)
    enabled: Mapped[bool] = mapped_column(Boolean, default=True, index=True)
    source_review_id: Mapped[int | None] = mapped_column(Integer, nullable=True)
    created_by: Mapped[str] = mapped_column(String(64), default="editor")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, index=True)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow)


class ScientificTeamNote(Base):
    """Stage 4: Scientific team review opinions, revision suggestions, assignments, and retrospectives."""

    __tablename__ = "scientific_team_notes"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    task_submission_id: Mapped[int | None] = mapped_column(Integer, nullable=True, index=True)
    author_name: Mapped[str] = mapped_column(String(64), default="editor")
    role: Mapped[str] = mapped_column(String(32), default="scientist")  # editor | scientist | reviewer
    note_type: Mapped[str] = mapped_column(String(32), default="review_opinion")  # review_opinion | revision_suggestion | assignment | retrospective
    assignee: Mapped[str] = mapped_column(String(64), default="")
    status: Mapped[str] = mapped_column(String(24), default="open", index=True)  # open | in_progress | resolved
    content: Mapped[str] = mapped_column(Text, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, index=True)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow)


class SubmissionAppeal(Base):
    """Stage 4: Contestant appeal / dispute channel (via CLI `gaia appeal` or Web)."""

    __tablename__ = "submission_appeals"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    submission_type: Mapped[str] = mapped_column(String(24), default="author", index=True)  # author | solve
    submission_id: Mapped[int] = mapped_column(Integer, index=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    user_handle: Mapped[str] = mapped_column(String(64), default="")
    user_display_name: Mapped[str] = mapped_column(String(128), default="")
    reason: Mapped[str] = mapped_column(Text)
    checklist_codes_json: Mapped[list] = mapped_column(JSON, default=list)
    evidence: Mapped[str] = mapped_column(Text, default="")
    status: Mapped[str] = mapped_column(String(24), default="pending", index=True)  # pending | under_review | upheld | dismissed
    editor_response: Mapped[str] = mapped_column(Text, default="")
    score_adjustment: Mapped[float] = mapped_column(Float, default=0.0)
    resolved_by: Mapped[str | None] = mapped_column(String(64), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, index=True)
    resolved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class LeaderboardRefreshRun(Base):
    """Scheduled (daily 18:00 Asia/Shanghai) and manual leaderboard refresh audit log."""

    __tablename__ = "leaderboard_refresh_runs"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    trigger_type: Mapped[str] = mapped_column(String(24), default="scheduled")  # scheduled | manual
    triggered_by: Mapped[str] = mapped_column(String(64), default="scheduler")
    schedule_time: Mapped[str] = mapped_column(String(64), default="18:00 Asia/Shanghai")
    solve_entries_count: Mapped[int] = mapped_column(Integer, default=0)
    author_entries_count: Mapped[int] = mapped_column(Integer, default=0)
    reviewer_entries_count: Mapped[int] = mapped_column(Integer, default=0)
    summary_json: Mapped[dict] = mapped_column(JSON, default=dict)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, index=True)


class AdminAuditLog(Base):
    """Immutable audit log for all /api/v1/admin/* manual reviews and score overrides."""

    __tablename__ = "admin_audit_logs"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    actor: Mapped[str] = mapped_column(String(64), index=True)
    action: Mapped[str] = mapped_column(String(64), index=True)
    target_type: Mapped[str] = mapped_column(String(64))
    target_id: Mapped[str] = mapped_column(String(64), index=True)
    reason: Mapped[str] = mapped_column(Text, default="")
    before_json: Mapped[dict] = mapped_column(JSON, default=dict)
    after_json: Mapped[dict] = mapped_column(JSON, default=dict)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, index=True)


class AdminPipelineConfig(Base):
    """Versioned dynamic configuration for task-authoring L0-L3 & L5 paper-review rubrics."""

    __tablename__ = "admin_pipeline_configs"

    key: Mapped[str] = mapped_column(String(64), primary_key=True)
    config_json: Mapped[dict] = mapped_column(JSON, default=dict)
    version: Mapped[int] = mapped_column(Integer, default=1)
    updated_by: Mapped[str] = mapped_column(String(64), default="system")
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class Team(Base):
    """Competition team entity supporting multi-member participation and shared scoring."""

    __tablename__ = "teams"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    name: Mapped[str] = mapped_column(String(80), index=True)
    invite_code: Mapped[str] = mapped_column(String(24), unique=True, index=True)
    captain_user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    affiliation: Mapped[str] = mapped_column(String(120), default="")
    selected_tracks_json: Mapped[list] = mapped_column(JSON, default=list)
    starter_task_choice: Mapped[str] = mapped_column(String(32), default="")
    members_note: Mapped[str] = mapped_column(String(240), default="")
    max_members: Mapped[int] = mapped_column(Integer, default=5)
    status: Mapped[str] = mapped_column(String(32), default="active")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow)


class TeamMember(Base):
    """Membership binding each participant account to at most one active competition team."""

    __tablename__ = "team_members"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    team_id: Mapped[int] = mapped_column(ForeignKey("teams.id"), index=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), unique=True, index=True)
    role: Mapped[str] = mapped_column(String(24), default="member")  # captain | member
    joined_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class TeamRegistration(Base):
    """Participant team registration & selected competition tracks."""

    __tablename__ = "team_registrations"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), unique=True, index=True)
    team_name: Mapped[str] = mapped_column(String(80))
    affiliation: Mapped[str] = mapped_column(String(120), default="")
    members: Mapped[str] = mapped_column(String(240), default="")
    selected_tracks_json: Mapped[list] = mapped_column(JSON, default=list)
    starter_task_choice: Mapped[str] = mapped_column(String(32), default="")
    agreed_terms: Mapped[bool] = mapped_column(Boolean, default=True)
    status: Mapped[str] = mapped_column(String(32), default="submitted")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow)


class UserAgreementConsent(Base):
    """Persistent audit log of participant platform agreement & optional authorization consents."""

    __tablename__ = "user_agreement_consents"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    agreement_version: Mapped[str] = mapped_column(String(64), index=True)
    terms_version: Mapped[str] = mapped_column(String(64), default="2026-12-28-v1")
    privacy_version: Mapped[str] = mapped_column(String(64), default="2026-12-28-v1")
    accepted_terms_and_privacy: Mapped[bool] = mapped_column(Boolean, default=False)
    major_outcome_auth_opt_in: Mapped[bool] = mapped_column(Boolean, default=False)
    selections_json: Mapped[dict] = mapped_column(JSON, default=dict)
    source: Mapped[str] = mapped_column(String(32), default="web")
    ip_address: Mapped[str | None] = mapped_column(String(64), nullable=True)
    user_agent: Mapped[str | None] = mapped_column(String(256), nullable=True)
    confirmed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, index=True)


class ManagedAssetRelease(Base):
    """Versioned backend release registry for non-public/governed platform assets:
    - official_task: official two private competition tasks (exoplanet-triage, compact-object-triage)
    - eval_pipeline: private evaluation pipeline runtime & rubrics releases
    - legal_document: Privacy Policy & Terms of Service versioned releases
    """

    __tablename__ = "managed_asset_releases"
    __table_args__ = (
        UniqueConstraint("asset_type", "asset_key", "version", name="uq_managed_asset_release_key_ver"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    asset_type: Mapped[str] = mapped_column(String(32), index=True)
    asset_key: Mapped[str] = mapped_column(String(64), index=True)
    version: Mapped[str] = mapped_column(String(64), index=True)
    status: Mapped[str] = mapped_column(String(24), default="draft", index=True)  # draft | published | archived
    is_active: Mapped[bool] = mapped_column(Boolean, default=False, index=True)
    payload_json: Mapped[dict] = mapped_column(JSON, default=dict)
    artifact_uri: Mapped[str | None] = mapped_column(String(512), nullable=True)
    artifact_sha256: Mapped[str | None] = mapped_column(String(64), nullable=True)
    release_notes: Mapped[str] = mapped_column(Text, default="")
    created_by: Mapped[str] = mapped_column(String(64), default="system")
    published_by: Mapped[str | None] = mapped_column(String(64), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, index=True)
    published_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True, index=True)
