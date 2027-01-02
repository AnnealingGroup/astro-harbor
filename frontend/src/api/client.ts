export interface ConnectAuthzInfo {
  linked: boolean;
  sub?: string | null;
  issuer?: string | null;
  app_roles: string[];
  global_roles?: string[];
  app_permissions: string[];
  app_denied_permissions: string[];
  access_mode: string;
  can_submit: boolean;
  can_challenge: boolean;
  can_approve_observatory: boolean;
  can_access_admin?: boolean;
  can_admin_read?: boolean;
  can_admin_override?: boolean;
  can_admin_audit?: boolean;
  can_admin_pipeline?: boolean;
  can_admin_members?: boolean;
}

export interface PublicUser {
  id: number;
  handle: string;
  display_name: string;
  email?: string | null;
  role: string;
  gate_a_certified: boolean;
  public_score: number;
  skeptic_score: number;
  connect_linked?: boolean;
  connect_sub?: string | null;
  connect?: ConnectAuthzInfo;
}

export interface FunnelOverview {
  macro_tess_total: number;
  auto_screened_10pct: number;
  longtail_complex_pool: number;
  gaia_dr4_new_clues: number;
  lamost_dr11_covered: number;
  exofop_zero_spec_in_lamost: number;
  xinglong_weekly_stars: number;
  xinglong_weekly_windows: number;
  batch_status_breakdown: Record<string, number>;
  open_challenges_count: number;
  upheld_challenges_count: number;
}

export interface GateASubmissionRow {
  submission_id: number;
  author: string;
  handle: string;
  status: string;
  eval_state: string;
  zero_reason?: string | null;
  counts_toward_quota: boolean;
  score_100: number;
  pillars: Record<string, number>;
  model_name?: string | null;
  agent_harness?: string | null;
  trust_tier?: string;
  trace_score?: number;
  sandbox_mode?: string;
  duration_sec: number;
  created_at: string;
}

export interface GateABoardEntry {
  user_id: number;
  handle: string;
  display_name: string;
  submission_id: number;
  reward: number;
  score_100: number;
  l1_class_f1: number;
  l1_trap_rejection_rate: number;
  l1_rv_amp_mae_kms: number;
  created_at: string;
  delta_vs_baseline?: number;
  pillars?: Record<string, number>;
  model_name?: string | null;
  agent_harness?: string | null;
  trust_tier?: string;
  trace_score?: number;
  sandbox_mode?: string;
  duration_sec?: number;
}

export interface ApiKeyMeta {
  id: number;
  key_prefix: string;
  agent_type: string;
  is_active: boolean;
  created_at: string;
  api_key?: string;
  label?: string | null;
  harness_hint?: string | null;
}

export interface BenchV3Entry {
  rank?: number;
  user_id: number;
  handle: string;
  display_name: string;
  author?: string;
  submission_id: number;
  track: string;
  competition?: string;
  status: string;
  eval_state: string;
  zero_reason?: string | null;
  reward: number;
  score_100: number;
  initial_reward?: number;
  final_reward?: number;
  delta?: number;
  used_hours?: number | null;
  rank_score?: number;
  physics_score?: number;
  calibration_score?: number;
  model_name?: string | null;
  agent_harness?: string | null;
  trust_tier?: string;
  trace_score?: number;
  sandbox_mode?: string;
  duration_sec?: number;
  created_at: string;
}

export interface BenchV3Track {
  track_id: string;
  label: string;
  title: string;
  top_k: number;
  physics_key: string;
  weights?: Record<string, number>;
  competition: string;
  total_submissions: number;
  scored_submissions: number;
  best_score_100?: number | null;
  leaderboard: BenchV3Entry[];
  submissions: BenchV3Entry[];
}

export interface LeaderboardPayload {
  gate_a_board: GateABoardEntry[];
  main_board: PublicUser[];
  skeptic_board: PublicUser[];
  credit_ledger: any[];
  updated_at?: string;
  revision?: string;
  baseline_score?: number;
  pillar_defs?: import("../components/charts/PillarBars").PillarDef[];
  frontier?: import("../components/charts/FrontierChart").FrontierSeries;
  all_submissions?: GateASubmissionRow[];
  bench_tracks?: Record<string, BenchV3Track>;
}

export interface HarborTaskMeta {
  task_id: string;
  tier: string;
  title: string;
  difficulty: string;
  max_score: number;
}

export interface ModelTaskBreakdown {
  task_id: string;
  tier: string;
  title: string;
  best_score: number;
  passed: boolean;
  attempts: number;
  best_run_id: number | null;
  avg_wall_sec: number;
}

export interface ModelBenchmarkEntry {
  id: string;
  label: string;
  model: string;
  harness: string;
  provider: string;
  models: string[];
  harnesses: string[];
  rank: number;
  index_score: number;
  sum_best: number;
  tasks_solved: number;
  tasks_total: number;
  mean_score: number;
  trap_rejection_pct: number;
  pass_rate_pct: number;
  avg_wall_sec: number;
  passed_runs: number;
  total_runs: number;
  distinct_authors: number;
  passing_authors: number;
  is_reference_baseline: boolean;
  eval_modes: string[];
  tier_scores: Record<string, number>;
  task_breakdown: ModelTaskBreakdown[];
  best_run_id: number | null;
  best_task_id: string | null;
  best_task_score: number;
  authors: string[];
}

export interface ModelBenchmarkPayload {
  suite_id: string;
  tasks_total: number;
  task_catalog: HarborTaskMeta[];
  labeled_runs: number;
  unlabeled_runs: number;
  total_runs: number;
  by_pair: ModelBenchmarkEntry[];
  by_model: ModelBenchmarkEntry[];
  by_harness: ModelBenchmarkEntry[];
  recent_runs: {
    id: number;
    task_id: string;
    tier: string;
    model_name: string;
    agent_harness: string;
    model_provider: string;
    passed: boolean;
    score_100: number;
    wall_time_sec: number;
    is_reference_baseline: boolean;
    eval_mode: string;
    author: string;
    created_at: string;
  }[];
}

