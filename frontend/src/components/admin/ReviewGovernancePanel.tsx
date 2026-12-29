import React, { useCallback, useEffect, useRef, useState } from "react";

interface ReviewGovernancePanelProps {
  adminKey?: string;
  canOverride: boolean;
  canManagePipeline: boolean;
  onToast: (msg: string) => void;
  onAuditChanged?: () => void;
}

interface CommunityReviewItem {
  id: number;
  task_submission_id: number;
  task_title?: string | null;
  reviewer_handle: string;
  reviewer_display_name: string;
  review_type: string;
  title: string;
  summary: string;
  details: string;
  counterexample_code?: string | null;
  forked_submission_id?: number | null;
  tags: string[];
  status: string;
  verdict_note: string;
  score_penalty: number;
  reviewer_points: number;
  triggered_patch_code?: string | null;
  adjudicated_by?: string | null;
  created_at?: string | null;
}

interface PatchRuleItem {
  id: number;
  code: string;
  category: string;
  title: string;
  description: string;
  default_delta: number;
  enabled: boolean;
  source_review_id?: number | null;
  created_by: string;
}

interface ScienceNoteItem {
  id: number;
  task_submission_id?: number | null;
  author_name: string;
  role: string;
  note_type: string;
  assignee: string;
  status: string;
  content: string;
  created_at?: string | null;
}

interface AppealItem {
  id: number;
  submission_type: string;
  submission_id: number;
  user_handle: string;
  user_display_name: string;
  reason: string;
  checklist_codes: string[];
  evidence: string;
  status: string;
  editor_response: string;
  score_adjustment: number;
  resolved_by?: string | null;
  created_at?: string | null;
}

interface GovernanceState {
  submission_frozen: boolean;
  freeze_reason: string;
  review_window_active: boolean;
  review_window_label: string;
  dedup_threshold: number;
  max_effective_submissions: number;
  enforce_effective_cap: boolean;
  default_reviewer_points: number;
  default_penalty_points: number;
  daily_refresh_hour: number;
  daily_refresh_minute: number;
  daily_refresh_tz: string;
}

type SubTab = "reviews" | "rsi" | "science" | "appeals";

function fmtTime(iso?: string | null): string {
  if (!iso) return "—";
  try {
    return new Date(iso).toLocaleString("zh-CN", { hour12: false });
  } catch {
    return iso;
  }
}

