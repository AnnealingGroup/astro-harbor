import React, { useMemo, useState } from "react";
import { api, ApiError } from "../../api/client";

interface AdminApiDocsPanelProps {
  adminKey?: string;
  onToast: (msg: string) => void;
}

type ApiCategory =
  | "all"
  | "official-tasks"
  | "pipeline"
  | "review-rsi"
  | "legal"
  | "submissions"
  | "rbac-audit";

interface ApiEndpointDoc {
  id: string;
  category: Exclude<ApiCategory, "all">;
  method: "GET" | "POST" | "PUT" | "DELETE";
  path: string;
  permission: string;
  summary: string;
  bodyExample?: string;
  isMultipart?: boolean;
  tryGetPath?: string; // relative to /api/v1
}

const ENDPOINTS: ApiEndpointDoc[] = [
  // Official Tasks
  {
    id: "ot-list",
    category: "official-tasks",
    method: "GET",
    path: "/api/v1/admin/official-tasks",
    permission: "admin:read",
    summary: "列出官方两道非公开赛题（exoplanet-triage / compact-object-triage）当前生效版本、运行目录摘要与发布计数。",
    tryGetPath: "/admin/official-tasks",
  },
  {
    id: "ot-detail",
    category: "official-tasks",
    method: "GET",
    path: "/api/v1/admin/official-tasks/{slug}",
    permission: "admin:read",
    summary: "查看单道官方赛题的完整配置（含管理员私有字段）及历史发布记录。",
    tryGetPath: "/admin/official-tasks/exoplanet-triage?limit=10",
  },
  {
    id: "ot-create",
    category: "official-tasks",
    method: "POST",
    path: "/api/v1/admin/official-tasks/{slug}/releases",
    permission: "admin:pipeline:manage",
    summary: "创建（或幂等更新）赛题新版本，支持公开元信息、权重/top_k/budget_hours 及私有题面；设置 publish:true 可直接发布。",
    bodyExample: JSON.stringify(
      {
        version: "v3.1.0",
        reason: "更新官方赛题权重与私有说明",
        release_notes: "校准评分权重",
        top_k: 50,
        publish: false,
      },
      null,
      2
    ),
  },
  {
    id: "ot-bundle",
    category: "official-tasks",
    method: "POST",
    path: "/api/v1/admin/official-tasks/{slug}/releases/{version}/bundle",
    permission: "admin:pipeline:manage",
    summary: "上传官方私有题包（.zip / .tar.gz），0600 隔离落盘并计算 SHA256，严禁公开访问。",
    isMultipart: true,
    bodyExample: "multipart/form-data: bundle_file=@task.zip, reason=\"上传新题包\"",
  },
  {
    id: "ot-publish",
    category: "official-tasks",
    method: "POST",
    path: "/api/v1/admin/official-tasks/{slug}/releases/{version}/publish",
    permission: "admin:pipeline:manage",
    summary: "将指定版本的官方赛题发布为线上生效版本，自动写入不可篡改审计日志。",
    bodyExample: JSON.stringify({ reason: "发布官方赛题 v3.1.0" }, null, 2),
  },
  {
    id: "ot-rollback",
    category: "official-tasks",
    method: "POST",
    path: "/api/v1/admin/official-tasks/{slug}/rollback",
    permission: "admin:pipeline:manage",
    summary: "一键回滚至指定版本或上一个已生效版本。",
    bodyExample: JSON.stringify({ reason: "异常回滚至上一稳定版", target_version: "v3.0.0" }, null, 2),
  },

  // Private Eval Pipeline
  {
    id: "pipe-status",
    category: "pipeline",
    method: "GET",
    path: "/api/v1/admin/pipeline/status",
    permission: "admin:read",
    summary: "查看内网私有评测 Pipeline 运行态（pipeline_runtime 的 manifest.json、Git HEAD SHA、同步脚本状态与当前 L0–L5 配置）。",
    tryGetPath: "/admin/pipeline/status",
  },
  {
    id: "pipe-list",
    category: "pipeline",
    method: "GET",
    path: "/api/v1/admin/pipeline/releases",
    permission: "admin:read",
    summary: "查询私有评测 Pipeline 历史发布版本列表。",
    tryGetPath: "/admin/pipeline/releases?limit=10",
  },
  {
    id: "pipe-create",
    category: "pipeline",
    method: "POST",
    path: "/api/v1/admin/pipeline/releases",
    permission: "admin:pipeline:manage",
    summary: "基于私有仓 git_ref（严格白名单校验）与 L0–L5 配置创建 Pipeline 版本，可选联动同步内网运行态与 Forgejo。",
    bodyExample: JSON.stringify(
      {
        version: "pipe-20261229-v1",
        git_ref: "main",
        rubrics_version: "l5-v2.1",
        reason: "发布 L5 新版 Rubric",
        publish: true,
        apply_runtime_sync: false,
      },
      null,
      2
    ),
  },
  {
    id: "pipe-publish",
    category: "pipeline",
    method: "POST",
    path: "/api/v1/admin/pipeline/releases/{version}/publish",
    permission: "admin:pipeline:manage",
    summary: "发布指定 Pipeline 版本，并可选触发控制面运行态同步。",
    bodyExample: JSON.stringify({ reason: "切换至新版 Pipeline", apply_runtime_sync: false }, null, 2),
  },
  {
    id: "pipe-rollback",
    category: "pipeline",
    method: "POST",
    path: "/api/v1/admin/pipeline/rollback",
    permission: "admin:pipeline:manage",
    summary: "回滚私有评测 Pipeline 至上一稳定版本或指定版本。",
    bodyExample: JSON.stringify({ reason: "回滚 Pipeline 配置", apply_runtime_sync: false }, null, 2),
  },

  // Stage 3 & 4: Community Review, RSI Loop, Science Notes, Appeals & Daily Refresh
  {
    id: "rev-gov-get",
    category: "review-rsi",
    method: "GET",
    path: "/api/v1/admin/governance",
    permission: "admin:read",
    summary: "查看 Review 窗口/提交冻结状态、去重阈值、有效提交上限及每日 18:00 定时刷新记录。",
    tryGetPath: "/admin/governance",
  },
  {
    id: "rev-gov-put",
    category: "review-rsi",
    method: "PUT",
    path: "/api/v1/admin/governance",
    permission: "admin:pipeline:manage",
    summary: "更新固定时段 Review 窗口、提交冻结开关、去重阈值与 Reviewer 贡献积分配置。",
    bodyExample: JSON.stringify(
      { governance: { submission_frozen: false, review_window_active: true, dedup_threshold: 0.8, max_effective_submissions: 3, default_reviewer_points: 10 }, reason: "更新 Review 窗口" },
      null,
      2
    ),
  },
  {
    id: "rev-list",
    category: "review-rsi",
    method: "GET",
    path: "/api/v1/admin/reviews",
    permission: "admin:read",
    summary: "列出所有社区同行 Review（含反例代码、证据包与改进版 Fork 关联）。",
    tryGetPath: "/admin/reviews?limit=20",
  },
  {
    id: "rev-adjudicate",
    category: "review-rsi",
    method: "POST",
    path: "/api/v1/admin/reviews/{review_id}/adjudicate",
    permission: "admin:override",
    summary: "Editor 仲裁社区 Review：采纳后对原题扣分、授予 Reviewer +10 积分，并可一键沉淀 RSI Loop 补丁规则。",
    bodyExample: JSON.stringify({ decision: "accepted", verdict_note: "核实成立", score_penalty: 10, reviewer_points: 10, patch_code: "D1", create_patch_rule: false }, null, 2),
  },
  {
    id: "rsi-rules",
    category: "review-rsi",
    method: "GET",
    path: "/api/v1/admin/rsi/patch-rules",
    permission: "admin:read",
    summary: "查看前向兼容 Checklist 补丁规则库（D1 题目过于简单等）。",
    tryGetPath: "/admin/rsi/patch-rules",
  },
  {
    id: "sci-notes",
    category: "review-rsi",
    method: "GET",
    path: "/api/v1/admin/science-notes",
    permission: "admin:read",
    summary: "查看与记录科学团队评审意见、修改建议、分工指派与复盘记录。",
    tryGetPath: "/admin/science-notes?limit=20",
  },
  {
    id: "appeals-list",
    category: "review-rsi",
    method: "GET",
    path: "/api/v1/admin/appeals",
    permission: "admin:read",
    summary: "查看参赛者通过 CLI（gaia appeal）或网页提交的评审异议与仲裁结果。",
    tryGetPath: "/admin/appeals?limit=20",
  },
  {
    id: "lb-refresh",
    category: "review-rsi",
    method: "POST",
    path: "/api/v1/admin/leaderboard/refresh",
    permission: "admin:pipeline:manage",
    summary: "手动立即触发三榜刷新与公开题库同步（配合每日 18:00 定时任务）。",
  },

  // Legal & Privacy
  {
    id: "legal-list",
    category: "legal",
    method: "GET",
    path: "/api/v1/admin/legal/releases",
    permission: "admin:read",
    summary: "查看当前生效的《隐私政策》/《用户服务协议》版本（发布态或内置默认）及历史版本列表。",
    tryGetPath: "/admin/legal/releases?limit=10",
  },
  {
    id: "legal-create",
    category: "legal",
    method: "POST",
    path: "/api/v1/admin/legal/releases",
    permission: "admin:pipeline:manage",
    summary: "创建新版隐私协议或联动更新服务条款；发布后 /legal/documents、/auth/config 与提交前协议门禁实时生效。",
    bodyExample: JSON.stringify(
      {
        version: "2026-12-30-v2",
        reason: "更新隐私政策合规条款",
        privacy_version: "2026-12-30-v2",
        release_notes: "补充数据留存与撤回机制说明",
        publish: false,
      },
      null,
      2
    ),
  },
  {
    id: "legal-publish",
    category: "legal",
    method: "POST",
    path: "/api/v1/admin/legal/releases/{version}/publish",
    permission: "admin:pipeline:manage",
    summary: "立即发布指定法律协议版本，全端实时生效。",
    bodyExample: JSON.stringify({ reason: "正式发布 2026-12-30-v2 协议" }, null, 2),
  },
  {
    id: "legal-rollback",
    category: "legal",
    method: "POST",
    path: "/api/v1/admin/legal/rollback",
    permission: "admin:pipeline:manage",
    summary: "一键回滚法律协议至上一生效版本。",
    bodyExample: JSON.stringify({ reason: "回滚协议至上一版本" }, null, 2),
  },

  // Submissions & Override
  {
    id: "sub-overview",
    category: "submissions",
    method: "GET",
    path: "/api/v1/admin/overview",
    permission: "admin:read",
    summary: "获取后台全局概览统计（解题/出题提交数、分轨统计、队伍/用户数、Pipeline 版本）。",
    tryGetPath: "/admin/overview",
  },
  {
    id: "sub-solve-override",
    category: "submissions",
    method: "POST",
    path: "/api/v1/admin/submissions/{submission_id}/override",
    permission: "admin:override",
    summary: "人工复核并覆盖解题提交得分与状态，强制留痕 audit_log。",
    bodyExample: JSON.stringify({ reward_override: 0.85, reason: "专家复核确认得分" }, null, 2),
  },
  {
    id: "sub-author-override",
    category: "submissions",
    method: "POST",
    path: "/api/v1/admin/task-authoring/submissions/{package_id}/override",
    permission: "admin:override",
    summary: "人工复核出题提交的 L0–L5 评分、等级或 V1–V5 否决状态。",
    bodyExample: JSON.stringify({ grade_override: "A", reason: "科学委员会复审通过" }, null, 2),
  },

  // RBAC & Audit
  {
    id: "rbac-me",
    category: "rbac-audit",
    method: "GET",
    path: "/api/v1/admin/me",
    permission: "admin:read",
    summary: "查看当前管理员身份、鉴权方式（Connect RBAC / X-Admin-Key）与已授予权限集。",
    tryGetPath: "/admin/me",
  },
  {
    id: "audit-logs",
    category: "rbac-audit",
    method: "GET",
    path: "/api/v1/admin/audit-logs",
    permission: "admin:audit:read",
    summary: "分页检索不可篡改管理审计日志（操作人、动作、目标、前后快照、理由、时间）。",
    tryGetPath: "/admin/audit-logs?page=1&page_size=5",
  },
];