export interface ModelEvalRunDetail {
  id: number;
  suite_id: string;
  task_id: string;
  tier: string;
  model_name: string;
  agent_harness: string;
  model_provider: string;
  passed: boolean;
  reward: number;
  score_100: number;
  l1_class_f1: number | null;
  l1_trap_rejection_rate: number | null;
  l1_rv_amp_mae_kms: number | null;
  wall_time_sec: number;
  token_usage: number | null;
  is_reference_baseline: boolean;
  eval_mode: string;
  verifier_flags: string[];
  reward_detail: Record<string, any>;
  script_snippet: string | null;
  author: string;
  created_at: string;
}

export interface StreamSubmissionEvent {
  submission_id: number;
  track?: string;
  status: string;
  stake_amount?: number;
  public_reward: number;
  score_delta?: number;
  verification?: any;
}

export interface ToiSummary {
  toi_id: string;
  gaia_dr4_source_id: string;
  ra_deg: number;
  dec_deg: number;
  tess_period_days: number;
  tess_depth_ppm: number;
  tmag: number;
  gaia_gmag: number;
  exofop_spec_count: number;
  lamost_n_nights: number;
  available_sources: string[];
  is_demo_benchmark: boolean;
  status: string;
}

export interface ToiDossier {
  target: ToiSummary & { tess_t0_bjd: number };
  tess_folded: {
    odd: [number, number][];
    even: [number, number][];
  };
  gaia_dr4: {
    meta: {
      nss_solution_type?: string;
      nss_period_days?: number | null;
      rv_semi_amp_kms?: number | null;
      rv_n_epochs?: number;
      ruwe?: number;
      dr4_dr3_new_clue?: boolean;
    };
    rv_epochs: { mjd: number; phase: number; rv_kms: number; rv_err_kms: number }[];
    neighbors: { neighbor_gaia_id: string; sep_arcsec: number; delta_gmag: number }[];
  };
  lamost_nights: {
    obsid: string;
    mjd: number;
    phase: number;
    rv_kms: number;
    rv_err_kms: number;
    snr: number;
    quality_flag: string;
  }[];
  submissions: {
    id: number;
    user_id: number;
    track: string;
    submission_type: string;
    status: string;
    public_reward: number;
    verdict_item: any;
    created_at: string;
  }[];
  observatory_slots: {
    slot_id: string;
    window_start_utc: string;
    window_end_utc: string;
    min_airmass: number;
    max_alt_deg: number;
    obs_status: string;
  }[];
}

export interface TaskAuthoringCheck {
  id: string;
  stage: string;
  label: string;
  passed: boolean;
  points: number;
  max_points: number;
  critical?: boolean;
  detail: string;
}

export interface TaskAuthoringStage {
  id: string;
  name: string;
  score: number;
  max_score: number;
  ratio?: number;
  passed: boolean;
}

export interface TaskAuthoringReview {
  schema_version?: string;
  score: number;
  grade: string;
  passed: boolean;
  critical_ok?: boolean;
  summary: string;
  stages: TaskAuthoringStage[];
  checks?: TaskAuthoringCheck[];
  package?: Record<string, any>;
  scoring_note?: string;
  reason?: string | null;
  reviewed_at?: string;
}

export interface TaskAuthoringSubmission {
  id: number;
  user_id: number;
  author?: { handle?: string | null; display_name?: string | null } | null;
  title: string;
  task_slug: string;
  target_track: string;
  description?: string;
  package_filename: string;
  package_bytes: number;
  package_sha256: string;
  status: string;
  score: number | null;
  grade: string | null;
  passed: boolean;
  pending_review?: boolean;
  review_status?: string;
  review_label?: string;
  rankable?: boolean;
  error_message?: string | null;
  created_at?: string | null;
  reviewed_at?: string | null;
  review?: TaskAuthoringReview;
  can_download?: boolean;
  download_url?: string;
}

export interface TaskAuthoringSpec {
  title: string;
  version: string;
  base_url: string;
  auth: { required: boolean; method: string; login_url: string; api_auth: string };
  endpoints: Record<string, string>;
  required_files: { path: string; description: string }[];
  optional_files: { path: string; description: string }[];
  limits: Record<string, any>;
  task_toml_example: string;
  instruction_example: string;
  pipeline: {
    mode: string;
    stages: { id: string; name: string; points: number; checks: string }[];
    grades: Record<string, string>;
    critical_checks: string[];
  };
  harbor_cli: {
    version: string;
    wheel_filename: string;
    wheel_url: string;
    wheel_size_bytes: number;
    install_commands: string[];
    usage_commands: string[];
    notes: string[];
  };
  astro_cli: { tarball_url: string; install_command: string };
  upload: {
    method: string;
    url: string;
    content_type: string;
    fields: { name: string; required?: boolean; description: string }[];
    curl_example: string;
  };
  minimal_package: { task_id: string; download_url: string; files: string[] };
}

export interface TaskAuthoringMinimal {
  task_id: string;
  filename: string;
  files: { path: string; content: string }[];
  download_url: string;
}

export interface AdminCapabilities {
  can_read: boolean;
  can_override: boolean;
  can_view_audit: boolean;
  can_manage_pipeline: boolean;
  can_manage_members?: boolean;
}

export interface ConnectCatalogResponse {
  configured: boolean;
  issuer: string;
  client_id: string;
  declared_manifest: {
    permissions: { key: string; name: string; category: string; description: string }[];
    roles: { key: string; name: string; description: string; permissions: string[]; isDefault: boolean }[];
  };
  remote_permissions: { key: string; name: string; category: string; description?: string | null }[];
  remote_roles: {
    key: string;
    name: string;
    description?: string | null;
    permissions: string[];
    isDefault: boolean;
    isSystem: boolean;
  }[];
}

export interface ConnectMemberRow {
  id: string;
  userId: string;
  username: string;
  displayName: string;
  email?: string | null;
  userStatus: string;
  roles: string[];
  extraPermissions: string[];
  deniedPermissions: string[];
  effectivePermissions: string[];
  updatedAt: string;
}

export interface ConnectUserCandidate {
  id: string;
  username: string;
  displayName: string;
  email?: string | null;
  status: string;
}

export interface AdminPrincipalInfo {
  authenticated: boolean;
  auth_via: "connect_session" | "connect_bearer" | "local_session" | "break_glass_key";
  actor: string;
  display_name: string;
  user_id?: number | null;
  connect_sub?: string | null;
  app_roles: string[];
  global_roles: string[];
  app_permissions: string[];
  app_denied_permissions: string[];
  token_scoped: boolean;
  capabilities: AdminCapabilities;
  connect_issuer?: string | null;
  break_glass_enabled: boolean;
}

