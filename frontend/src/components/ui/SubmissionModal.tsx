import React, { useEffect, useState } from "react";
import { PublicUser, ToiDossier } from "../../api/client";
import { IconTerminal, IconX } from "../icons/Icons";
import { CodeCopyButton } from "./CodeCopyButton";

interface SubmissionModalProps {
  open: boolean;
  initialTrack: "gate_a" | "gate_b";
  dossier: ToiDossier | null;
  apiKey: string;
  user: PublicUser | null;
  onClose: () => void;
  onOpenAccount: () => void;
}

export const SubmissionModal: React.FC<SubmissionModalProps> = ({
  open,
  initialTrack,
  dossier,
  apiKey,
  user,
  onClose,
  onOpenAccount,
}) => {
  const [track, setTrack] = useState<"gate_a" | "gate_b">(initialTrack);
  const [modelName, setModelName] = useState("");
  const [agentHarness, setAgentHarness] = useState("");

  useEffect(() => {
    if (open) {
      setTrack(initialTrack);
    }
  }, [open, initialTrack]);

  if (!open) return null;

  const origin = typeof window !== "undefined" ? window.location.origin : "https://astro.deltae.tech";
  const toiId = dossier?.target.toi_id || "TOI-3793.01";

  const installAndLoginCmd = `# 1. 安装 astro CLI（Python >= 3.11）与账号登录
pip install git+https://github.com/AnnealingGroup/astro-harbor-cli.git
astro login --token ${apiKey || "<YOUR_API_KEY>"} --api-url ${origin}/api/v1`;

  const claimAndVerifyCmd =
    track === "gate_b"
      ? `# 2. 认领当前目标并在本地执行 L0 / AST 静态预检
astro batch claim 1 --track gate_b --toi ${toiId} --out ./work
astro verify --verdict ./work/verdict.json --script ./work/reproduce.py`
      : `# 2. 认领 Gate A 盲测批次并在本地执行 L0 / AST 静态预检
astro batch list
astro batch claim 1 --track gate_a --out ./work
astro verify --verdict ./work/verdict.json --script ./work/reproduce.py`;

  const modelFlag = modelName.trim() ? ` --model "${modelName.trim()}"` : "";
  const harnessFlag = agentHarness.trim() ? ` --harness "${agentHarness.trim()}"` : "";
  const submitCmd = `# 3. 提交产物并实时流式跟踪断网沙箱评分
astro submit --track ${track} --verdict ./work/verdict.json --script ./work/reproduce.py${modelFlag}${harnessFlag}`;

  const agentPrompt = `请读取 ${origin}/api/v1/skill.md 并使用我的 astro CLI 凭证完成 AstroHarbor ${track === "gate_b" ? `单星 ${toiId} 排假分析与提交流程` : "Gate A 通用算法盲测打榜与模型评测记录上报"}。`;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 backdrop-blur-md"
      style={{ backgroundColor: "oklch(0 0 0 / 0.52)" }}
      onClick={onClose}
    >
      <div
        className="surface-float max-h-[90vh] w-full max-w-2xl space-y-4 overflow-y-auto p-6"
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

        {/* Optional Model & Harness command builder */}
        <div className="surface-panel grid gap-3 p-3.5 text-xs md:grid-cols-2">
          <div className="space-y-1.5">
            <label htmlFor="cli-model-name" className="font-medium" style={{ color: "var(--ink-secondary)" }}>
              模型标记（可选，动态拼入 CLI 命令）
            </label>
            <input
              id="cli-model-name"
              type="text"
              value={modelName}
              onChange={(e) => setModelName(e.target.value)}
              placeholder="例如：Claude Opus 4 / Gemini 2.5 Pro"
              className="w-full rounded-xl px-3 py-1.5 text-xs outline-none"
              style={{ backgroundColor: "var(--bg-elevated)", color: "var(--ink-primary)" }}
            />
            <div className="flex flex-wrap gap-1.5">
              {["Gemini 2.5 Pro", "Claude Opus 4", "GPT-5", "DeepSeek-R1", "Qwen3"].map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setModelName((prev) => (prev === m ? "" : m))}
                  className="interactive-btn rounded-full px-2 py-0.5 text-[10px]"
                  style={{
                    backgroundColor: modelName === m ? "var(--accent-soft)" : "var(--bg-elevated)",
                    color: modelName === m ? "var(--accent-strong)" : "var(--ink-muted)",
                  }}
                >
                  {m}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="cli-agent-harness" className="font-medium" style={{ color: "var(--ink-secondary)" }}>
              Agent Harness（可选）
            </label>
            <input
              id="cli-agent-harness"
              type="text"
              value={agentHarness}
              onChange={(e) => setAgentHarness(e.target.value)}
              placeholder="例如：Antigravity / Claude Code / Codex CLI"
              className="w-full rounded-xl px-3 py-1.5 text-xs outline-none"
              style={{ backgroundColor: "var(--bg-elevated)", color: "var(--ink-primary)" }}
            />
            <div className="flex flex-wrap gap-1.5">
              {["Antigravity", "Claude Code", "Codex CLI", "OpenClaw"].map((h) => (
                <button
                  key={h}
                  type="button"
                  onClick={() => setAgentHarness((prev) => (prev === h ? "" : h))}
                  className="interactive-btn rounded-full px-2 py-0.5 text-[10px]"
                  style={{
                    backgroundColor: agentHarness === h ? "var(--accent-soft)" : "var(--bg-elevated)",
                    color: agentHarness === h ? "var(--accent-strong)" : "var(--ink-muted)",
                  }}
                >
                  {h}
                </button>
              ))}
            </div>
          </div>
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
      </div>
    </div>
  );
};