function methodStyle(m: ApiEndpointDoc["method"]): { bg: string; fg: string } {
  if (m === "GET") return { bg: "rgba(56,189,248,0.14)", fg: "#38bdf8" };
  if (m === "POST") return { bg: "rgba(52,211,153,0.14)", fg: "#34d399" };
  if (m === "PUT") return { bg: "rgba(251,191,36,0.14)", fg: "#fbbf24" };
  return { bg: "rgba(248,113,113,0.14)", fg: "#f87171" };
}

export const AdminApiDocsPanel: React.FC<AdminApiDocsPanelProps> = ({ adminKey, onToast }) => {
  const [category, setCategory] = useState<ApiCategory>("all");
  const [query, setQuery] = useState<string>("");
  const [tryingId, setTryingId] = useState<string>("");
  const [responses, setResponses] = useState<Record<string, { ok: boolean; body: string }>>({});

  const origin =
    typeof window !== "undefined" && window.location.origin
      ? window.location.origin
      : "https://astro.deltae.tech";

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return ENDPOINTS.filter((ep) => {
      if (category !== "all" && ep.category !== category) return false;
      if (!q) return true;
      return (
        ep.path.toLowerCase().includes(q) ||
        ep.summary.toLowerCase().includes(q) ||
        ep.method.toLowerCase().includes(q) ||
        ep.permission.toLowerCase().includes(q)
      );
    });
  }, [category, query]);

  const buildCurl = (ep: ApiEndpointDoc): string => {
    const url = `${origin}${ep.path}`;
    if (ep.method === "GET") {
      return `curl -sS "${url}" \\\n  -H "X-Admin-Key: <YOUR_ADMIN_KEY>"`;
    }
    if (ep.isMultipart) {
      return `curl -sS -X POST "${url}" \\\n  -H "X-Admin-Key: <YOUR_ADMIN_KEY>" \\\n  -F "bundle_file=@./task-bundle.zip" \\\n  -F "reason=上传官方私有题包"`;
    }
    return `curl -sS -X ${ep.method} "${url}" \\\n  -H "X-Admin-Key: <YOUR_ADMIN_KEY>" \\\n  -H "Content-Type: application/json" \\\n  -d '${(ep.bodyExample || "{}").replace(/\n\s*/g, " ")}'`;
  };

  const copyCurl = async (ep: ApiEndpointDoc) => {
    try {
      await navigator.clipboard.writeText(buildCurl(ep));
      onToast(`已复制 ${ep.method} ${ep.path} 的 cURL 示例`);
    } catch {
      onToast("复制失败，请手动选中复制");
    }
  };

  const runLiveTry = async (ep: ApiEndpointDoc) => {
    if (!ep.tryGetPath) return;
    setTryingId(ep.id);
    try {
      const data = await api.adminRawGet(adminKey, ep.tryGetPath);
      setResponses((prev) => ({
        ...prev,
        [ep.id]: { ok: true, body: JSON.stringify(data, null, 2).slice(0, 3500) },
      }));
    } catch (err) {
      const msg = err instanceof ApiError ? `HTTP ${err.status}: ${err.message}` : String(err);
      setResponses((prev) => ({
        ...prev,
        [ep.id]: { ok: false, body: msg },
      }));
    } finally {
      setTryingId("");
    }
  };

  return (
    <div className="space-y-5">
      {/* Top Overview & External Swagger/OpenAPI Links */}
      <div className="sw-panel space-y-4 p-5">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <h3 className="text-[15px] font-semibold" style={{ color: "var(--sw-ink)" }}>
              后台受控 API 文档与在线试调
            </h3>
            <p className="mt-1 text-[12px]" style={{ color: "var(--sw-muted)" }}>
              Base URL：<span className="sw-mono text-slate-200">{origin}</span> · 所有写操作强制写入{" "}
              <span className="sw-mono">admin_audit_logs</span> · 参赛者 <span className="sw-mono">astro_</span> Key 严格 403 拒绝。
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <a
              href="/api/docs"
              target="_blank"
              rel="noreferrer"
              className="sw-btn-primary !px-3.5 !py-1.5 text-[12px]"
            >
              打开 Swagger UI (/api/docs) ↗
            </a>
            <a
              href="/api/redoc"
              target="_blank"
              rel="noreferrer"
              className="sw-btn-glass !px-3 !py-1.5 text-[12px]"
            >
              ReDoc 文档 ↗
            </a>
            <a
              href="/api/openapi.json"
              target="_blank"
              rel="noreferrer"
              className="sw-btn-glass sw-mono !px-3 !py-1.5 text-[11.5px]"
            >
              openapi.json ↗
            </a>
          </div>
        </div>

        {/* Auth & Permission Matrix */}
        <div className="grid grid-cols-1 gap-2.5 md:grid-cols-3">
          <div className="rounded-xl bg-white/[0.03] p-3 text-[11.5px]">
            <div className="font-medium" style={{ color: "var(--sw-gold)" }}>
              鉴权方式（三选一）
            </div>
            <ul className="mt-1.5 space-y-1" style={{ color: "var(--sw-muted)" }}>
              <li>1. 浏览器登录 Connect WebSession（Cookie 自动携带）</li>
              <li>
                2. <span className="sw-mono text-slate-200">Authorization: Bearer &lt;PAT&gt;</span>（Connect RBAC）
              </li>
              <li>
                3. 运维应急 <span className="sw-mono text-slate-200">X-Admin-Key: &lt;KEY&gt;</span>
              </li>
            </ul>
          </div>
          <div className="rounded-xl bg-white/[0.03] p-3 text-[11.5px]">
            <div className="font-medium" style={{ color: "var(--sw-ok)" }}>
              最小权限 Scope
            </div>
            <ul className="sw-mono mt-1.5 space-y-1" style={{ color: "var(--sw-muted)" }}>
              <li>admin:read — 查询概览/提交/版本列表</li>
              <li>admin:pipeline:manage — 创建/上传/发布/回滚受控资产</li>
              <li>admin:override / admin:audit:read — 改分与审计检索</li>
            </ul>
          </div>
          <div className="rounded-xl bg-white/[0.03] p-3 text-[11.5px]">
            <div className="font-medium" style={{ color: "var(--sw-ink)" }}>
              非公开资产隔离红线
            </div>
            <p className="mt-1.5 leading-relaxed" style={{ color: "var(--sw-muted)" }}>
              官方两道题、私有评测 Pipeline 与隐私/服务协议仅开放后台管理 API，不做开源 CLI 适配；公开{" "}
              <span className="sw-mono">/protocol</span> 严禁泄漏私有题面与盲测真值。
            </p>
          </div>
        </div>
      </div>

      {/* Category Filter & Search */}
      <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { id: "all" as ApiCategory, label: `全部 (${ENDPOINTS.length})` },
              { id: "official-tasks" as ApiCategory, label: "官方两道题" },
              { id: "pipeline" as ApiCategory, label: "私有评测 Pipeline" },
              { id: "review-rsi" as ApiCategory, label: "Review 与 RSI Loop" },
              { id: "legal" as ApiCategory, label: "隐私与服务协议" },
              { id: "submissions" as ApiCategory, label: "提交与复核" },
              { id: "rbac-audit" as ApiCategory, label: "鉴权与审计" },
            ] as const
          ).map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => setCategory(c.id)}
              className={`sw-seg-btn ${category === c.id ? "active" : ""}`}
            >
              {c.label}
            </button>
          ))}
        </div>
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="筛选路径 / 权限 / 关键字..."
          className="sw-input w-full sm:w-60 !py-1.5 text-[12px]"
        />
      </div>

      {/* Endpoint Cards */}
      <div className="space-y-3">
        {filtered.map((ep) => {
          const st = methodStyle(ep.method);
          const resp = responses[ep.id];
          return (
            <div key={ep.id} className="sw-panel space-y-2.5 p-4">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className="sw-mono rounded-md px-2 py-0.5 text-[11px] font-semibold"
                    style={{ backgroundColor: st.bg, color: st.fg }}
                  >
                    {ep.method}
                  </span>
                  <code className="sw-mono text-[12.5px] font-medium" style={{ color: "var(--sw-ink)" }}>
                    {ep.path}
                  </code>
                  <span
                    className="sw-mono rounded-full px-2 py-0.5 text-[10.5px]"
                    style={{ backgroundColor: "rgba(255,255,255,0.06)", color: "var(--sw-gold)" }}
                  >
                    {ep.permission}
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  {ep.tryGetPath && (
                    <button
                      type="button"
                      disabled={tryingId === ep.id}
                      onClick={() => void runLiveTry(ep)}
                      className="sw-btn-glass !px-2.5 !py-1 text-[11px]"
                    >
                      {tryingId === ep.id ? "请求中..." : "在线试调 GET"}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void copyCurl(ep)}
                    className="sw-btn-glass !px-2.5 !py-1 text-[11px]"
                  >
                    复制 cURL
                  </button>
                </div>
              </div>
              <p className="text-[12px] leading-relaxed" style={{ color: "var(--sw-muted)" }}>
                {ep.summary}
              </p>
              {ep.bodyExample && (
                <pre className="sw-mono overflow-x-auto rounded-lg bg-black/30 px-3 py-2 text-[11px] text-slate-300">
                  {ep.bodyExample}
                </pre>
              )}
              {resp && (
                <div className="space-y-1">
                  <div
                    className="sw-mono text-[10.5px]"
                    style={{ color: resp.ok ? "var(--sw-ok)" : "var(--sw-danger)" }}
                  >
                    {resp.ok ? "实测返回 200 OK：" : "实测返回错误："}
                  </div>
                  <pre className="sw-mono max-h-52 overflow-auto rounded-lg bg-black/40 p-3 text-[11px] leading-relaxed text-slate-200">
                    {resp.body}
                  </pre>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};