export interface AdminTrackStats {
  total: number;
  scored: number;
  avg_reward: number;
  best_reward: number;
}

export interface AdminOverview {
  solve_submissions_total: number;
  author_submissions_total: number;
  audit_logs_total: number;
  users_total?: number;
  teams_total?: number;
  recent_24h_solves?: number;
  recent_24h_authors?: number;
  solve_scored_total?: number;
  solve_avg_reward?: number;
  solve_max_reward?: number;
  solve_by_track?: Record<string, AdminTrackStats>;
  solve_by_status?: Record<string, number>;
  author_passed_total?: number;
  author_pending_review_total?: number;
  author_avg_score?: number;
  author_by_grade?: Record<string, number>;
  author_by_status?: Record<string, number>;
  pipeline_config_version?: number;
}

export interface AdminPaginatedList<T> {
  items: T[];
  total: number;
  page: number;
  page_size: number;
  total_pages: number;
}

export interface AdminSolveVerificationRun {
  id: number;
  sandbox_mode: string;
  l0_passed: boolean;
  l1_score: number;
  l2_flags: unknown[];
  reward: Record<string, unknown>;
  duration_sec: number;
  created_at: string;
}

export interface AdminSolveDetail extends AdminSolveSubmission {
  team_id?: number | null;
  team_name?: string | null;
  submission_type?: string;
  submission_mode?: string;
  model_provider?: string | null;
  counts_toward_quota?: boolean;
  content_sha256?: string | null;
  target_ids?: unknown[];
  verdict?: Record<string, unknown>;
  trace_attestation?: Record<string, unknown> | null;
  verification_runs: AdminSolveVerificationRun[];
}

export interface AdminTeamMemberItem {
  user_id: number;
  handle: string;
  display_name: string;
  email?: string | null;
  role: string;
  joined_at?: string | null;
}

export interface AdminTeamRow {
  id: number;
  name: string;
  team_name: string;
  invite_code: string | null;
  captain_user_id: number;
  affiliation: string;
  selected_tracks: string[];
  selected_track_labels_zh: string[];
  starter_task_choice: string;
  starter_task_label_zh: string;
  members_note: string;
  max_members: number;
  member_count: number;
  members: AdminTeamMemberItem[];
  solve_submissions_count: number;
  best_solve_reward: number;
  author_submissions_count: number;
  status: string;
  created_at?: string | null;
  updated_at?: string | null;
}

export interface AdminUserRow {
  id: number;
  handle: string;
  display_name: string;
  email?: string | null;
  role: string;
  connect_linked: boolean;
  team_id?: number | null;
  team_name?: string | null;
  team_role?: string | null;
  agreement_accepted: boolean;
  agreement_version?: string | null;
  agreement_confirmed_at?: string | null;
  solve_count: number;
  author_count: number;
  created_at?: string | null;
}

export interface AdminSolveSubmission {
  id: number;
  user_id: number;
  user_handle?: string | null;
  user_display_name?: string | null;
  track: string;
  competition?: string | null;
  model_name?: string | null;
  agent_harness?: string | null;
  trust_tier?: string | null;
  status: string;
  eval_state?: string | null;
  public_reward?: number | null;
  zero_reason?: string | null;
  created_at: string;
}

export interface AdminAuthorSubmission {
  id: number;
  user_id: number;
  user_handle?: string | null;
  user_display_name?: string | null;
  title: string;
  task_slug: string;
  target_track: string;
  package_filename?: string | null;
  package_bytes?: number | null;
  status: string;
  score?: number | null;
  grade?: string | null;
  passed?: boolean | null;
  pending_review?: boolean;
  review_status?: string;
  review_label?: string;
  rankable?: boolean;
  review?: Record<string, unknown> | null;
  created_at: string;
  reviewed_at?: string | null;
}

export interface ReviewPipelineConfig {
  pass_score: number;
  grade_thresholds: { S: number; A: number; B: number; C: number };
  require_critical_checks: boolean;
  disabled_check_ids: string[];
  check_weight_overrides: Record<string, number>;
  l5_paper_review: {
    enabled: boolean;
    model: string;
    pass_min_s: number;
    q_weights: Record<string, number>;
    t_max: Record<string, number>;
    custom_rubric_notes: string;
  };
}

export interface PipelineCheckDefinition {
  id: string;
  stage: string;
  label: string;
  default_points: number;
  critical: boolean;
}

export interface AdminPipelineConfigResponse {
  key: string;
  version: number;
  updated_by: string;
  updated_at?: string | null;
  config: ReviewPipelineConfig;
  defaults: ReviewPipelineConfig;
  check_definitions: PipelineCheckDefinition[];
}

export interface AdminAuditLogEntry {
  id: number;
  actor: string;
  action: string;
  target_type: string;
  target_id: string;
  reason: string;
  before?: Record<string, unknown> | null;
  after?: Record<string, unknown> | null;
  created_at: string;
}

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const API_BASE = "/api/v1";

async function reqJson<T>(path: string, init?: RequestInit, apiKey?: string): Promise<T> {
  const headers = new Headers(init?.headers);
  if (apiKey) {
    headers.set("Authorization", `Bearer ${apiKey}`);
  }
  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    credentials: "include",
    headers,
  });
  if (!res.ok) {
    const errText = await res.text();
    throw new ApiError(res.status, errText || `HTTP ${res.status}`);
  }
  return res.json() as Promise<T>;
}

async function reqAdminJson<T>(path: string, adminKey?: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers);
  if (adminKey && adminKey.trim()) {
    headers.set("X-Admin-Key", adminKey.trim());
  }
  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    credentials: "include",
    headers,
  });
  if (!res.ok) {
    const errText = await res.text();
    throw new ApiError(res.status, errText || `HTTP ${res.status}`);
  }
  return res.json() as Promise<T>;
}

