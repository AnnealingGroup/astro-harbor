export interface ConnectAuthzInfo {
  linked: boolean;
  sub?: string | null;
  issuer?: string | null;
  app_roles: string[];
  app_permissions: string[];
  app_denied_permissions: string[];
  access_mode: string;
  can_submit: boolean;
  can_challenge: boolean;
  can_approve_observatory: boolean;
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
    throw new Error(errText || `HTTP ${res.status}`);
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
          competition: "astro-triage-bench-v2",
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
  getStarterKit: () => reqJson<{ task_id: string; script: string; public_verdict: unknown }>("/tasks/gaia-toi-vetting-v1/starter-kit"),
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
};

