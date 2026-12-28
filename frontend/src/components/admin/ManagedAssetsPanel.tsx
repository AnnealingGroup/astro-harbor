import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  AdminLegalReleasesResponse,
  AdminOfficialTaskDetailResponse,
  AdminOfficialTaskSummary,
  AdminPipelineReleasesResponse,
  AdminPipelineStatusResponse,
  api,
  ApiError,
  ManagedAssetReleaseItem,
} from "../../api/client";

interface ManagedAssetsPanelProps {
  adminKey?: string;
  canManage: boolean;
  onToast: (msg: string) => void;
  onAuditChanged?: () => void;
}

type AssetSubTab = "official-tasks" | "pipeline" | "legal";

function fmtTime(iso?: string | null): string {
  if (!iso) return "—";
  try {
    return new Date(iso).toLocaleString("zh-CN", { hour12: false });
  } catch {
    return iso;
  }
}

function errMsg(err: unknown): string {
  if (err instanceof ApiError) {
    try {
      const parsed = JSON.parse(err.message);
      if (parsed && typeof parsed.detail === "string") {
        return `HTTP ${err.status}: ${parsed.detail}`;
      }
    } catch {
      // ignore
    }
    return `HTTP ${err.status}: ${err.message}`;
  }
  return err instanceof Error ? err.message : "操作失败";
}

function StatusBadge({ release }: { release: ManagedAssetReleaseItem }) {
  if (release.is_active) {
    return (
      <span
        className="sw-mono inline-flex items-center rounded-full px-2 py-0.5 text-[10.5px] font-medium"
        style={{ backgroundColor: "var(--sw-ok-soft)", color: "var(--sw-ok)" }}
      >
        ACTIVE · 已生效
      </span>
    );
  }
  return (
    <span
      className="sw-mono inline-flex items-center rounded-full px-2 py-0.5 text-[10.5px]"
      style={{ backgroundColor: "rgba(255,255,255,0.06)", color: "var(--sw-muted)" }}
    >
      {release.status || "draft"}
    </span>
  );
}