export const api = {
  getAuthConfig: () =>
    reqJson<{
      demo_role_switch_enabled: boolean;
      direct_register_enabled?: boolean;
      cookie_auth: boolean;
      oidc_enabled?: boolean;
      oidc_client_id?: string;
      oidc_issuer?: string;
      oidc_login_url?: string;
      admin_auth_mode?: string;
      admin_break_glass_enabled?: boolean;
    }>("/auth/config"),
  demoSwitch: (role: "contestant" | "skeptic" | "expert") =>
    reqJson<{ user: PublicUser; api_key: string }>("/auth/demo-switch", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ role }),
    }),
  register: (payload: { handle: string; display_name: string; email?: string; password: string; agent_type?: string }) =>
    reqJson<{ user: PublicUser; api_key: string; recovery_code?: string }>("/auth/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ agent_type: "web", ...payload }),
    }),
  login: (payload: { handle: string; password: string; agent_type?: string }) =>
    reqJson<{ user: PublicUser; api_key: string }>("/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ agent_type: "web", ...payload }),
    }),
  sessionFromKey: (apiKey: string) =>
    reqJson<{ user: PublicUser }>("/auth/session-from-key", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ api_key: apiKey }),
    }),
  logout: () => reqJson<{ logged_out: boolean }>("/auth/logout", { method: "POST" }),
  changePassword: (current_password: string, new_password: string, apiKey?: string) =>
    reqJson<{ changed: boolean }>(
      "/auth/password-change",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ current_password, new_password }),
      },
      apiKey
    ),
  generateRecoveryCode: (apiKey?: string) =>
    reqJson<{ recovery_code: string }>("/auth/recovery-code", { method: "POST" }, apiKey),
  confirmPasswordReset: (handle: string, recovery_code: string, new_password: string) =>
    reqJson<{ reset: boolean }>("/auth/password-reset/confirm", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ handle, recovery_code, new_password }),
    }),
  getMe: (apiKey?: string) => reqJson<PublicUser>("/auth/me", undefined, apiKey),
  mintPromptToken: (rotate = false, apiKey?: string) =>
    reqJson<{ api_key: string; key_prefix: string; handle: string; display_name: string }>(
      `/auth/prompt-token${rotate ? "?rotate=true" : ""}`,
      { method: "POST" },
      apiKey
    ),
  listKeys: (apiKey?: string) => reqJson<ApiKeyMeta[]>("/auth/keys", undefined, apiKey),
  createKey: (agentType: string, apiKey?: string, label?: string, harnessHint?: string) =>
    reqJson<ApiKeyMeta>(
      "/auth/keys",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ agent_type: agentType, label, harness_hint: harnessHint }),
      },
      apiKey
    ),
  revokeKey: (keyId: number, apiKey?: string) =>
    reqJson<{ id: number; is_active: boolean }>(`/auth/keys/${keyId}`, { method: "DELETE" }, apiKey),
  getSkillMd: async () => {
    const res = await fetch(`${API_BASE}/skill.md`);
    return res.text();
  },
  getFunnel: () => reqJson<FunnelOverview>("/overview/funnel"),
  getTargets: () => reqJson<ToiSummary[]>("/targets"),
  getDossier: (toiId: string) => reqJson<ToiDossier>(`/targets/${encodeURIComponent(toiId)}/dossier`),
  getLamostSpectrum: (toiId: string, obsid: string) =>
    reqJson<{ toi_id: string; obsid: string; points: [number, number][] }>(
      `/targets/${encodeURIComponent(toiId)}/lamost/${encodeURIComponent(obsid)}`
    ),
  submitPlanCInlineScript: (
    payload: {
      competition?: string;
      track: string;
      mode?: "inline_script" | "github_ref";
      script_filename?: string;
      script_content: string;
      public_predictions?: any;
      agent_metadata?: { model?: string; framework?: string; trace_sha256?: string };
    },
    apiKey?: string
  ) =>
    reqJson<{
      submission_id: number;
      status: string;
      eval_state?: string;
      competition?: string;
      track?: string;
      content_sha256: string;
      deduplicated: boolean;
      public_reward?: number;
      poll_url: string;
      stream_token?: string;
    }>(
      "/submissions",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          competition: "astro-triage-bench-v3",
          mode: "inline_script",
          script_filename: "predict.py",
          ...payload,
        }),
      },
      apiKey
    ),
  getSubmission: (submissionId: number, apiKey?: string) => reqJson<any>(`/submissions/${submissionId}`, undefined, apiKey),
  claimBatch: (batchId: number, toiIds: string[] | null, track: string, apiKey?: string) =>
    reqJson<any>(
      `/batches/${batchId}/claim`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ track, toi_ids: toiIds, limit: 3 }),
      },
      apiKey
    ),
  submitFiles: async (
    track: "gate_a" | "gate_b",
    verdictObj: unknown,
    scriptText: string,
    apiKey?: string,
    meta?: { modelName?: string; agentHarness?: string }
  ) => {
    const fd = new FormData();
    fd.append("track", track);
    fd.append("batch_id", "1");
    fd.append("submission_type", "PRIMARY");
    if (meta?.modelName?.trim()) {
      fd.append("model_name", meta.modelName.trim());
    }
    if (meta?.agentHarness?.trim()) {
      fd.append("agent_harness", meta.agentHarness.trim());
    }
    fd.append("verdict_file", new Blob([JSON.stringify(verdictObj, null, 2)], { type: "application/json" }), "verdict.json");
    fd.append("script_file", new Blob([scriptText], { type: "text/x-python" }), "reproduce.py");
    return reqJson<{ submission_id: number; status: string; track: string; stream_token: string }>(
      "/submissions",
      { method: "POST", body: fd },
      apiKey
    );
  },
  getStarterKit: () => reqJson<{ task_id: string; script: string; public_verdict?: unknown }>("/tasks/astro-triage-bench-v3/starter-kit"),
  streamSubmission: async (
    submissionId: number,
    apiKey: string | undefined,
    onEvent: (evt: StreamSubmissionEvent) => void
  ) => {
    const headers: Record<string, string> = {};
    if (apiKey) {
      headers.Authorization = `Bearer ${apiKey}`;
    }
    const res = await fetch(`${API_BASE}/submissions/${submissionId}/stream`, {
      credentials: "include",
      headers,
    });
    if (!res.ok || !res.body) {
      throw new Error(`Stream error HTTP ${res.status}`);
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        if (line.startsWith("data: ")) {
          const parsed = JSON.parse(line.slice(6));
          onEvent(parsed);
          if (parsed.status && parsed.status !== "QUEUED" && parsed.status !== "RUNNING") {
            return;
          }
        }
      }
    }
  },
  getChallenges: () => reqJson<{ candidates: any[]; challenges: any[] }>("/challenges/open"),
  submitChallenge: (
    payload: { target_submission_id: number; toi_id: string; cert_type: string; reason: string; params: Record<string, any> },
    apiKey?: string
  ) =>
    reqJson<any>(
      "/challenges",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      },
      apiKey
    ),
  promoteRule: (challengeId: number, apiKey?: string) =>
    reqJson<any>(`/challenges/${challengeId}/promote-rule`, { method: "POST" }, apiKey),
  getXinglongWindows: () => reqJson<{ observatory: string; unique_stars: number; total_windows: number; slots: any[] }>("/observatory/xinglong/windows"),
  approveXinglong: (toiId: string, apiKey?: string) =>
    reqJson<any>(`/observatory/approve/${encodeURIComponent(toiId)}`, { method: "POST" }, apiKey),
  callbackXinglong: (payload: { slot_id: string; confirmed_planet: boolean; measured_rv_k_kms: number; notes: string }, apiKey?: string) =>
    reqJson<any>(
      "/observatory/callback",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      },
      apiKey
    ),
  getLeaderboard: () => reqJson<LeaderboardPayload>("/leaderboard"),
  getModelBenchmark: (includeBaselines = true) =>
    reqJson<ModelBenchmarkPayload>(`/model-benchmark?include_baselines=${includeBaselines ? "true" : "false"}`),
  getModelEvalRun: (runId: number) => reqJson<ModelEvalRunDetail>(`/model-benchmark/runs/${runId}`),
  uploadModelEvalRuns: (
    payload: {
      model_name: string;
      agent_harness: string;
      model_provider?: string;
      eval_mode?: string;
      runs: {
        task_id: string;
        passed: boolean;
        reward: number;
        score_100?: number;
        l1_class_f1?: number;
        l1_trap_rejection_rate?: number;
        l1_rv_amp_mae_kms?: number;
        wall_time_sec?: number;
        token_usage?: number;
        script_snippet?: string;
      }[];
    },
    apiKey?: string
  ) =>
    reqJson<{ created_ids: number[]; count: number }>(
      "/model-benchmark/runs",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      },
      apiKey
    ),
  getTaskAuthoringSpec: () => reqJson<TaskAuthoringSpec>("/task-authoring/spec"),
  getTaskAuthoringMinimal: () => reqJson<TaskAuthoringMinimal>("/task-authoring/minimal"),
  uploadTaskPackage: (
    payload: { title: string; target_track: string; description?: string; package_file: File },
    apiKey?: string
  ) => {
    const fd = new FormData();
    fd.append("title", payload.title);
    fd.append("target_track", payload.target_track);
    if (payload.description?.trim()) {
      fd.append("description", payload.description.trim());
    }
    fd.append("package_file", payload.package_file, payload.package_file.name);
    return reqJson<{
      submission_id: number;
      id: number;
      status: string;
      task_slug: string;
      target_track: string;
      package_sha256: string;
      poll_url: string;
    }>("/task-authoring/submissions", { method: "POST", body: fd }, apiKey);
  },
  getTaskAuthoringSubmissions: (apiKey?: string) =>
    reqJson<{
      authenticated: boolean;
      count: number;
      mine_count: number;
      submissions: TaskAuthoringSubmission[];
    }>("/task-authoring/submissions", undefined, apiKey),
  getTaskAuthoringLeaderboard: (apiKey?: string) =>
    reqJson<{ count: number; pending_review_count?: number; leaderboard: TaskAuthoringSubmission[]; pending_review?: TaskAuthoringSubmission[] }>(
      "/task-authoring/leaderboard",
      undefined,
      apiKey
    ),
  getTaskAuthoringSubmission: (submissionId: number, apiKey?: string) =>
    reqJson<TaskAuthoringSubmission>(`/task-authoring/submissions/${submissionId}`, undefined, apiKey),

  // Controlled Admin API (/api/v1/admin/*) - primary auth via Annealing Connect RBAC/PDP; optional break-glass X-Admin-Key
  adminGetMe: (adminKey?: string) => reqAdminJson<AdminPrincipalInfo>("/admin/me", adminKey),
  adminGetOverview: (adminKey?: string) => reqAdminJson<AdminOverview>("/admin/overview", adminKey),
  adminListSolveSubmissions: (
    adminKey?: string,
    params?: { track?: string; status?: string; q?: string; limit?: number }
  ) => {
    const q = new URLSearchParams();
    if (params?.track?.trim()) q.set("track", params.track.trim());
    if (params?.status?.trim()) q.set("status", params.status.trim());
    if (params?.q?.trim()) q.set("q", params.q.trim());
    if (params?.limit) q.set("limit", String(params.limit));
    const qs = q.toString();
    return reqAdminJson<AdminSolveSubmission[]>(`/admin/submissions${qs ? `?${qs}` : ""}`, adminKey);
  },
  adminListSolveSubmissionsPage: (
    adminKey?: string,
    params?: { track?: string; status?: string; q?: string; page?: number; pageSize?: number }
  ) => {
    const q = new URLSearchParams();
    if (params?.track?.trim()) q.set("track", params.track.trim());
    if (params?.status?.trim()) q.set("status", params.status.trim());
    if (params?.q?.trim()) q.set("q", params.q.trim());
    q.set("page", String(params?.page ?? 1));
    q.set("page_size", String(params?.pageSize ?? 20));
    return reqAdminJson<AdminPaginatedList<AdminSolveSubmission>>(`/admin/submissions?${q.toString()}`, adminKey);
  },
  adminOverrideSolveSubmission: (
    adminKey: string | undefined,
    submissionId: number,
    payload: { actor?: string; reason: string; public_reward?: number; status?: string }
  ) =>
    reqAdminJson<{
      submission_id: number;
      actor: string;
      auth_via: string;
      before: Record<string, unknown>;
      after: Record<string, unknown>;
      audit_id: number;
    }>(`/admin/submissions/${submissionId}/override`, adminKey, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }),
  adminListAuthorSubmissions: (
    adminKey?: string,
    params?: { status?: string; grade?: string; q?: string; limit?: number }
  ) => {
    const q = new URLSearchParams();
    if (params?.status?.trim()) q.set("status", params.status.trim());
    if (params?.grade?.trim()) q.set("grade", params.grade.trim());
    if (params?.q?.trim()) q.set("q", params.q.trim());
    if (params?.limit) q.set("limit", String(params.limit));
    const qs = q.toString();
    return reqAdminJson<AdminAuthorSubmission[]>(
      `/admin/task-authoring/submissions${qs ? `?${qs}` : ""}`,
      adminKey
    );
  },
  adminListAuthorSubmissionsPage: (
    adminKey?: string,
    params?: { status?: string; grade?: string; q?: string; page?: number; pageSize?: number }
  ) => {
    const q = new URLSearchParams();
    if (params?.status?.trim()) q.set("status", params.status.trim());
    if (params?.grade?.trim()) q.set("grade", params.grade.trim());
    if (params?.q?.trim()) q.set("q", params.q.trim());
    q.set("page", String(params?.page ?? 1));
    q.set("page_size", String(params?.pageSize ?? 20));
    return reqAdminJson<AdminPaginatedList<AdminAuthorSubmission>>(
      `/admin/task-authoring/submissions?${q.toString()}`,
      adminKey
    );
  },
  adminOverrideAuthorSubmission: (
    adminKey: string | undefined,
    packageId: number,
    payload: { actor?: string; reason: string; score?: number; grade?: string; passed?: boolean }
  ) =>
    reqAdminJson<{
      package_id: number;
      actor: string;
      auth_via: string;
      before: Record<string, unknown>;
      after: Record<string, unknown>;
      audit_id: number;
    }>(`/admin/task-authoring/submissions/${packageId}/override`, adminKey, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }),
  adminListAuditLogs: (adminKey?: string, limit = 100) =>
    reqAdminJson<AdminAuditLogEntry[]>(`/admin/audit-logs?limit=${limit}`, adminKey),
  adminListAuditLogsPage: (
    adminKey?: string,
    params?: { q?: string; action?: string; page?: number; pageSize?: number }
  ) => {
    const q = new URLSearchParams();
    if (params?.q?.trim()) q.set("q", params.q.trim());
    if (params?.action?.trim()) q.set("action", params.action.trim());
    q.set("page", String(params?.page ?? 1));
    q.set("page_size", String(params?.pageSize ?? 20));
    return reqAdminJson<AdminPaginatedList<AdminAuditLogEntry>>(`/admin/audit-logs?${q.toString()}`, adminKey);
  },
  adminConnectCatalog: (adminKey?: string) =>
    reqAdminJson<ConnectCatalogResponse>("/admin/connect/catalog", adminKey),
  adminConnectSyncManifest: (
    adminKey: string | undefined,
    payload: { actor?: string; reason?: string; update_existing?: boolean }
  ) =>
    reqAdminJson<{
      ok: boolean;
      actor: string;
      audit_id: number;
      report: {
        permissions_created: string[];
        permissions_updated: string[];
        permissions_unchanged: string[];
        roles_created: string[];
        roles_updated: string[];
        roles_unchanged: string[];
      };
    }>("/admin/connect/sync-manifest", adminKey, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }),
  adminConnectSearchUsers: (adminKey: string | undefined, q: string) =>
    reqAdminJson<{ users: ConnectUserCandidate[] }>(
      `/admin/connect/users/search?q=${encodeURIComponent(q)}`,
      adminKey
    ),
  adminConnectListMembers: (
    adminKey?: string,
    params?: { q?: string; role?: string; page?: number; pageSize?: number }
  ) => {
    const q = new URLSearchParams();
    if (params?.q?.trim()) q.set("q", params.q.trim());
    if (params?.role?.trim()) q.set("role", params.role.trim());
    if (params?.page) q.set("page", String(params.page));
    if (params?.pageSize) q.set("page_size", String(params.pageSize));
    const qs = q.toString();
    return reqAdminJson<{
      members: ConnectMemberRow[];
      total: number;
      page: number;
      pageSize: number;
      totalPages: number;
    }>(`/admin/connect/members${qs ? `?${qs}` : ""}`, adminKey);
  },
  adminConnectUpsertMember: (
    adminKey: string | undefined,
    userIdentifier: string,
    payload: {
      actor?: string;
      reason?: string;
      roles: string[];
      extra_permissions?: string[];
      denied_permissions?: string[];
    }
  ) =>
    reqAdminJson<{
      ok: boolean;
      username: string;
      appRoles: string[];
      appPermissions: string[];
      actor: string;
      audit_id: number;
    }>(`/admin/connect/members/${encodeURIComponent(userIdentifier)}`, adminKey, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }),
  adminConnectRemoveMember: (
    adminKey: string | undefined,
    userIdentifier: string,
    opts?: { actor?: string; reason?: string }
  ) => {
    const q = new URLSearchParams();
    if (opts?.reason?.trim()) q.set("reason", opts.reason.trim());
    if (opts?.actor?.trim()) q.set("actor", opts.actor.trim());
    const qs = q.toString();
    return reqAdminJson<{ ok: boolean; actor: string; audit_id: number }>(
      `/admin/connect/members/${encodeURIComponent(userIdentifier)}${qs ? `?${qs}` : ""}`,
      adminKey,
      { method: "DELETE" }
    );
  },
  adminGetPipelineConfig: (adminKey?: string) =>
    reqAdminJson<AdminPipelineConfigResponse>("/admin/pipeline-config", adminKey),
  adminUpdatePipelineConfig: (
    adminKey: string | undefined,
    payload: { actor?: string; reason: string; config: ReviewPipelineConfig }
  ) =>
    reqAdminJson<{
      ok: boolean;
      version: number;
      updated_by: string;
      updated_at: string;
      actor: string;
      audit_id: number;
      config: ReviewPipelineConfig;
    }>("/admin/pipeline-config", adminKey, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }),
  adminResetPipelineConfig: (
    adminKey: string | undefined,
    payload: { actor?: string; reason?: string }
  ) =>
    reqAdminJson<{
      ok: boolean;
      version: number;
      updated_by: string;
      updated_at: string;
      actor: string;
      audit_id: number;
      config: ReviewPipelineConfig;
    }>("/admin/pipeline-config/reset", adminKey, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }),
  adminGetSolveSubmissionDetail: (adminKey: string | undefined, submissionId: number) =>
    reqAdminJson<AdminSolveDetail>(`/admin/submissions/${submissionId}`, adminKey),
  adminRerunAuthorSubmission: (
    adminKey: string | undefined,
    packageId: number,
    payload: { actor?: string; reason?: string }
  ) =>
    reqAdminJson<{
      ok: boolean;
      package_id: number;
      status: string;
      actor: string;
      audit_id: number;
    }>(`/admin/task-authoring/submissions/${packageId}/rerun`, adminKey, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }),
  adminDownloadAuthorPackage: async (
    adminKey: string | undefined,
    packageId: number,
    fallbackFilename?: string
  ) => {
    const headers: Record<string, string> = {};
    if (adminKey) headers["X-Admin-Key"] = adminKey;
    const res = await fetch(`${API_BASE}/admin/task-authoring/submissions/${packageId}/package`, {
      credentials: "include",
      headers,
    });
    if (!res.ok) {
      throw new ApiError(res.status, await res.text());
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = fallbackFilename || `task-package-${packageId}.zip`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  },
  adminListTeamsPage: (
    adminKey?: string,
    params?: { q?: string; page?: number; pageSize?: number }
  ) => {
    const q = new URLSearchParams();
    if (params?.q?.trim()) q.set("q", params.q.trim());
    q.set("page", String(params?.page ?? 1));
    q.set("page_size", String(params?.pageSize ?? 20));
    return reqAdminJson<AdminPaginatedList<AdminTeamRow>>(`/admin/teams?${q.toString()}`, adminKey);
  },
  adminAddTeamMember: (
    adminKey: string | undefined,
    teamId: number,
    payload: { identifier: string; reason?: string; actor?: string }
  ) =>
    reqAdminJson<{ ok: boolean; team: AdminTeamRow; actor: string; audit_id: number }>(
      `/admin/teams/${teamId}/members`,
      adminKey,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      }
    ),
  adminRemoveTeamMember: (
    adminKey: string | undefined,
    teamId: number,
    targetUserId: number,
    opts?: { reason?: string; actor?: string }
  ) => {
    const q = new URLSearchParams();
    if (opts?.reason?.trim()) q.set("reason", opts.reason.trim());
    if (opts?.actor?.trim()) q.set("actor", opts.actor.trim());
    const qs = q.toString();
    return reqAdminJson<{ ok: boolean; disbanded?: boolean; actor: string; audit_id: number }>(
      `/admin/teams/${teamId}/members/${targetUserId}${qs ? `?${qs}` : ""}`,
      adminKey,
      { method: "DELETE" }
    );
  },
  adminListUsersPage: (
    adminKey?: string,
    params?: { q?: string; page?: number; pageSize?: number }
  ) => {
    const q = new URLSearchParams();
    if (params?.q?.trim()) q.set("q", params.q.trim());
    q.set("page", String(params?.page ?? 1));
    q.set("page_size", String(params?.pageSize ?? 20));
    return reqAdminJson<AdminPaginatedList<AdminUserRow>>(`/admin/users?${q.toString()}`, adminKey);
  },
  adminExportDataset: async (
    adminKey: string | undefined,
    dataset: "submissions" | "author" | "teams" | "users" | "audit",
    fmt: "csv" | "json" = "csv"
  ) => {
    const headers: Record<string, string> = {};
    if (adminKey) headers["X-Admin-Key"] = adminKey;
    const res = await fetch(`${API_BASE}/admin/export/${dataset}?fmt=${fmt}`, {
      credentials: "include",
      headers,
    });
    if (!res.ok) {
      throw new ApiError(res.status, await res.text());
    }
    const blob = await res.blob();
    const disp = res.headers.get("content-disposition") || "";
    const match = disp.match(/filename="([^"]+)"/i);
    const filename = match ? match[1] : `astro_${dataset}.${fmt}`;
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  },

  // ---- Managed Private Assets: Official Tasks, Private Eval Pipeline, Legal/Privacy ----
  adminListOfficialTasks: (adminKey?: string) =>
    reqAdminJson<AdminOfficialTaskListResponse>("/admin/official-tasks", adminKey),

  adminGetOfficialTask: (adminKey: string | undefined, slug: string, limit = 30) =>
    reqAdminJson<AdminOfficialTaskDetailResponse>(
      `/admin/official-tasks/${encodeURIComponent(slug)}?limit=${limit}`,
      adminKey
    ),

  adminCreateOfficialTaskRelease: (
    adminKey: string | undefined,
    slug: string,
    payload: {
      version: string;
      reason: string;
      actor?: string;
      release_notes?: string;
      publish?: boolean;
      title?: string;
      summary?: string;
      budget_hours?: number;
      top_k?: number;
      weights?: Record<string, number>;
      private_instruction_md?: string;
      private_task_toml?: string;
      eval_overrides?: Record<string, unknown>;
    }
  ) =>
    reqAdminJson<{
      ok: boolean;
      idempotent: boolean;
      release: ManagedAssetReleaseItem;
      actor: string;
      audit_id: number;
    }>(`/admin/official-tasks/${encodeURIComponent(slug)}/releases`, adminKey, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }),

  adminUploadOfficialTaskBundle: async (
    adminKey: string | undefined,
    slug: string,
    version: string,
    file: File,
    reason: string,
    actor?: string
  ) => {
    const form = new FormData();
    form.append("bundle_file", file);
    form.append("reason", reason);
    if (actor?.trim()) form.append("actor", actor.trim());
    const headers: Record<string, string> = {};
    if (adminKey) headers["X-Admin-Key"] = adminKey;
    const res = await fetch(
      `${API_BASE}/admin/official-tasks/${encodeURIComponent(slug)}/releases/${encodeURIComponent(version)}/bundle`,
      {
        method: "POST",
        credentials: "include",
        headers,
        body: form,
      }
    );
    if (!res.ok) {
      throw new ApiError(res.status, await res.text());
    }
    return (await res.json()) as {
      ok: boolean;
      slug: string;
      version: string;
      artifact_sha256: string;
      size_bytes: number;
      release: ManagedAssetReleaseItem;
      actor: string;
      audit_id: number;
    };
  },

  adminPublishOfficialTaskRelease: (
    adminKey: string | undefined,
    slug: string,
    version: string,
    payload: { reason: string; actor?: string }
  ) =>
    reqAdminJson<{
      ok: boolean;
      release: ManagedAssetReleaseItem;
      actor: string;
      audit_id: number;
    }>(
      `/admin/official-tasks/${encodeURIComponent(slug)}/releases/${encodeURIComponent(version)}/publish`,
      adminKey,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      }
    ),

  adminRollbackOfficialTask: (
    adminKey: string | undefined,
    slug: string,
    payload: { reason: string; target_version?: string; actor?: string }
  ) =>
    reqAdminJson<{
      ok: boolean;
      release: ManagedAssetReleaseItem;
      actor: string;
      audit_id: number;
    }>(`/admin/official-tasks/${encodeURIComponent(slug)}/rollback`, adminKey, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }),

  adminGetPipelineStatus: (adminKey?: string) =>
    reqAdminJson<AdminPipelineStatusResponse>("/admin/pipeline/status", adminKey),

  adminListPipelineReleases: (adminKey?: string, limit = 30) =>
    reqAdminJson<AdminPipelineReleasesResponse>(`/admin/pipeline/releases?limit=${limit}`, adminKey),

  adminCreatePipelineRelease: (
    adminKey: string | undefined,
    payload: {
      version: string;
      reason: string;
      actor?: string;
      git_ref?: string;
      rubrics_version?: string;
      release_notes?: string;
      publish?: boolean;
      apply_runtime_sync?: boolean;
      sync_forgejo?: boolean;
    }
  ) =>
    reqAdminJson<{
      ok: boolean;
      idempotent: boolean;
      release: ManagedAssetReleaseItem;
      runtime_sync?: Record<string, unknown> | null;
      actor: string;
      audit_id: number;
    }>("/admin/pipeline/releases", adminKey, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }),

  adminPublishPipelineRelease: (
    adminKey: string | undefined,
    version: string,
    payload: { reason: string; actor?: string; apply_runtime_sync?: boolean; sync_forgejo?: boolean }
  ) =>
    reqAdminJson<{
      ok: boolean;
      release: ManagedAssetReleaseItem;
      runtime_sync?: Record<string, unknown> | null;
      actor: string;
      audit_id: number;
    }>(`/admin/pipeline/releases/${encodeURIComponent(version)}/publish`, adminKey, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }),

  adminRollbackPipeline: (
    adminKey: string | undefined,
    payload: {
      reason: string;
      target_version?: string;
      actor?: string;
      apply_runtime_sync?: boolean;
      sync_forgejo?: boolean;
    }
  ) =>
    reqAdminJson<{
      ok: boolean;
      release: ManagedAssetReleaseItem;
      runtime_sync?: Record<string, unknown> | null;
      actor: string;
      audit_id: number;
    }>("/admin/pipeline/rollback", adminKey, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }),

  adminListLegalReleases: (adminKey?: string, limit = 30) =>
    reqAdminJson<AdminLegalReleasesResponse>(`/admin/legal/releases?limit=${limit}`, adminKey),

  adminCreateLegalRelease: (
    adminKey: string | undefined,
    payload: {
      version: string;
      reason: string;
      actor?: string;
      agreement_version?: string;
      terms_version?: string;
      privacy_version?: string;
      platform_operator?: string;
      terms_url?: string;
      privacy_url?: string;
      required_checkbox_text?: string;
      terms?: Record<string, unknown>;
      privacy?: Record<string, unknown>;
      release_notes?: string;
      publish?: boolean;
    }
  ) =>
    reqAdminJson<{
      ok: boolean;
      idempotent: boolean;
      release: ManagedAssetReleaseItem;
      actor: string;
      audit_id: number;
    }>("/admin/legal/releases", adminKey, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }),

  adminPublishLegalRelease: (
    adminKey: string | undefined,
    version: string,
    payload: { reason: string; actor?: string }
  ) =>
    reqAdminJson<{
      ok: boolean;
      release: ManagedAssetReleaseItem;
      actor: string;
      audit_id: number;
    }>(`/admin/legal/releases/${encodeURIComponent(version)}/publish`, adminKey, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }),

  adminRollbackLegal: (
    adminKey: string | undefined,
    payload: { reason: string; target_version?: string; actor?: string }
  ) =>
    reqAdminJson<{
      ok: boolean;
      release: ManagedAssetReleaseItem;
      actor: string;
      audit_id: number;
    }>("/admin/legal/rollback", adminKey, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }),

  adminRawGet: (adminKey: string | undefined, path: string) =>
    reqAdminJson<unknown>(path, adminKey),
};