export const ReviewGovernancePanel: React.FC<ReviewGovernancePanelProps> = ({
  adminKey,
  canOverride,
  canManagePipeline,
  onToast,
  onAuditChanged,
}) => {
  const [subTab, setSubTab] = useState<SubTab>("reviews");
  const [loading, setLoading] = useState(false);

  const [gov, setGov] = useState<GovernanceState>({
    submission_frozen: false,
    freeze_reason: "",
    review_window_active: true,
    review_window_label: "常规开放 Review 期",
    dedup_threshold: 0.8,
    max_effective_submissions: 3,
    enforce_effective_cap: false,
    default_reviewer_points: 10,
    default_penalty_points: 10,
    daily_refresh_hour: 18,
    daily_refresh_minute: 0,
    daily_refresh_tz: "Asia/Shanghai",
  });
  const [nextRefreshAt, setNextRefreshAt] = useState<string>("");
  const [recentRefreshes, setRecentRefreshes] = useState<any[]>([]);
  const [reviews, setReviews] = useState<CommunityReviewItem[]>([]);
  const [rules, setRules] = useState<PatchRuleItem[]>([]);
  const [notes, setNotes] = useState<ScienceNoteItem[]>([]);
  const [appeals, setAppeals] = useState<AppealItem[]>([]);

  // Form states
  const [newRuleCode, setNewRuleCode] = useState("D4");
  const [newRuleTitle, setNewRuleTitle] = useState("");
  const [newRuleDesc, setNewRuleDesc] = useState("");
  const [newRuleDelta, setNewRuleDelta] = useState(-5);

  const [noteTaskId, setNoteTaskId] = useState("");
  const [noteType, setNoteType] = useState("review_opinion");
  const [noteAssignee, setNoteAssignee] = useState("");
  const [noteContent, setNoteContent] = useState("");

  const headers = useCallback((): Record<string, string> => {
    const h: Record<string, string> = { "Content-Type": "application/json" };
    if (adminKey) h["X-Admin-Key"] = adminKey;
    return h;
  }, [adminKey]);

  const fetchJson = useCallback(
    async (path: string, init?: RequestInit) => {
      const resp = await fetch(`/api/v1${path}`, {
        credentials: "include",
        ...init,
        headers: { ...headers(), ...(init?.headers as Record<string, string> | undefined) },
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        throw new Error(data.detail || `HTTP ${resp.status}`);
      }
      return data;
    },
    [headers]
  );

  const onToastRef = useRef(onToast);
  useEffect(() => {
    onToastRef.current = onToast;
  }, [onToast]);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [gRes, rRes, pRes, nRes, aRes] = await Promise.all([
        fetchJson("/admin/governance"),
        fetchJson("/admin/reviews?limit=100"),
        fetchJson("/admin/rsi/patch-rules"),
        fetchJson("/admin/science-notes?limit=100"),
        fetchJson("/admin/appeals?limit=100"),
      ]);
      if (gRes.governance) setGov(gRes.governance);
      setNextRefreshAt(gRes.next_refresh_at || "");
      setRecentRefreshes(gRes.recent_refresh_runs || []);
      setReviews(rRes.reviews || []);
      setRules(pRes.rules || []);
      setNotes(nRes.notes || []);
      setAppeals(aRes.appeals || []);
    } catch (e: any) {
      onToastRef.current(`加载 Review 与仲裁数据失败：${e?.message || e}`);
    } finally {
      setLoading(false);
    }
  }, [fetchJson]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleSaveGovernance = async (patch?: Partial<GovernanceState>, reason = "更新 Review 窗口与治理策略") => {
    try {
      const next = { ...gov, ...(patch || {}) };
      await fetchJson("/admin/governance", {
        method: "PUT",
        body: JSON.stringify({ governance: next, reason }),
      });
      setGov(next);
      onToast("治理策略与 Review 窗口配置已保存生效");
      onAuditChanged?.();
      void loadAll();
    } catch (e: any) {
      onToast(`保存失败：${e?.message || e}`);
    }
  };

  const handleManualRefresh = async () => {
    try {
      const res = await fetchJson("/admin/leaderboard/refresh", { method: "POST" });
      onToast(
        `全榜单刷新完成（解题 ${res.refresh?.solve_entries_count ?? 0} / 出题 ${res.refresh?.author_entries_count ?? 0} / Reviewer ${res.refresh?.reviewer_entries_count ?? 0}）`
      );
      onAuditChanged?.();
      void loadAll();
    } catch (e: any) {
      onToast(`刷新榜单失败：${e?.message || e}`);
    }
  };

  const handleAdjudicate = async (
    rev: CommunityReviewItem,
    decision: "accepted" | "rejected",
    createPatch = false
  ) => {
    try {
      const res = await fetchJson(`/admin/reviews/${rev.id}/adjudicate`, {
        method: "POST",
        body: JSON.stringify({
          decision,
          verdict_note:
            decision === "accepted"
              ? "Editor 核实成立：原题扣分并授予 Reviewer 贡献积分"
              : "Editor 复核未采纳",
          score_penalty: decision === "accepted" ? gov.default_penalty_points : 0,
          reviewer_points: decision === "accepted" ? gov.default_reviewer_points : 0,
          patch_code: createPatch ? `R${rev.id}` : undefined,
          create_patch_rule: createPatch,
          patch_title: createPatch ? rev.title || rev.summary.slice(0, 40) : undefined,
        }),
      });
      onToast(
        decision === "accepted"
          ? `Review #${rev.id} 已采纳（原题更新为 ${res.task_score_after ?? "—"} 分，Reviewer +${gov.default_reviewer_points} 分）`
          : `Review #${rev.id} 已驳回`
      );
      onAuditChanged?.();
      void loadAll();
    } catch (e: any) {
      onToast(`仲裁失败：${e?.message || e}`);
    }
  };

  const handleAddRule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newRuleCode.trim() || !newRuleTitle.trim()) return;
    try {
      await fetchJson("/admin/rsi/patch-rules", {
        method: "POST",
        body: JSON.stringify({
          code: newRuleCode.trim().toUpperCase(),
          category: "deduction",
          title: newRuleTitle.trim(),
          description: newRuleDesc.trim(),
          default_delta: Number(newRuleDelta),
          enabled: true,
        }),
      });
      setNewRuleTitle("");
      setNewRuleDesc("");
      onToast(`RSI Loop 补丁规则 ${newRuleCode.toUpperCase()} 已保存`);
      onAuditChanged?.();
      void loadAll();
    } catch (e: any) {
      onToast(`保存补丁规则失败：${e?.message || e}`);
    }
  };

  const handleAddNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!noteContent.trim()) return;
    try {
      await fetchJson("/admin/science-notes", {
        method: "POST",
        body: JSON.stringify({
          task_submission_id: noteTaskId ? Number(noteTaskId) : null,
          role: "scientist",
          note_type: noteType,
          assignee: noteAssignee.trim(),
          status: "open",
          content: noteContent.trim(),
        }),
      });
      setNoteContent("");
      setNoteAssignee("");
      onToast("科学团队评审/分工记录已保存");
      onAuditChanged?.();
      void loadAll();
    } catch (e: any) {
      onToast(`保存记录失败：${e?.message || e}`);
    }
  };

  const handleResolveNote = async (note: ScienceNoteItem) => {
    try {
      await fetchJson(`/admin/science-notes/${note.id}`, {
        method: "PATCH",
        body: JSON.stringify({ status: note.status === "resolved" ? "open" : "resolved" }),
      });
      onToast(`记录 #${note.id} 状态已更新`);
      void loadAll();
    } catch (e: any) {
      onToast(`更新失败：${e?.message || e}`);
    }
  };

  const handleResolveAppeal = async (appeal: AppealItem, status: "upheld" | "dismissed") => {
    try {
      await fetchJson(`/admin/appeals/${appeal.id}/resolve`, {
        method: "POST",
        body: JSON.stringify({
          status,
          editor_response:
            status === "upheld" ? "Editor 复核支持异议，已记录调分与 Checklist 反馈" : "Editor 复核维持原判",
          score_adjustment: status === "upheld" ? 5.0 : 0.0,
        }),
      });
      onToast(`异议 #${appeal.id} 已处理（${status}）`);
      onAuditChanged?.();
      void loadAll();
    } catch (e: any) {
      onToast(`处理异议失败：${e?.message || e}`);
    }
  };

  return (
    <div className="space-y-5">
      {/* Top Control Strip: Review Window, Freeze, Dedup & Daily 18:00 Refresh */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className="rounded-xl border border-white/10 bg-white/[0.03] p-4 space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
              阶段三 · 固定时段 Review 窗口
            </span>
            <span
              className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${
                gov.submission_frozen
                  ? "bg-amber-500/20 text-amber-300"
                  : "bg-emerald-500/20 text-emerald-300"
              }`}
            >
              {gov.submission_frozen ? "提交已冻结（集中 Review）" : "常规开放中"}
            </span>
          </div>
          <div className="text-xs text-zinc-300">{gov.review_window_label || "常规开放 Review 期"}</div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={!canManagePipeline}
              onClick={() =>
                handleSaveGovernance(
                  {
                    submission_frozen: !gov.submission_frozen,
                    freeze_reason: !gov.submission_frozen
                      ? "固定时段集中 Review 窗口：新题提交暂时冻结"
                      : "",
                  },
                  !gov.submission_frozen ? "开启集中 Review 提交冻结" : "解除提交冻结"
                )
              }
              className="rounded-lg border border-white/15 bg-white/5 px-3 py-1.5 text-xs font-medium text-white hover:bg-white/10 disabled:opacity-40"
            >
              {gov.submission_frozen ? "解除提交冻结" : "开启集中 Review 冻结"}
            </button>
            <button
              type="button"
              disabled={!canManagePipeline}
              onClick={() =>
                handleSaveGovernance(
                  { review_window_active: !gov.review_window_active },
                  "切换社区 Review 窗口开关"
                )
              }
              className="rounded-lg border border-white/15 bg-white/5 px-3 py-1.5 text-xs font-medium text-zinc-200 hover:bg-white/10 disabled:opacity-40"
            >
              {gov.review_window_active ? "暂停 Review 入口" : "开放 Review 入口"}
            </button>
          </div>
        </div>

        <div className="rounded-xl border border-white/10 bg-white/[0.03] p-4 space-y-2.5">
          <div className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
            去重阈值 & 有效提交上限 & 积分规则
          </div>
          <div className="grid grid-cols-3 gap-2 text-xs">
            <label className="space-y-1">
              <span className="text-zinc-400">去重阈值</span>
              <input
                type="number"
                step="0.05"
                min="0.3"
                max="0.99"
                value={gov.dedup_threshold}
                onChange={(e) => setGov({ ...gov, dedup_threshold: Number(e.target.value) })}
                className="w-full rounded border border-white/15 bg-black/30 px-2 py-1 text-white"
              />
            </label>
            <label className="space-y-1">
              <span className="text-zinc-400">有效提交上限</span>
              <input
                type="number"
                min="0"
                max="50"
                value={gov.max_effective_submissions}
                onChange={(e) => setGov({ ...gov, max_effective_submissions: Number(e.target.value) })}
                className="w-full rounded border border-white/15 bg-black/30 px-2 py-1 text-white"
              />
            </label>
            <label className="space-y-1">
              <span className="text-zinc-400">Reviewer 积分</span>
              <input
                type="number"
                min="1"
                max="100"
                value={gov.default_reviewer_points}
                onChange={(e) => setGov({ ...gov, default_reviewer_points: Number(e.target.value) })}
                className="w-full rounded border border-white/15 bg-black/30 px-2 py-1 text-white"
              />
            </label>
          </div>
          <div className="flex items-center justify-between pt-1">
            <label className="flex items-center gap-1.5 text-xs text-zinc-300">
              <input
                type="checkbox"
                checked={gov.enforce_effective_cap}
                onChange={(e) => setGov({ ...gov, enforce_effective_cap: e.target.checked })}
              />
              严格拦截超额有效提交
            </label>
            <button
              type="button"
              disabled={!canManagePipeline}
              onClick={() => handleSaveGovernance()}
              className="rounded-lg bg-sky-500/20 px-3 py-1 text-xs font-medium text-sky-300 hover:bg-sky-500/30 disabled:opacity-40"
            >
              保存参数
            </button>
          </div>
        </div>

        <div className="rounded-xl border border-white/10 bg-white/[0.03] p-4 space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
              定时成绩刷新（每日 {String(gov.daily_refresh_hour).padStart(2, "0")}:
              {String(gov.daily_refresh_minute).padStart(2, "0")}）
            </span>
            <button
              type="button"
              disabled={!canManagePipeline}
              onClick={handleManualRefresh}
              className="rounded-lg bg-emerald-500/20 px-2.5 py-1 text-xs font-medium text-emerald-300 hover:bg-emerald-500/30 disabled:opacity-40"
            >
              立即刷新榜单
            </button>
          </div>
          <div className="text-xs text-zinc-300">
            下次定时刷新：{fmtTime(nextRefreshAt)} ({gov.daily_refresh_tz})
          </div>
          <div className="text-xs text-zinc-400">
            最近一次：
            {recentRefreshes[0]
              ? `${fmtTime(recentRefreshes[0].refreshed_at)} · ${recentRefreshes[0].trigger_type} (${recentRefreshes[0].triggered_by})`
              : "暂无记录"}
          </div>
        </div>
      </div>

      {/* Sub-navigation */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-3">
        <div className="flex flex-wrap gap-2">
          {(
            [
              { id: "reviews" as SubTab, label: `社区 Review 仲裁 (${reviews.length})` },
              { id: "rsi" as SubTab, label: `RSI Loop 补丁规则 (${rules.length})` },
              { id: "science" as SubTab, label: `科学团队协同 (${notes.length})` },
              { id: "appeals" as SubTab, label: `选手异议反馈 (${appeals.length})` },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setSubTab(t.id)}
              className={`rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                subTab === t.id
                  ? "bg-white text-black"
                  : "border border-white/10 bg-white/5 text-zinc-300 hover:bg-white/10"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={() => void loadAll()}
          disabled={loading}
          className="rounded-lg border border-white/10 bg-white/5 px-3 py-1.5 text-xs text-zinc-300 hover:bg-white/10"
        >
          {loading ? "刷新中..." : "刷新数据"}
        </button>
      </div>

      {/* 1. Community Reviews Queue */}
      {subTab === "reviews" && (
        <div className="overflow-x-auto">
          <table className="sw-table">
            <thead>
              <tr>
                <th>ID</th>
                <th>目标题目</th>
                <th>类型 / 发起人</th>
                <th>质疑 / 改进摘要</th>
                <th>状态 / 积分</th>
                <th>Editor 仲裁操作</th>
              </tr>
            </thead>
            <tbody>
              {reviews.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-sm text-zinc-400">
                    暂无社区 Review 记录（参赛者可通过公开题库或 CLI `gaia review --id &lt;id&gt;` 发起）
                  </td>
                </tr>
              ) : (
                reviews.map((rev) => (
                  <tr key={rev.id}>
                    <td className="sw-mono">#{rev.id}</td>
                    <td>
                      <div className="font-medium text-white">
                        #{rev.task_submission_id} {rev.task_title || ""}
                      </div>
                      {rev.forked_submission_id && (
                        <div className="text-xs text-sky-300">
                          关联改进版 Fork → #{rev.forked_submission_id}
                        </div>
                      )}
                    </td>
                    <td>
                      <span className="rounded bg-white/10 px-1.5 py-0.5 text-[11px] text-zinc-200">
                        {rev.review_type}
                      </span>
                      <div className="mt-1 text-xs text-zinc-400">{rev.reviewer_display_name}</div>
                    </td>
                    <td className="max-w-md">
                      <div className="text-sm font-medium text-white">{rev.title}</div>
                      <div className="text-xs text-zinc-300">{rev.summary}</div>
                      {rev.counterexample_code && (
                        <pre className="mt-1 max-h-20 overflow-auto rounded bg-black/40 p-1.5 text-[11px] text-amber-200">
                          {rev.counterexample_code.slice(0, 260)}
                        </pre>
                      )}
                    </td>
                    <td>
                      <span
                        className={`rounded-full px-2 py-0.5 text-xs ${
                          rev.status === "accepted"
                            ? "bg-emerald-500/20 text-emerald-300"
                            : rev.status === "rejected"
                              ? "bg-rose-500/20 text-rose-300"
                              : "bg-amber-500/20 text-amber-300"
                        }`}
                      >
                        {rev.status}
                      </span>
                      {rev.status === "accepted" && (
                        <div className="mt-1 text-xs text-zinc-400">
                          原题 -{rev.score_penalty} · Reviewer +{rev.reviewer_points}
                        </div>
                      )}
                    </td>
                    <td>
                      {rev.status === "open" && canOverride ? (
                        <div className="flex flex-wrap gap-1.5">
                          <button
                            type="button"
                            onClick={() => void handleAdjudicate(rev, "accepted", false)}
                            className="rounded bg-emerald-500/20 px-2 py-1 text-xs text-emerald-300 hover:bg-emerald-500/30"
                          >
                            采纳 (+{gov.default_reviewer_points}分)
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleAdjudicate(rev, "accepted", true)}
                            className="rounded bg-sky-500/20 px-2 py-1 text-xs text-sky-300 hover:bg-sky-500/30"
                          >
                            采纳并沉淀补丁
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleAdjudicate(rev, "rejected", false)}
                            className="rounded bg-rose-500/15 px-2 py-1 text-xs text-rose-300 hover:bg-rose-500/25"
                          >
                            驳回
                          </button>
                        </div>
                      ) : (
                        <span className="text-xs text-zinc-400">{rev.adjudicated_by || "—"}</span>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* 2. RSI Loop Checklist Patch Rules */}
      {subTab === "rsi" && (
        <div className="space-y-4">
          {canManagePipeline && (
            <form
              onSubmit={handleAddRule}
              className="grid grid-cols-1 gap-2 rounded-xl border border-white/10 bg-white/[0.03] p-4 md:grid-cols-5"
            >
              <input
                value={newRuleCode}
                onChange={(e) => setNewRuleCode(e.target.value)}
                placeholder="规则代码（如 D4）"
                className="rounded border border-white/15 bg-black/30 px-2.5 py-1.5 text-xs text-white"
              />
              <input
                value={newRuleTitle}
                onChange={(e) => setNewRuleTitle(e.target.value)}
                placeholder="补丁标题（如 题目过于简单）"
                className="rounded border border-white/15 bg-black/30 px-2.5 py-1.5 text-xs text-white"
              />
              <input
                value={newRuleDesc}
                onChange={(e) => setNewRuleDesc(e.target.value)}
                placeholder="触发条件与评审说明"
                className="rounded border border-white/15 bg-black/30 px-2.5 py-1.5 text-xs text-white"
              />
              <input
                type="number"
                step="1"
                max="0"
                min="-100"
                value={newRuleDelta}
                onChange={(e) => setNewRuleDelta(Number(e.target.value))}
                className="rounded border border-white/15 bg-black/30 px-2.5 py-1.5 text-xs text-white"
              />
              <button
                type="submit"
                className="rounded-lg bg-sky-500/25 px-3 py-1.5 text-xs font-medium text-sky-200 hover:bg-sky-500/35"
              >
                新增 / 更新补丁规则
              </button>
            </form>
          )}
          <div className="overflow-x-auto">
            <table className="sw-table">
              <thead>
                <tr>
                  <th>代码</th>
                  <th>类别</th>
                  <th>规则名称</th>
                  <th>默认扣分</th>
                  <th>说明</th>
                  <th>状态</th>
                </tr>
              </thead>
              <tbody>
                {rules.map((r) => (
                  <tr key={r.id}>
                    <td className="sw-mono font-semibold text-amber-300">{r.code}</td>
                    <td className="text-xs text-zinc-400">{r.category}</td>
                    <td className="font-medium text-white">{r.title}</td>
                    <td className="sw-mono text-rose-300">{r.default_delta}</td>
                    <td className="text-xs text-zinc-300">{r.description}</td>
                    <td>
                      <span className="rounded-full bg-emerald-500/20 px-2 py-0.5 text-xs text-emerald-300">
                        {r.enabled ? "已启用" : "停用"}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 3. Scientific Team Notes */}
      {subTab === "science" && (
        <div className="space-y-4">
          {canOverride && (
            <form
              onSubmit={handleAddNote}
              className="grid grid-cols-1 gap-2 rounded-xl border border-white/10 bg-white/[0.03] p-4 md:grid-cols-6"
            >
              <input
                value={noteTaskId}
                onChange={(e) => setNoteTaskId(e.target.value)}
                placeholder="题目ID（可选）"
                className="rounded border border-white/15 bg-black/30 px-2.5 py-1.5 text-xs text-white"
              />
              <select
                value={noteType}
                onChange={(e) => setNoteType(e.target.value)}
                className="rounded border border-white/15 bg-black/30 px-2.5 py-1.5 text-xs text-white"
              >
                <option value="review_opinion">评审意见</option>
                <option value="revision_suggestion">修改建议</option>
                <option value="assignment">分工指派</option>
                <option value="retrospective">复盘总结</option>
              </select>
              <input
                value={noteAssignee}
                onChange={(e) => setNoteAssignee(e.target.value)}
                placeholder="负责人（如 刘泽洋）"
                className="rounded border border-white/15 bg-black/30 px-2.5 py-1.5 text-xs text-white"
              />
              <input
                value={noteContent}
                onChange={(e) => setNoteContent(e.target.value)}
                placeholder="填写科学团队评审意见、修改建议或分工说明"
                className="rounded border border-white/15 bg-black/30 px-2.5 py-1.5 text-xs text-white md:col-span-2"
              />
              <button
                type="submit"
                className="rounded-lg bg-emerald-500/25 px-3 py-1.5 text-xs font-medium text-emerald-200 hover:bg-emerald-500/35"
              >
                添加记录
              </button>
            </form>
          )}
          <div className="overflow-x-auto">
            <table className="sw-table">
              <thead>
                <tr>
                  <th>ID</th>
                  <th>关联题目</th>
                  <th>类型 / 负责人</th>
                  <th>内容</th>
                  <th>状态 / 操作</th>
                </tr>
              </thead>
              <tbody>
                {notes.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-8 text-center text-sm text-zinc-400">
                      暂无科学团队协同记录
                    </td>
                  </tr>
                ) : (
                  notes.map((n) => (
                    <tr key={n.id}>
                      <td className="sw-mono">#{n.id}</td>
                      <td className="sw-mono">{n.task_submission_id ? `#${n.task_submission_id}` : "全局"}</td>
                      <td>
                        <span className="rounded bg-white/10 px-1.5 py-0.5 text-[11px]">{n.note_type}</span>
                        <div className="mt-1 text-xs text-zinc-400">
                          {n.author_name} {n.assignee ? `→ ${n.assignee}` : ""}
                        </div>
                      </td>
                      <td className="text-xs text-zinc-200">{n.content}</td>
                      <td>
                        <button
                          type="button"
                          disabled={!canOverride}
                          onClick={() => void handleResolveNote(n)}
                          className={`rounded-full px-2.5 py-0.5 text-xs ${
                            n.status === "resolved"
                              ? "bg-emerald-500/20 text-emerald-300"
                              : "bg-amber-500/20 text-amber-300"
                          }`}
                        >
                          {n.status}
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 4. Contestant Appeals */}
      {subTab === "appeals" && (
        <div className="overflow-x-auto">
          <table className="sw-table">
            <thead>
              <tr>
                <th>ID</th>
                <th>提交对象</th>
                <th>申诉人</th>
                <th>异议理由 / Checklist 项</th>
                <th>状态</th>
                <th>Editor 处理</th>
              </tr>
            </thead>
            <tbody>
              {appeals.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-sm text-zinc-400">
                    暂无参赛者异议反馈（参赛者可通过 CLI `gaia appeal --id &lt;id&gt; --reason "..."` 提交）
                  </td>
                </tr>
              ) : (
                appeals.map((a) => (
                  <tr key={a.id}>
                    <td className="sw-mono">#{a.id}</td>
                    <td className="sw-mono">
                      [{a.submission_type}] #{a.submission_id}
                    </td>
                    <td className="text-xs text-zinc-300">{a.user_display_name}</td>
                    <td>
                      <div className="text-xs text-white">{a.reason}</div>
                      {a.checklist_codes.length > 0 && (
                        <div className="mt-1 flex flex-wrap gap-1">
                          {a.checklist_codes.map((c) => (
                            <span key={c} className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[11px] text-amber-200">
                              {c}
                            </span>
                          ))}
                        </div>
                      )}
                    </td>
                    <td>
                      <span className="rounded-full bg-white/10 px-2 py-0.5 text-xs text-zinc-200">
                        {a.status}
                      </span>
                    </td>
                    <td>
                      {a.status === "pending" && canOverride ? (
                        <div className="flex gap-1.5">
                          <button
                            type="button"
                            onClick={() => void handleResolveAppeal(a, "upheld")}
                            className="rounded bg-emerald-500/20 px-2 py-1 text-xs text-emerald-300"
                          >
                            支持 (+5)
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleResolveAppeal(a, "dismissed")}
                            className="rounded bg-rose-500/20 px-2 py-1 text-xs text-rose-300"
                          >
                            维持原判
                          </button>
                        </div>
                      ) : (
                        <span className="text-xs text-zinc-400">{a.editor_response || a.resolved_by || "—"}</span>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};
