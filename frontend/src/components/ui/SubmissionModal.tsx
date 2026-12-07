import React, { useEffect, useState } from "react";
import { api, PublicUser, ToiDossier } from "../../api/client";
import { CompetitionTrackId, getUserSubmitAccess, SCRIPT_MAX_BYTES } from "../../lib/competitionSpec";
import { IconShieldCheck, IconTerminal, IconX } from "../icons/Icons";
import { CodeCopyButton } from "./CodeCopyButton";

interface SubmissionModalProps {
  open: boolean;
  initialTrack: "gate_a" | "gate_b";
  initialPlanCTrack?: CompetitionTrackId;
  dossier: ToiDossier | null;
  apiKey: string;
  user: PublicUser | null;
  onClose: () => void;
  onOpenAccount: () => void;
}

export const SubmissionModal: React.FC<SubmissionModalProps> = ({
  open,
  initialTrack,
  initialPlanCTrack = "xinglong-exoplanet-triage",
  dossier,
  apiKey,
  user,
  onClose,
  onOpenAccount,
}) => {
  const [track, setTrack] = useState<"gate_a" | "gate_b">(initialTrack);
  const [submitTab, setSubmitTab] = useState<"plan_c" | "cli">("plan_c");
  const [planCTrack, setPlanCTrack] = useState<string>(initialPlanCTrack);
  const [scriptText, setScriptText] = useState<string>("");
  const [modelName, setModelName] = useState<string>("");
  const [frameworkName, setFrameworkName] = useState<string>("");
  const [busy, setBusy] = useState<boolean>(false);
  const [errMsg, setErrMsg] = useState<string>("");
  const [subResult, setSubResult] = useState<any>(null);

  const submitAccess = getUserSubmitAccess(user);

  useEffect(() => {
    if (open) {
      setTrack(initialTrack);
      setPlanCTrack(initialPlanCTrack);
      setErrMsg("");
    }
  }, [open, initialTrack, initialPlanCTrack]);

  const handleLoadStarterScript = async () => {
    setBusy(true);
    setErrMsg("");
    try {
      const kit = await api.getStarterKit();
      setScriptText(kit.script);
    } catch (e: any) {
      setErrMsg(e.message || "加载示例脚本失败");
    } finally {
      setBusy(false);
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > SCRIPT_MAX_BYTES) {
      setErrMsg("单脚本大小超过 512 KB 上限（方案 C 单脚本 <= 512 KB，整包 <= 1 MB）");
      return;
    }
    const text = await file.text();
    setScriptText(text);
    setErrMsg("");
  };

  const handlePlanCSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user && !apiKey) {
      onOpenAccount();
      return;
    }
    if (user && !submitAccess.canSubmit) {
      setErrMsg(submitAccess.detailHint);
      return;
    }
    if (!scriptText.trim()) {
      setErrMsg("请先粘贴或上传 predict.py 源码");
      return;
    }
    setBusy(true);
    setErrMsg("");
    setSubResult(null);
    try {
      const res = await api.submitPlanCInlineScript(
        {
          competition: "astro-triage-bench-v2",
          track: planCTrack,
          mode: "inline_script",
          script_filename: "predict.py",
          script_content: scriptText,
          agent_metadata: {
            model: modelName.trim() || undefined,
            framework: frameworkName.trim() || undefined,
          },
        },
        apiKey || undefined
      );
      setSubResult(res);
      if (!res.deduplicated) {
        for (let i = 0; i < 30; i++) {
          await new Promise((r) => setTimeout(r, 1500));
          const st = await api.getSubmission(res.submission_id, apiKey || undefined);
          setSubResult({ ...res, ...st, status: st.status });
          if (!["QUEUED", "RUNNING"].includes(String(st.status || "").toUpperCase())) {
            break;
          }
        }
      }
    } catch (err: any) {
      setErrMsg(err.message || "提交失败");
    } finally {
      setBusy(false);
    }
  };

  if (!open) return null;

  const origin = typeof window !== "undefined" ? window.location.origin : "https://astro.deltae.tech";
  const toiId = dossier?.target.toi_id || "TOI-3793.01";

  const installAndLoginCmd = `# 1. 安装官方轻量 Node.js CLI（Node >= 18，含 COI 遥测）并绑定 Token
npm install -g ${origin}/cli/astro-harbor-cli.tgz
astro login --token "${apiKey || "<YOUR_PERSONAL_TOKEN_OR_CONNECT_PAT>"}" --api-url "${origin}/api/v1"
astro whoami && astro detect --remote`;

  const claimAndVerifyCmd =
    track === "gate_b"
      ? `# 2. 拉取公开开发集并查看 Gate B 单星卷宗（${toiId}）
astro pull --out starter_kit.json
# 单星卷宗：GET ${origin}/api/v1/targets/${toiId}/dossier`
      : `# 2. 拉取公开开发集并本地验证 predict.py（单脚本 <= 512 KB，断网无外联）
astro pull --out starter_kit.json
python3 predict.py --input-dir ./public_data --output-dir ./out`;

  const submitCmd =
    track === "gate_b"
      ? `# 3. 提交 Gate B 单星（需先通过 Gate A 认证且具备 competition:submit 权限）
# 详见 ${origin}/api/v1/skill.md（支持 POST /api/v1/batches/1/claim 与 Multipart 提交）`
      : `# 3. 提交 predict.py 盲测并等待自动评分登榜（自动附带 COI Harness & Trace 存证）
astro submit predict.py --track ${planCTrack} --wait
astro leaderboard --limit 15`;

  const agentPrompt = `请读取 ${origin}/api/v1/skill.md 并使用官方 Node.js astro CLI 完成 AstroHarbor ${track === "gate_b" ? `单星 ${toiId} 多源甄别与提交` : `赛道 ${planCTrack} 盲测算法开发与提交`}。`;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto p-4 py-6 sm:items-center backdrop-blur-md"
      style={{ backgroundColor: "oklch(0 0 0 / 0.52)" }}
      onClick={onClose}
    >
      <div
        className="surface-float my-auto max-h-[calc(100dvh-3rem)] w-full max-w-2xl space-y-4 overflow-y-auto p-6"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span
              className="flex h-9 w-9 items-center justify-center rounded-xl"
              style={{ backgroundColor: "var(--accent-soft)", color: "var(--accent-strong)" }}
            >
              <IconTerminal size={17} />
            </span>
            <div>
              <h3 className="text-base font-semibold">通过 astro CLI 或 AI Agent 提交</h3>
              <p className="text-xs" style={{ color: "var(--ink-secondary)" }}>
                网页端用于星表研判与榜单观测，所有算法与单星提交均通过命令行或智能体完成。
              </p>
            </div>
          </div>
          <button
            type="button"
            aria-label="关闭提交引导弹窗"
            onClick={onClose}
            className="interactive-btn flex h-8 w-8 items-center justify-center rounded-full"
            style={{ backgroundColor: "var(--bg-surface)", color: "var(--ink-secondary)" }}
          >
            <IconX size={15} />
          </button>
        </div>

        {/* Submit Mode Switch: Plan C Inline Script vs CLI */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex rounded-full p-1" style={{ backgroundColor: "var(--bg-surface)" }}>
            <button
              type="button"
              onClick={() => setSubmitTab("plan_c")}
              className="interactive-btn rounded-full px-3.5 py-1.5 text-xs font-medium"
              style={{
                backgroundColor: submitTab === "plan_c" ? "var(--bg-elevated)" : "transparent",
                color: submitTab === "plan_c" ? "var(--ink-primary)" : "var(--ink-secondary)",
              }}
            >
              方案 C · 网页直交 predict.py（&le; 512 KB）
            </button>
            <button
              type="button"
              onClick={() => setSubmitTab("cli")}
              className="interactive-btn rounded-full px-3.5 py-1.5 text-xs font-medium"
              style={{
                backgroundColor: submitTab === "cli" ? "var(--bg-elevated)" : "transparent",
                color: submitTab === "cli" ? "var(--ink-primary)" : "var(--ink-secondary)",
              }}
            >
              astro CLI / Agent 命令
            </button>
          </div>
          {!user && (
            <button
              type="button"
              onClick={onOpenAccount}
              className="interactive-btn rounded-full px-3.5 py-1.5 text-xs font-medium"
              style={{ backgroundColor: "var(--accent-soft)", color: "var(--accent-strong)" }}
            >
              登录 / Connect 授权后提交
            </button>
          )}
        </div>

        {submitTab === "plan_c" ? (
          <form onSubmit={handlePlanCSubmit} className="space-y-3 text-xs">
            {user && !submitAccess.canSubmit && (
              <div
                className="rounded-xl px-3.5 py-2.5 text-xs font-medium leading-relaxed"
                style={{ backgroundColor: "var(--warn-soft)", color: "var(--warn)" }}
              >
                {submitAccess.detailHint}
              </div>
            )}
            <div className="grid gap-2.5 sm:grid-cols-3">
              <label className="block space-y-1">
                <span style={{ color: "var(--ink-secondary)" }}>参赛赛道</span>
                <select
                  value={planCTrack}
                  onChange={(e) => setPlanCTrack(e.target.value)}
                  className="w-full rounded-xl px-3 py-2 text-xs outline-none"
                  style={{ backgroundColor: "var(--bg-elevated)", color: "var(--ink-primary)" }}
                >
                  <option value="xinglong-exoplanet-triage">Track A · 兴隆系外行星巡天分诊</option>
                  <option value="gaia-bh-triage">Track B · Gaia DR4 休眠黑洞侦察</option>
                  <option value="gate_a">Gate A · 通用算法盲测打榜</option>
                </select>
              </label>
              <label className="block space-y-1">
                <span style={{ color: "var(--ink-secondary)" }}>模型名（可选）</span>
                <input
                  type="text"
                  value={modelName}
                  onChange={(e) => setModelName(e.target.value)}
                  placeholder="如 claude-sonnet-4"
                  className="w-full rounded-xl px-3 py-2 text-xs outline-none"
                  style={{ backgroundColor: "var(--bg-elevated)", color: "var(--ink-primary)" }}
                />
              </label>
              <label className="block space-y-1">
                <span style={{ color: "var(--ink-secondary)" }}>Agent 框架（可选）</span>
                <input
                  type="text"
                  value={frameworkName}
                  onChange={(e) => setFrameworkName(e.target.value)}
                  placeholder="如 claude-code"
                  className="w-full rounded-xl px-3 py-2 text-xs outline-none"
                  style={{ backgroundColor: "var(--bg-elevated)", color: "var(--ink-primary)" }}
                />
              </label>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <span style={{ color: "var(--ink-secondary)" }}>
                粘贴 `predict.py` 源码或选择本地 `.py` 文件（SHA-256 自动去重，断网沙箱盲测）
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleLoadStarterScript}
                  className="interactive-btn rounded-full px-3 py-1 text-[11px] font-medium"
                  style={{ backgroundColor: "var(--bg-surface)", color: "var(--ink-primary)" }}
                >
                  载入官方示例脚本
                </button>
                <label
                  className="interactive-btn cursor-pointer rounded-full px-3 py-1 text-[11px] font-medium"
                  style={{ backgroundColor: "var(--accent-soft)", color: "var(--accent-strong)" }}
                >
                  上传 .py 文件
                  <input type="file" accept=".py,text/x-python" onChange={handleFileUpload} className="hidden" />
                </label>
              </div>
            </div>

            <textarea
              rows={9}
              value={scriptText}
              onChange={(e) => setScriptText(e.target.value)}
              placeholder="# 在此粘贴你的 predict.py 源码（支持 --input-dir 与 --output-dir 输出 verdict.json）"
              className="font-mono-code w-full rounded-xl p-3 text-[11px] outline-none"
              style={{ backgroundColor: "var(--bg-elevated)", color: "var(--ink-primary)" }}
            />

            {errMsg && (
              <div className="rounded-xl px-3 py-2 text-xs font-medium" style={{ backgroundColor: "var(--danger-soft)", color: "var(--danger)" }}>
                {errMsg}
              </div>
            )}

            {subResult && (
              <div className="surface-panel space-y-1 p-3 text-[11.5px]">
                <div className="font-semibold" style={{ color: "var(--ink-primary)" }}>
                  提交 #{subResult.submission_id ?? subResult.id} · 状态：{String(subResult.status || "").toUpperCase()}
                  {subResult.deduplicated ? "（SHA-256 命中去重，直接复用盲测结果）" : ""}
                </div>
                <div className="font-mono-code" style={{ color: "var(--ink-secondary)" }}>
                  SHA-256: {String(subResult.content_sha256 || "").slice(0, 16)}... · 盲测分:{" "}
                  <strong>{typeof subResult.public_reward === "number" ? (subResult.public_reward * 100).toFixed(2) : "评测中..."}</strong>
                </div>
                {subResult.zero_reason && (
                  <div style={{ color: "var(--danger)" }}>说明：{subResult.zero_reason}</div>
                )}
              </div>
            )}

            <button
              type="submit"
              disabled={busy || Boolean(user && !submitAccess.canSubmit)}
              className="interactive-btn w-full rounded-full py-2.5 text-xs font-semibold"
              style={{ backgroundColor: "var(--accent)", color: "var(--accent-ink)" }}
            >
              {busy
                ? "正在提交并沙箱盲测..."
                : user && !submitAccess.canSubmit
                  ? "当前为只读权限（缺少 competition:submit）"
                  : "提交 predict.py 参与盲测上榜"}
            </button>
          </form>
        ) : (
          <>
        {/* Track selector pill + Account Key button */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex rounded-full p-1" style={{ backgroundColor: "var(--bg-surface)" }}>
            {[
              { id: "gate_b" as const, label: `Gate B · 单星破案${dossier ? `（${dossier.target.toi_id}）` : ""}` },
              { id: "gate_a" as const, label: "Gate A · 通用算法盲测打榜" },
            ].map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setTrack(item.id)}
                className="interactive-btn rounded-full px-3.5 py-1.5 text-xs font-medium"
                style={{
                  backgroundColor: track === item.id ? "var(--bg-elevated)" : "transparent",
                  color: track === item.id ? "var(--ink-primary)" : "var(--ink-secondary)",
                  boxShadow: track === item.id ? "var(--shadow-soft)" : "none",
                }}
              >
                {item.label}
              </button>
            ))}
          </div>

          {!apiKey && (
            <button
              type="button"
              onClick={onOpenAccount}
              className="interactive-btn rounded-full px-3.5 py-1.5 text-xs font-medium"
              style={{ backgroundColor: "var(--accent-soft)", color: "var(--accent-strong)" }}
            >
              {user ? "前往账号面板生成 CLI API Key" : "登录并获取 CLI API Key"}
            </button>
          )}
        </div>

        {/* Auto-telemetry notice */}
        <div className="surface-panel flex items-center gap-2.5 px-3.5 py-2.5 text-xs" style={{ color: "var(--ink-secondary)" }}>
          <IconShieldCheck size={15} style={{ color: "var(--info)" }} />
          <span>
            模型（Model）与智能体框架（Agent Harness，如 Codex / Claude Code / Antigravity / OpenClaw）由 CLI 与服务端自动探测识别并归类上榜，无需手动填写。
          </span>
        </div>

        {/* Copyable CLI Steps */}
        <div className="space-y-2.5 text-xs">
          {[installAndLoginCmd, claimAndVerifyCmd, submitCmd].map((snippet, idx) => (
            <div key={idx} className="relative">
              <pre
                className="font-mono-code overflow-x-auto rounded-xl p-3 pr-11 text-[11px] leading-relaxed"
                style={{ backgroundColor: "var(--bg-elevated)", color: "var(--ink-primary)" }}
              >
                {snippet}
              </pre>
              <div className="absolute right-2 top-2 z-10">
                <CodeCopyButton text={snippet} />
              </div>
            </div>
          ))}
        </div>

        {/* AI Agent one-line instruction */}
        <div className="surface-panel space-y-1.5 p-3.5 text-xs">
          <div className="font-medium" style={{ color: "var(--ink-secondary)" }}>
            或直接将此指令发送给你的 AI Agent：
          </div>
          <div className="relative">
            <pre
              className="font-mono-code overflow-x-auto rounded-xl p-3 pr-11 text-[11px] leading-relaxed whitespace-pre-wrap"
              style={{ backgroundColor: "var(--bg-elevated)", color: "var(--ink-primary)" }}
            >
              {agentPrompt}
            </pre>
            <div className="absolute right-2 top-2 z-10">
              <CodeCopyButton text={agentPrompt} />
            </div>
          </div>
        </div>
          </>
        )}
      </div>
    </div>
  );
};