export interface ManagedAssetReleaseItem {
  id: number;
  asset_type: string;
  asset_key: string;
  version: string;
  status: string;
  is_active: boolean;
  release_notes: string;
  artifact_sha256?: string | null;
  has_artifact: boolean;
  created_by: string;
  created_at?: string | null;
  published_by?: string | null;
  published_at?: string | null;
  payload?: Record<string, unknown>;
}

export interface AdminOfficialTaskSummary {
  slug: string;
  active_version: string;
  published_at?: string | null;
  published_by?: string | null;
  active_config: Record<string, unknown>;
  runtime_dir: Record<string, unknown>;
  releases_count: number;
}

export interface AdminOfficialTaskListResponse {
  items: AdminOfficialTaskSummary[];
  official_task_slugs: string[];
}

export interface AdminOfficialTaskDetailResponse {
  slug: string;
  active_version: string;
  active_config: Record<string, unknown>;
  defaults: Record<string, unknown>;
  runtime_dir: Record<string, unknown>;
  releases: ManagedAssetReleaseItem[];
}

export interface AdminPipelineStatusResponse {
  runtime: {
    runtime_dir?: string;
    exists?: boolean;
    git_head_sha?: string | null;
    manifest?: Record<string, unknown> | null;
    sync_script_available?: boolean;
    [key: string]: unknown;
  };
  active_release: ManagedAssetReleaseItem | null;
  pipeline_config: {
    version: number;
    updated_by?: string | null;
    updated_at?: string | null;
    config: ReviewPipelineConfig;
  };
  releases_count: number;
}

export interface AdminPipelineReleasesResponse {
  active_version: string | null;
  items: ManagedAssetReleaseItem[];
}

export interface AdminLegalReleasesResponse {
  active_version: string;
  active_source: "release" | "builtin_default";
  active_documents: Record<string, unknown>;
  builtin_default: Record<string, unknown>;
  items: ManagedAssetReleaseItem[];
}