export const ManagedAssetsPanel: React.FC<ManagedAssetsPanelProps> = ({
  adminKey,
  canManage,
  onToast,
  onAuditChanged,
}) => {
  const [subTab, setSubTab] = useState<AssetSubTab>("official-tasks");
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string>("");
  const [busyAction, setBusyAction] = useState<string>("");

  // 1. Official tasks state
  const [taskSummaries, setTaskSummaries] = useState<AdminOfficialTaskSummary[]>([]);
  const [selectedSlug, setSelectedSlug] = useState<string>("exoplanet-triage");
  const [taskDetail, setTaskDetail] = useState<AdminOfficialTaskDetailResponse | null>(null);
  const [taskVer, setTaskVer] = useState<string>("");
  const [taskTitle, setTaskTitle] = useState<string>("");
  const [taskSummaryText, setTaskSummaryText] = useState<string>("");
  const [taskTopK, setTaskTopK] = useState<string>("");
  const [taskBudgetHours, setTaskBudgetHours] = useState<string>("");
  const [taskPrivateInstr, setTaskPrivateInstr] = useState<string>("");
  const [taskNotes, setTaskNotes] = useState<string>("");
  const [taskReason, setTaskReason] = useState<string>("");
  const [taskPublishNow, setTaskPublishNow] = useState<boolean>(false);
  const [bundleTargetVer, setBundleTargetVer] = useState<string>("");
  const [bundleReason, setBundleReason] = useState<string>("");
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // 2. Private eval pipeline state
  const [pipeStatus, setPipeStatus] = useState<AdminPipelineStatusResponse | null>(null);
  const [pipeReleases, setPipeReleases] = useState<AdminPipelineReleasesResponse | null>(null);
  const [pipeVer, setPipeVer] = useState<string>("");
  const [pipeGitRef, setPipeGitRef] = useState<string>("main");
  const [pipeRubricsVer, setPipeRubricsVer] = useState<string>("");
  const [pipeNotes, setPipeNotes] = useState<string>("");
  const [pipeReason, setPipeReason] = useState<string>("");
  const [pipePublishNow, setPipePublishNow] = useState<boolean>(false);
  const [pipeApplySync, setPipeApplySync] = useState<boolean>(false);
  const [pipeSyncForgejo, setPipeSyncForgejo] = useState<boolean>(false);

  // 3. Legal / Privacy policy state
  const [legalData, setLegalData] = useState<AdminLegalReleasesResponse | null>(null);
  const [legalVer, setLegalVer] = useState<string>("");
  const [legalTermsVer, setLegalTermsVer] = useState<string>("");
  const [legalPrivacyVer, setLegalPrivacyVer] = useState<string>("");
  const [legalOperator, setLegalOperator] = useState<string>("");
  const [legalCheckboxText, setLegalCheckboxText] = useState<string>("");
  const [legalPrivacyJson, setLegalPrivacyJson] = useState<string>("");
  const [legalNotes, setLegalNotes] = useState<string>("");
  const [legalReason, setLegalReason] = useState<string>("");
  const [legalPublishNow, setLegalPublishNow] = useState<boolean>(false);

  const loadOfficialTasks = useCallback(
    async (slugOverride?: string) => {
      setLoading(true);
      setError("");
      try {
        const listRes = await api.adminListOfficialTasks(adminKey);
        setTaskSummaries(listRes.items);
        const target = slugOverride || selectedSlug || listRes.items[0]?.slug || "exoplanet-triage";
        setSelectedSlug(target);
        const detail = await api.adminGetOfficialTask(adminKey, target);
        setTaskDetail(detail);
      } catch (e) {
        setError(errMsg(e));
      } finally {
        setLoading(false);
      }
    },
    [adminKey, selectedSlug]
  );

  const loadPipeline = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [st, rels] = await Promise.all([
        api.adminGetPipelineStatus(adminKey),
        api.adminListPipelineReleases(adminKey),
      ]);
      setPipeStatus(st);
      setPipeReleases(rels);
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setLoading(false);
    }
  }, [adminKey]);

  const loadLegal = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const res = await api.adminListLegalReleases(adminKey);
      setLegalData(res);
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setLoading(false);
    }
  }, [adminKey]);

  useEffect(() => {
    if (subTab === "official-tasks") {
      void loadOfficialTasks();
    } else if (subTab === "pipeline") {
      void loadPipeline();
    } else if (subTab === "legal") {
      void loadLegal();
    }
  }, [subTab, loadOfficialTasks, loadPipeline, loadLegal]);

  const selectOfficialTask = async (slug: string) => {
    setSelectedSlug(slug);
    setLoading(true);
    setError("");
    try {
      const detail = await api.adminGetOfficialTask(adminKey, slug);
      setTaskDetail(detail);
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setLoading(false);
    }
  };

  // ---- Official Task Actions ----
  const handleCreateTaskRelease = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManage) return;
    if (!taskVer.trim() || taskReason.trim().length < 2) {
      setError("请填写版本号（如 v3.1.0）与不少于 2 字的审计理由。");
      return;
    }
    setBusyAction("create-task");
    setError("");
    try {
      const payload: Parameters<typeof api.adminCreateOfficialTaskRelease>[2] = {
        version: taskVer.trim(),
        reason: taskReason.trim(),
        release_notes: taskNotes.trim(),
        publish: taskPublishNow,
      };
      if (taskTitle.trim()) payload.title = taskTitle.trim();
      if (taskSummaryText.trim()) payload.summary = taskSummaryText.trim();
      if (taskTopK.trim() && !Number.isNaN(Number(taskTopK))) payload.top_k = Number(taskTopK);
      if (taskBudgetHours.trim() && !Number.isNaN(Number(taskBudgetHours))) {
        payload.budget_hours = Number(taskBudgetHours);
      }
      if (taskPrivateInstr.trim()) payload.private_instruction_md = taskPrivateInstr;

      const res = await api.adminCreateOfficialTaskRelease(adminKey, selectedSlug, payload);
      onToast(
        `官方题目 ${selectedSlug}@${res.release.version} 已${taskPublishNow ? "创建并发布" : "创建草稿"}（audit #${res.audit_id}）`
      );
      setTaskVer("");
      setTaskNotes("");
      setTaskReason("");
      setTaskPrivateInstr("");
      await loadOfficialTasks(selectedSlug);
      onAuditChanged?.();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusyAction("");
    }
  };

  const handleUploadTaskBundle = async () => {
    if (!canManage) return;
    const file = fileInputRef.current?.files?.[0];
    if (!bundleTargetVer.trim() || !file || bundleReason.trim().length < 2) {
      setError("请选择目标版本、私有题包文件（.zip/.tar.gz）并填写审计理由。");
      return;
    }
    setBusyAction("upload-bundle");
    setError("");
    try {
      const res = await api.adminUploadOfficialTaskBundle(
        adminKey,
        selectedSlug,
        bundleTargetVer.trim(),
        file,
        bundleReason.trim()
      );
      onToast(
        `私有题包已隔离落盘（SHA256: ${res.artifact_sha256.slice(0, 12)}…，${res.size_bytes} B，audit #${res.audit_id}）`
      );
      setBundleReason("");
      if (fileInputRef.current) fileInputRef.current.value = "";
      await loadOfficialTasks(selectedSlug);
      onAuditChanged?.();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusyAction("");
    }
  };

  const handlePublishTaskRelease = async (version: string) => {
    if (!canManage) return;
    const reason = window.prompt(`确认发布 ${selectedSlug}@${version}？请输入审计理由（至少 2 字）：`, `发布 ${selectedSlug}@${version}`);
    if (!reason || reason.trim().length < 2) return;
    setBusyAction(`pub-task-${version}`);
    setError("");
    try {
      const res = await api.adminPublishOfficialTaskRelease(adminKey, selectedSlug, version, {
        reason: reason.trim(),
      });
      onToast(`已发布 ${selectedSlug}@${res.release.version}（audit #${res.audit_id}）`);
      await loadOfficialTasks(selectedSlug);
      onAuditChanged?.();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusyAction("");
    }
  };

  const handleRollbackTask = async (targetVersion?: string) => {
    if (!canManage) return;
    const label = targetVersion ? `回滚至 ${targetVersion}` : "回滚至上一生效版本";
    const reason = window.prompt(`确认对 ${selectedSlug} 执行「${label}」？请输入审计理由：`, `运维回滚 ${selectedSlug}`);
    if (!reason || reason.trim().length < 2) return;
    setBusyAction("rollback-task");
    setError("");
    try {
      const res = await api.adminRollbackOfficialTask(adminKey, selectedSlug, {
        reason: reason.trim(),
        ...(targetVersion ? { target_version: targetVersion } : {}),
      });
      onToast(`已回滚 ${selectedSlug} 至 ${res.release.version}（audit #${res.audit_id}）`);
      await loadOfficialTasks(selectedSlug);
      onAuditChanged?.();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusyAction("");
    }
  };

  // ---- Pipeline Actions ----
  const handleCreatePipeRelease = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManage) return;
    if (!pipeVer.trim() || pipeReason.trim().length < 2) {
      setError("请填写 Pipeline 版本号与不少于 2 字的审计理由。");
      return;
    }
    setBusyAction("create-pipe");
    setError("");
    try {
      const res = await api.adminCreatePipelineRelease(adminKey, {
        version: pipeVer.trim(),
        reason: pipeReason.trim(),
        git_ref: pipeGitRef.trim() || undefined,
        rubrics_version: pipeRubricsVer.trim() || undefined,
        release_notes: pipeNotes.trim(),
        publish: pipePublishNow,
        apply_runtime_sync: pipeApplySync,
        sync_forgejo: pipeSyncForgejo,
      });
      onToast(
        `私有评测 Pipeline ${res.release.version} 已${pipePublishNow ? "创建并发布" : "创建草稿"}（audit #${res.audit_id}）`
      );
      setPipeVer("");
      setPipeNotes("");
      setPipeReason("");
      await loadPipeline();
      onAuditChanged?.();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusyAction("");
    }
  };

  const handlePublishPipeRelease = async (version: string) => {
    if (!canManage) return;
    const reason = window.prompt(`确认发布私有 Pipeline ${version}？请输入审计理由：`, `发布 Pipeline ${version}`);
    if (!reason || reason.trim().length < 2) return;
    setBusyAction(`pub-pipe-${version}`);
    setError("");
    try {
      const res = await api.adminPublishPipelineRelease(adminKey, version, {
        reason: reason.trim(),
        apply_runtime_sync: false,
      });
      onToast(`私有 Pipeline 已发布 ${res.release.version}（audit #${res.audit_id}）`);
      await loadPipeline();
      onAuditChanged?.();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusyAction("");
    }
  };

  const handleRollbackPipe = async (targetVersion?: string) => {
    if (!canManage) return;
    const reason = window.prompt(
      `确认回滚私有 Pipeline${targetVersion ? ` 至 ${targetVersion}` : " 至上一生效版本"}？请输入审计理由：`,
      "运维回滚私有评测 Pipeline"
    );
    if (!reason || reason.trim().length < 2) return;
    setBusyAction("rollback-pipe");
    setError("");
    try {
      const res = await api.adminRollbackPipeline(adminKey, {
        reason: reason.trim(),
        ...(targetVersion ? { target_version: targetVersion } : {}),
        apply_runtime_sync: false,
      });
      onToast(`私有 Pipeline 已回滚至 ${res.release.version}（audit #${res.audit_id}）`);
      await loadPipeline();
      onAuditChanged?.();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusyAction("");
    }
  };

  // ---- Legal Actions ----
  const handleCreateLegalRelease = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManage) return;
    if (!legalVer.trim() || legalReason.trim().length < 2) {
      setError("请填写协议版本号（如 2026-12-30-v2）与不少于 2 字的审计理由。");
      return;
    }
    let parsedPrivacy: Record<string, unknown> | undefined;
    if (legalPrivacyJson.trim()) {
      try {
        parsedPrivacy = JSON.parse(legalPrivacyJson);
      } catch {
        setError("隐私协议 JSON 覆盖格式无效，请检查语法。");
        return;
      }
    }
    setBusyAction("create-legal");
    setError("");
    try {
      const res = await api.adminCreateLegalRelease(adminKey, {
        version: legalVer.trim(),
        reason: legalReason.trim(),
        terms_version: legalTermsVer.trim() || undefined,
        privacy_version: legalPrivacyVer.trim() || undefined,
        platform_operator: legalOperator.trim() || undefined,
        required_checkbox_text: legalCheckboxText.trim() || undefined,
        privacy: parsedPrivacy,
        release_notes: legalNotes.trim(),
        publish: legalPublishNow,
      });
      onToast(
        `法律协议版本 ${res.release.version} 已${legalPublishNow ? "创建并实时发布" : "创建草稿"}（audit #${res.audit_id}）`
      );
      setLegalVer("");
      setLegalNotes("");
      setLegalReason("");
      setLegalPrivacyJson("");
      await loadLegal();
      onAuditChanged?.();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusyAction("");
    }
  };

  const handlePublishLegalRelease = async (version: string) => {
    if (!canManage) return;
    const reason = window.prompt(`确认实时发布协议版本 ${version}？请输入审计理由：`, `发布协议版本 ${version}`);
    if (!reason || reason.trim().length < 2) return;
    setBusyAction(`pub-legal-${version}`);
    setError("");
    try {
      const res = await api.adminPublishLegalRelease(adminKey, version, { reason: reason.trim() });
      onToast(`协议版本 ${res.release.version} 已发布生效（audit #${res.audit_id}）`);
      await loadLegal();
      onAuditChanged?.();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusyAction("");
    }
  };

  const handleRollbackLegal = async (targetVersion?: string) => {
    if (!canManage) return;
    const reason = window.prompt(
      `确认回滚法律协议${targetVersion ? ` 至 ${targetVersion}` : " 至上一生效版本"}？请输入审计理由：`,
      "运维回滚法律协议版本"
    );
    if (!reason || reason.trim().length < 2) return;
    setBusyAction("rollback-legal");
    setError("");
    try {
      const res = await api.adminRollbackLegal(adminKey, {
        reason: reason.trim(),
        ...(targetVersion ? { target_version: targetVersion } : {}),
      });
      onToast(`协议已回滚至 ${res.release.version}（audit #${res.audit_id}）`);
      await loadLegal();
      onAuditChanged?.();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusyAction("");
    }
  };

  return (
    <div className="space-y-5">
      {/* Intro & Sub-tab Navigation */}
      <div className="sw-panel flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-[14px] font-semibold" style={{ color: "var(--sw-ink)" }}>
              非公开受控资产版本管控与发布
            </h3>
            <span
              className="sw-mono rounded-full px-2 py-0.5 text-[10.5px]"
              style={{
                backgroundColor: canManage ? "var(--sw-ok-soft)" : "rgba(255,255,255,0.06)",
                color: canManage ? "var(--sw-ok)" : "var(--sw-muted)",
              }}
            >
              {canManage ? "可读写 · admin:pipeline:manage" : "只读预览 · admin:read"}
            </span>
          </div>
          <p className="mt-1 text-[12px]" style={{ color: "var(--sw-muted)" }}>
            统一管理官方两道非公开赛题、后台私有评测 Pipeline 及《隐私政策》/《用户服务协议》的版本发布与一键回滚，全量操作写入不可篡改审计日志。
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { id: "official-tasks" as AssetSubTab, label: "官方两道题" },
              { id: "pipeline" as AssetSubTab, label: "私有评测 Pipeline" },
              { id: "legal" as AssetSubTab, label: "隐私与服务协议" },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setSubTab(item.id)}
              className={`sw-seg-btn ${subTab === item.id ? "active" : ""}`}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      {error && (
        <div
          className="rounded-xl px-4 py-2.5 text-[12px]"
          style={{ backgroundColor: "var(--sw-danger-soft)", color: "var(--sw-danger)" }}
        >
          {error}
        </div>
      )}

      {/* ==================== 1. Official Two Competition Tasks ==================== */}
      {subTab === "official-tasks" && (
        <div className="space-y-4">
          {/* Two Official Task Selector Cards */}
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {taskSummaries.map((t) => {
              const selected = t.slug === selectedSlug;
              const cfg = t.active_config || {};
              return (
                <button
                  key={t.slug}
                  type="button"
                  onClick={() => void selectOfficialTask(t.slug)}
                  className="sw-panel p-4 text-left transition-all"
                  style={{
                    borderColor: selected ? "var(--sw-gold)" : undefined,
                    boxShadow: selected ? "0 0 0 1px var(--sw-gold)" : undefined,
                  }}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="sw-mono text-[13px] font-semibold" style={{ color: "var(--sw-ink)" }}>
                      {t.slug}
                    </span>
                    <span
                      className="sw-mono rounded-full px-2 py-0.5 text-[10.5px]"
                      style={{ backgroundColor: "var(--sw-ok-soft)", color: "var(--sw-ok)" }}
                    >
                      当前生效：{t.active_version}
                    </span>
                  </div>
                  <div className="mt-1.5 text-[12px]" style={{ color: "var(--sw-muted)" }}>
                    {String(cfg.title || "官方非公开赛题")}
                  </div>
                  <div className="sw-mono mt-2 flex flex-wrap gap-3 text-[11px]" style={{ color: "var(--sw-dim)" }}>
                    <span>发布记录：{t.releases_count}</span>
                    <span>预算：{String(cfg.budget_hours ?? "—")}h</span>
                    <span>Top-K：{String(cfg.top_k ?? "—")}</span>
                    <span>最近发布：{fmtTime(t.published_at)}</span>
                  </div>
                </button>
              );
            })}
          </div>

          {taskDetail && (
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
              {/* Left: Active Config & Release History */}
              <div className="space-y-4 lg:col-span-7">
                <div className="sw-panel space-y-2.5 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-[13px] font-medium" style={{ color: "var(--sw-ink)" }}>
                      当前运行配置 · <span className="sw-mono">{taskDetail.slug}</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={loading}
                        onClick={() => void loadOfficialTasks(selectedSlug)}
                        className="sw-btn-glass !px-2.5 !py-1 text-[11.5px]"
                      >
                        刷新
                      </button>
                      {canManage && taskDetail.releases.length > 0 && (
                        <button
                          type="button"
                          disabled={Boolean(busyAction)}
                          onClick={() => void handleRollbackTask()}
                          className="sw-btn-danger !px-2.5 !py-1 text-[11.5px]"
                        >
                          一键回滚上一版
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-2 text-[11.5px] sm:grid-cols-3">
                    <div className="rounded-lg bg-white/[0.03] p-2.5">
                      <div style={{ color: "var(--sw-dim)" }}>生效版本</div>
                      <div className="sw-mono mt-0.5 font-medium" style={{ color: "var(--sw-gold)" }}>
                        {taskDetail.active_version}
                      </div>
                    </div>
                    <div className="rounded-lg bg-white/[0.03] p-2.5">
                      <div style={{ color: "var(--sw-dim)" }}>运行目录状态</div>
                      <div className="sw-mono mt-0.5" style={{ color: "var(--sw-ink)" }}>
                        {taskDetail.runtime_dir?.exists ? "已挂载（真值隔离）" : "仅元信息"}
                      </div>
                    </div>
                    <div className="rounded-lg bg-white/[0.03] p-2.5">
                      <div style={{ color: "var(--sw-dim)" }}>数据 SHA256</div>
                      <div className="sw-mono mt-0.5 truncate" style={{ color: "var(--sw-muted)" }}>
                        {String(taskDetail.active_config?.data_version_sha256 || "builtin").slice(0, 14)}
                      </div>
                    </div>
                  </div>
                  <pre className="sw-mono max-h-40 overflow-auto rounded-lg bg-black/30 p-3 text-[11px] leading-relaxed text-slate-300">
                    {JSON.stringify(taskDetail.active_config, null, 2)}
                  </pre>
                </div>

                {/* Release History Table */}
                <div className="sw-panel overflow-x-auto p-4">
                  <div className="mb-3 flex items-center justify-between">
                    <span className="text-[13px] font-medium" style={{ color: "var(--sw-ink)" }}>
                      历史发布版本（{taskDetail.releases.length}）
                    </span>
                    <span className="sw-mono text-[11px]" style={{ color: "var(--sw-dim)" }}>
                      GET /api/v1/admin/official-tasks/{taskDetail.slug}
                    </span>
                  </div>
                  {taskDetail.releases.length === 0 ? (
                    <div className="py-6 text-center text-[12px]" style={{ color: "var(--sw-muted)" }}>
                      暂无自定义发布记录，当前使用内置基线配置（builtin）。可在右侧创建新版本。
                    </div>
                  ) : (
                    <table className="sw-table">
                      <thead>
                        <tr>
                          <th>版本</th>
                          <th>状态</th>
                          <th>私有题包</th>
                          <th>发布人 / 时间</th>
                          <th>操作</th>
                        </tr>
                      </thead>
                      <tbody>
                        {taskDetail.releases.map((r) => (
                          <tr key={r.id}>
                            <td className="sw-mono font-medium">{r.version}</td>
                            <td>
                              <StatusBadge release={r} />
                            </td>
                            <td className="sw-mono text-[11px]" style={{ color: "var(--sw-muted)" }}>
                              {r.has_artifact ? `✓ ${(r.artifact_sha256 || "").slice(0, 10)}` : "未上传"}
                            </td>
                            <td className="text-[11.5px]" style={{ color: "var(--sw-muted)" }}>
                              <div>{r.published_by || r.created_by}</div>
                              <div className="sw-mono text-[10.5px]" style={{ color: "var(--sw-dim)" }}>
                                {fmtTime(r.published_at || r.created_at)}
                              </div>
                            </td>
                            <td>
                              {canManage ? (
                                <div className="flex flex-wrap gap-1.5">
                                  {!r.is_active && (
                                    <button
                                      type="button"
                                      disabled={Boolean(busyAction)}
                                      onClick={() => void handlePublishTaskRelease(r.version)}
                                      className="sw-btn-glass !px-2 !py-1 text-[11px]"
                                    >
                                      发布
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => setBundleTargetVer(r.version)}
                                    className="sw-btn-glass !px-2 !py-1 text-[11px]"
                                  >
                                    传题包
                                  </button>
                                </div>
                              ) : (
                                <span className="text-[11px]" style={{ color: "var(--sw-dim)" }}>
                                  只读
                                </span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              </div>

              {/* Right: Create Release & Upload Private Bundle */}
              <div className="space-y-4 lg:col-span-5">
                <form onSubmit={handleCreateTaskRelease} className="sw-panel space-y-3 p-4">
                  <div className="flex items-center justify-between">
                    <span className="text-[13px] font-medium" style={{ color: "var(--sw-ink)" }}>
                      创建 / 发布赛题新版本
                    </span>
                    <span className="sw-mono text-[10.5px]" style={{ color: "var(--sw-gold)" }}>
                      POST .../releases
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      className="sw-input text-[12px]"
                      placeholder="版本号（如 v3.1.0）*"
                      value={taskVer}
                      onChange={(e) => setTaskVer(e.target.value)}
                      disabled={!canManage}
                    />
                    <input
                      className="sw-input text-[12px]"
                      placeholder="公开标题（可选）"
                      value={taskTitle}
                      onChange={(e) => setTaskTitle(e.target.value)}
                      disabled={!canManage}
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      className="sw-input text-[12px]"
                      placeholder="Top-K（可选数字）"
                      value={taskTopK}
                      onChange={(e) => setTaskTopK(e.target.value)}
                      disabled={!canManage}
                    />
                    <input
                      className="sw-input text-[12px]"
                      placeholder="预算小时数（可选）"
                      value={taskBudgetHours}
                      onChange={(e) => setTaskBudgetHours(e.target.value)}
                      disabled={!canManage}
                    />
                  </div>
                  <input
                    className="sw-input w-full text-[12px]"
                    placeholder="公开摘要（可选，透出至 /protocol）"
                    value={taskSummaryText}
                    onChange={(e) => setTaskSummaryText(e.target.value)}
                    disabled={!canManage}
                  />
                  <textarea
                    rows={2}
                    className="sw-input w-full text-[12px]"
                    placeholder="私有题面 Markdown（仅管理员可见，严禁公开透出，可选）"
                    value={taskPrivateInstr}
                    onChange={(e) => setTaskPrivateInstr(e.target.value)}
                    disabled={!canManage}
                  />
                  <input
                    className="sw-input w-full text-[12px]"
                    placeholder="变更说明 release_notes（可选）"
                    value={taskNotes}
                    onChange={(e) => setTaskNotes(e.target.value)}
                    disabled={!canManage}
                  />
                  <input
                    className="sw-input w-full text-[12px]"
                    placeholder="必填审计理由 reason（至少 2 字）*"
                    value={taskReason}
                    onChange={(e) => setTaskReason(e.target.value)}
                    disabled={!canManage}
                  />
                  <label className="flex items-center gap-2 text-[12px]" style={{ color: "var(--sw-muted)" }}>
                    <input
                      type="checkbox"
                      checked={taskPublishNow}
                      onChange={(e) => setTaskPublishNow(e.target.checked)}
                      disabled={!canManage}
                    />
                    创建后立即发布生效（publish: true）
                  </label>
                  <button
                    type="submit"
                    disabled={!canManage || Boolean(busyAction)}
                    className="sw-btn-primary w-full text-[12.5px]"
                  >
                    {busyAction === "create-task"
                      ? "提交中..."
                      : taskPublishNow
                        ? "创建并立即发布"
                        : "创建版本草稿"}
                  </button>
                </form>

                {/* Private Bundle Upload */}
                <div className="sw-panel space-y-2.5 p-4">
                  <div className="flex items-center justify-between">
                    <span className="text-[13px] font-medium" style={{ color: "var(--sw-ink)" }}>
                      上传私有题包（0600 隔离存储）
                    </span>
                    <span className="sw-mono text-[10.5px]" style={{ color: "var(--sw-gold)" }}>
                      POST .../bundle
                    </span>
                  </div>
                  <input
                    className="sw-input w-full text-[12px]"
                    placeholder="目标版本号（须先创建）*"
                    value={bundleTargetVer}
                    onChange={(e) => setBundleTargetVer(e.target.value)}
                    disabled={!canManage}
                  />
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".zip,.tar.gz,.tgz"
                    className="w-full text-[11.5px] text-slate-300"
                    disabled={!canManage}
                  />
                  <input
                    className="sw-input w-full text-[12px]"
                    placeholder="上传审计理由 reason*"
                    value={bundleReason}
                    onChange={(e) => setBundleReason(e.target.value)}
                    disabled={!canManage}
                  />
                  <button
                    type="button"
                    disabled={!canManage || Boolean(busyAction)}
                    onClick={() => void handleUploadTaskBundle()}
                    className="sw-btn-glass w-full text-[12px]"
                  >
                    {busyAction === "upload-bundle" ? "上传中..." : "上传私有题包（SHA256 校验）"}
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ==================== 2. Private Eval Pipeline ==================== */}
      {subTab === "pipeline" && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          <div className="space-y-4 lg:col-span-7">
            <div className="sw-panel space-y-3 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[13px] font-medium" style={{ color: "var(--sw-ink)" }}>
                  私有评测 Pipeline 运行态（pipeline_runtime）
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => void loadPipeline()}
                    className="sw-btn-glass !px-2.5 !py-1 text-[11.5px]"
                  >
                    刷新状态
                  </button>
                  {canManage && (pipeReleases?.items.length ?? 0) > 0 && (
                    <button
                      type="button"
                      disabled={Boolean(busyAction)}
                      onClick={() => void handleRollbackPipe()}
                      className="sw-btn-danger !px-2.5 !py-1 text-[11.5px]"
                    >
                      一键回滚
                    </button>
                  )}
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2.5 text-[11.5px] sm:grid-cols-4">
                <div className="rounded-lg bg-white/[0.03] p-2.5">
                  <div style={{ color: "var(--sw-dim)" }}>Git HEAD SHA</div>
                  <div className="sw-mono mt-0.5 font-medium" style={{ color: "var(--sw-ok)" }}>
                    {pipeStatus?.runtime?.git_head_sha
                      ? String(pipeStatus.runtime.git_head_sha).slice(0, 10)
                      : "未检出"}
                  </div>
                </div>
                <div className="rounded-lg bg-white/[0.03] p-2.5">
                  <div style={{ color: "var(--sw-dim)" }}>生效 Release</div>
                  <div className="sw-mono mt-0.5 font-medium" style={{ color: "var(--sw-gold)" }}>
                    {pipeStatus?.active_release?.version || "未发布"}
                  </div>
                </div>
                <div className="rounded-lg bg-white/[0.03] p-2.5">
                  <div style={{ color: "var(--sw-dim)" }}>L0–L5 配置版本</div>
                  <div className="sw-mono mt-0.5" style={{ color: "var(--sw-ink)" }}>
                    v{pipeStatus?.pipeline_config?.version ?? 0}
                  </div>
                </div>
                <div className="rounded-lg bg-white/[0.03] p-2.5">
                  <div style={{ color: "var(--sw-dim)" }}>内网同步脚本</div>
                  <div className="sw-mono mt-0.5" style={{ color: "var(--sw-ink)" }}>
                    {pipeStatus?.runtime?.sync_script_available ? "可用 ✓" : "离线/未配置"}
                  </div>
                </div>
              </div>
              {pipeStatus?.runtime?.manifest && (
                <pre className="sw-mono max-h-40 overflow-auto rounded-lg bg-black/30 p-3 text-[11px] leading-relaxed text-slate-300">
                  {JSON.stringify(pipeStatus.runtime.manifest, null, 2)}
                </pre>
              )}
            </div>

            <div className="sw-panel overflow-x-auto p-4">
              <div className="mb-3 flex items-center justify-between">
                <span className="text-[13px] font-medium" style={{ color: "var(--sw-ink)" }}>
                  Pipeline 发布历史（{pipeReleases?.items.length ?? 0}）
                </span>
                <span className="sw-mono text-[11px]" style={{ color: "var(--sw-dim)" }}>
                  GET /api/v1/admin/pipeline/releases
                </span>
              </div>
              {!pipeReleases?.items.length ? (
                <div className="py-6 text-center text-[12px]" style={{ color: "var(--sw-muted)" }}>
                  暂无 Pipeline 发布记录，可在右侧基于 `git_ref` 与当前 L0–L5 配置创建版本快照。
                </div>
              ) : (
                <table className="sw-table">
                  <thead>
                    <tr>
                      <th>版本</th>
                      <th>状态</th>
                      <th>Git Ref / Rubrics</th>
                      <th>发布人 / 时间</th>
                      <th>操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pipeReleases.items.map((r) => {
                      const p = r.payload || {};
                      return (
                        <tr key={r.id}>
                          <td className="sw-mono font-medium">{r.version}</td>
                          <td>
                            <StatusBadge release={r} />
                          </td>
                          <td className="sw-mono text-[11px]" style={{ color: "var(--sw-muted)" }}>
                            <div>ref: {String(p.git_ref || "—")}</div>
                            <div>rubrics: {String(p.rubrics_version || "—")}</div>
                          </td>
                          <td className="text-[11.5px]" style={{ color: "var(--sw-muted)" }}>
                            <div>{r.published_by || r.created_by}</div>
                            <div className="sw-mono text-[10.5px]" style={{ color: "var(--sw-dim)" }}>
                              {fmtTime(r.published_at || r.created_at)}
                            </div>
                          </td>
                          <td>
                            {canManage && !r.is_active ? (
                              <button
                                type="button"
                                disabled={Boolean(busyAction)}
                                onClick={() => void handlePublishPipeRelease(r.version)}
                                className="sw-btn-glass !px-2 !py-1 text-[11px]"
                              >
                                发布
                              </button>
                            ) : (
                              <span className="text-[11px]" style={{ color: "var(--sw-dim)" }}>
                                {r.is_active ? "当前生效" : "只读"}
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </div>
          </div>

          <form onSubmit={handleCreatePipeRelease} className="sw-panel space-y-3 p-4 lg:col-span-5">
            <div className="flex items-center justify-between">
              <span className="text-[13px] font-medium" style={{ color: "var(--sw-ink)" }}>
                创建 / 发布私有 Pipeline 版本
              </span>
              <span className="sw-mono text-[10.5px]" style={{ color: "var(--sw-gold)" }}>
                POST /admin/pipeline/releases
              </span>
            </div>
            <input
              className="sw-input w-full text-[12px]"
              placeholder="版本号（如 pipe-20261229-v1）*"
              value={pipeVer}
              onChange={(e) => setPipeVer(e.target.value)}
              disabled={!canManage}
            />
            <div className="grid grid-cols-2 gap-2">
              <input
                className="sw-input text-[12px]"
                placeholder="私有仓 git_ref（如 main / tag）"
                value={pipeGitRef}
                onChange={(e) => setPipeGitRef(e.target.value)}
                disabled={!canManage}
              />
              <input
                className="sw-input text-[12px]"
                placeholder="Rubrics 版本标签（可选）"
                value={pipeRubricsVer}
                onChange={(e) => setPipeRubricsVer(e.target.value)}
                disabled={!canManage}
              />
            </div>
            <input
              className="sw-input w-full text-[12px]"
              placeholder="发布说明 release_notes（可选）"
              value={pipeNotes}
              onChange={(e) => setPipeNotes(e.target.value)}
              disabled={!canManage}
            />
            <input
              className="sw-input w-full text-[12px]"
              placeholder="必填审计理由 reason（至少 2 字）*"
              value={pipeReason}
              onChange={(e) => setPipeReason(e.target.value)}
              disabled={!canManage}
            />
            <div className="space-y-1.5 text-[12px]" style={{ color: "var(--sw-muted)" }}>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={pipePublishNow}
                  onChange={(e) => setPipePublishNow(e.target.checked)}
                  disabled={!canManage}
                />
                创建后立即发布生效（publish: true）
              </label>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={pipeApplySync}
                  onChange={(e) => setPipeApplySync(e.target.checked)}
                  disabled={!canManage || !pipePublishNow}
                />
                同步拉取内网私有仓至 pipeline_runtime（apply_runtime_sync）
              </label>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={pipeSyncForgejo}
                  onChange={(e) => setPipeSyncForgejo(e.target.checked)}
                  disabled={!canManage || !pipePublishNow || !pipeApplySync}
                />
                同时推送同步至内网 Forgejo CI（sync_forgejo）
              </label>
            </div>
            <button
              type="submit"
              disabled={!canManage || Boolean(busyAction)}
              className="sw-btn-primary w-full text-[12.5px]"
            >
              {busyAction === "create-pipe"
                ? "提交中..."
                : pipePublishNow
                  ? "创建并发布 Pipeline"
                  : "创建 Pipeline 草稿"}
            </button>
          </form>
        </div>
      )}

      {/* ==================== 3. Privacy Policy & Terms of Service ==================== */}
      {subTab === "legal" && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          <div className="space-y-4 lg:col-span-7">
            <div className="sw-panel space-y-3 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[13px] font-medium" style={{ color: "var(--sw-ink)" }}>
                  当前线上生效协议（实时驱动登录与提交前勾选门禁）
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => void loadLegal()}
                    className="sw-btn-glass !px-2.5 !py-1 text-[11.5px]"
                  >
                    刷新
                  </button>
                  {canManage && (legalData?.items.length ?? 0) > 0 && (
                    <button
                      type="button"
                      disabled={Boolean(busyAction)}
                      onClick={() => void handleRollbackLegal()}
                      className="sw-btn-danger !px-2.5 !py-1 text-[11.5px]"
                    >
                      一键回滚
                    </button>
                  )}
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2.5 text-[11.5px] sm:grid-cols-4">
                <div className="rounded-lg bg-white/[0.03] p-2.5">
                  <div style={{ color: "var(--sw-dim)" }}>生效版本</div>
                  <div className="sw-mono mt-0.5 font-medium" style={{ color: "var(--sw-ok)" }}>
                    {legalData?.active_version || "—"}
                  </div>
                </div>
                <div className="rounded-lg bg-white/[0.03] p-2.5">
                  <div style={{ color: "var(--sw-dim)" }}>来源</div>
                  <div className="sw-mono mt-0.5" style={{ color: "var(--sw-gold)" }}>
                    {legalData?.active_source === "release" ? "后台发布" : "内置默认"}
                  </div>
                </div>
                <div className="rounded-lg bg-white/[0.03] p-2.5">
                  <div style={{ color: "var(--sw-dim)" }}>服务协议版本</div>
                  <div className="sw-mono mt-0.5" style={{ color: "var(--sw-ink)" }}>
                    {String(legalData?.active_documents?.terms_version || "—")}
                  </div>
                </div>
                <div className="rounded-lg bg-white/[0.03] p-2.5">
                  <div style={{ color: "var(--sw-dim)" }}>隐私政策版本</div>
                  <div className="sw-mono mt-0.5" style={{ color: "var(--sw-ink)" }}>
                    {String(legalData?.active_documents?.privacy_version || "—")}
                  </div>
                </div>
              </div>
              <div className="text-[12px]" style={{ color: "var(--sw-muted)" }}>
                主体：{String(legalData?.active_documents?.platform_operator || "—")} · 勾选文案：
                {String(legalData?.active_documents?.required_checkbox_text || "—")}
              </div>
            </div>

            <div className="sw-panel overflow-x-auto p-4">
              <div className="mb-3 flex items-center justify-between">
                <span className="text-[13px] font-medium" style={{ color: "var(--sw-ink)" }}>
                  协议版本历史（{legalData?.items.length ?? 0}）
                </span>
                <span className="sw-mono text-[11px]" style={{ color: "var(--sw-dim)" }}>
                  GET /api/v1/admin/legal/releases
                </span>
              </div>
              {!legalData?.items.length ? (
                <div className="py-6 text-center text-[12px]" style={{ color: "var(--sw-muted)" }}>
                  当前运行内置默认协议（{legalData?.active_version}），可在右侧发布新版本隐私协议或服务条款。
                </div>
              ) : (
                <table className="sw-table">
                  <thead>
                    <tr>
                      <th>版本</th>
                      <th>状态</th>
                      <th>说明</th>
                      <th>发布人 / 时间</th>
                      <th>操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {legalData.items.map((r) => (
                      <tr key={r.id}>
                        <td className="sw-mono font-medium">{r.version}</td>
                        <td>
                          <StatusBadge release={r} />
                        </td>
                        <td className="text-[11.5px]" style={{ color: "var(--sw-muted)" }}>
                          {r.release_notes || "—"}
                        </td>
                        <td className="text-[11.5px]" style={{ color: "var(--sw-muted)" }}>
                          <div>{r.published_by || r.created_by}</div>
                          <div className="sw-mono text-[10.5px]" style={{ color: "var(--sw-dim)" }}>
                            {fmtTime(r.published_at || r.created_at)}
                          </div>
                        </td>
                        <td>
                          {canManage && !r.is_active ? (
                            <button
                              type="button"
                              disabled={Boolean(busyAction)}
                              onClick={() => void handlePublishLegalRelease(r.version)}
                              className="sw-btn-glass !px-2 !py-1 text-[11px]"
                            >
                              发布
                            </button>
                          ) : (
                            <span className="text-[11px]" style={{ color: "var(--sw-dim)" }}>
                              {r.is_active ? "当前生效" : "只读"}
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>

          <form onSubmit={handleCreateLegalRelease} className="sw-panel space-y-3 p-4 lg:col-span-5">
            <div className="flex items-center justify-between">
              <span className="text-[13px] font-medium" style={{ color: "var(--sw-ink)" }}>
                发布新版隐私协议 / 服务条款
              </span>
              <span className="sw-mono text-[10.5px]" style={{ color: "var(--sw-gold)" }}>
                POST /admin/legal/releases
              </span>
            </div>
            <input
              className="sw-input w-full text-[12px]"
              placeholder="发布版本号（如 2026-12-30-v2）*"
              value={legalVer}
              onChange={(e) => setLegalVer(e.target.value)}
              disabled={!canManage}
            />
            <div className="grid grid-cols-2 gap-2">
              <input
                className="sw-input text-[12px]"
                placeholder="terms_version（可选）"
                value={legalTermsVer}
                onChange={(e) => setLegalTermsVer(e.target.value)}
                disabled={!canManage}
              />
              <input
                className="sw-input text-[12px]"
                placeholder="privacy_version（可选）"
                value={legalPrivacyVer}
                onChange={(e) => setLegalPrivacyVer(e.target.value)}
                disabled={!canManage}
              />
            </div>
            <input
              className="sw-input w-full text-[12px]"
              placeholder="服务提供方主体 platform_operator（可选）"
              value={legalOperator}
              onChange={(e) => setLegalOperator(e.target.value)}
              disabled={!canManage}
            />
            <input
              className="sw-input w-full text-[12px]"
              placeholder="单行勾选文案 required_checkbox_text（可选）"
              value={legalCheckboxText}
              onChange={(e) => setLegalCheckboxText(e.target.value)}
              disabled={!canManage}
            />
            <textarea
              rows={3}
              className="sw-input sw-mono w-full text-[11.5px]"
              placeholder='隐私协议覆盖 JSON（可选，如 {"summary":"...","sections":[...]}）'
              value={legalPrivacyJson}
              onChange={(e) => setLegalPrivacyJson(e.target.value)}
              disabled={!canManage}
            />
            <input
              className="sw-input w-full text-[12px]"
              placeholder="变更说明 release_notes（可选）"
              value={legalNotes}
              onChange={(e) => setLegalNotes(e.target.value)}
              disabled={!canManage}
            />
            <input
              className="sw-input w-full text-[12px]"
              placeholder="必填审计理由 reason（至少 2 字）*"
              value={legalReason}
              onChange={(e) => setLegalReason(e.target.value)}
              disabled={!canManage}
            />
            <label className="flex items-center gap-2 text-[12px]" style={{ color: "var(--sw-muted)" }}>
              <input
                type="checkbox"
                checked={legalPublishNow}
                onChange={(e) => setLegalPublishNow(e.target.checked)}
                disabled={!canManage}
              />
              创建后立即发布，前端与协议门禁实时生效（publish: true）
            </label>
            <button
              type="submit"
              disabled={!canManage || Boolean(busyAction)}
              className="sw-btn-primary w-full text-[12.5px]"
            >
              {busyAction === "create-legal"
                ? "提交中..."
                : legalPublishNow
                  ? "创建并实时发布协议"
                  : "创建协议草稿"}
            </button>
          </form>
        </div>
      )}
    </div>
  );
};
