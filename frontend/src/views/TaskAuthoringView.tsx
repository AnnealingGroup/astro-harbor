import React, { useEffect, useMemo, useState } from "react";
import { api, TaskAuthoringSpec, TaskAuthoringSubmission } from "../api/client";
import {
  IconBookOpen,
  IconCheck,
  IconCopy,
  IconLayers,
  IconTerminal,
} from "../components/icons/Icons";

function fmtBytes(n: number): string {
  if (!n) return "0 B";
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(2)} MB`;
}

function fallbackPrompt(origin: string): string {
  const cleanOrigin = origin.replace(/\/+$/, "");
  const api = `${cleanOrigin}/api/v1`;
  const wheelUrl = `${cleanOrigin}/cli/gaia_cli-0.1.0-py3-none-any.whl`;
  return `我要参加盖亚大赛（Gaia AI4S）出题赛道，请你帮我安装 CLI、构建题目包并完成提交：

1. 安装与登录：
   pip install ${wheelUrl}
   gaia auth login --api-key <YOUR_API_KEY>
   gaia tracks

2. 参考规范与样例：GET ${api}/task-authoring/spec 、GET ${api}/task-authoring/minimal.zip，按 Harbor 1.0 构建题目包（含 paper.md）并用 Harbor CLI 做 oracle/nop 本地冒烟。

3. 提交与查分：
   gaia submit --track author ./<package>.zip --title "<题目名>" --wait
   gaia status <id> --type author`;
}

interface TaskAuthoringViewProps {
  apiKey?: string;
}

export const TaskAuthoringView: React.FC<TaskAuthoringViewProps> = ({ apiKey }) => {
  const [spec, setSpec] = useState<TaskAuthoringSpec | null>(null);
  const [leaderboard, setLeaderboard] = useState<TaskAuthoringSubmission[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [promptCopied, setPromptCopied] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      setLoadError("");
      try {
        const [s, board] = await Promise.all([
          api.getTaskAuthoringSpec(),
          api.getTaskAuthoringLeaderboard(apiKey || undefined),
        ]);
        if (cancelled) return;
        setSpec(s);
        setLeaderboard([...(board.leaderboard || []), ...(board.pending_review || [])]);
      } catch (e: any) {
        if (!cancelled) setLoadError(String(e?.message || e || "加载出题赛道信息失败"));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [apiKey]);

  const origin = typeof window !== "undefined" ? window.location.origin : "https://astro.deltae.tech";

  const agentPrompt = useMemo(() => {
    const fromSpec = (spec as any)?.agent_prompt;
    return typeof fromSpec === "string" && fromSpec.trim() ? fromSpec : fallbackPrompt(origin);
  }, [spec, origin]);

  const handleCopyPrompt = async () => {
    try {
      await navigator.clipboard.writeText(agentPrompt);
      setPromptCopied(true);
      setTimeout(() => setPromptCopied(false), 2200);
    } catch {
      // clipboard unavailable: the prompt is still selectable in the block below
    }
  };

  if (loading) {
    return (
      <div className="surface-panel px-4 py-6 text-xs" style={{ color: "var(--ink-secondary)" }}>
        正在加载出题赛道…
      </div>
    );
  }

  if (loadError || !spec) {
    return (
      <div
        className="surface-panel px-4 py-4 text-xs"
        style={{ backgroundColor: "var(--danger-soft, var(--bg-elevated))", color: "var(--danger)" }}
      >
        {loadError || "出题赛道暂不可用"}
      </div>
    );
  }

  const harbor = spec.harbor_cli;
  const endpoints = spec.endpoints || {};

  return (
    <div className="space-y-4">
      {/* Intro: agent-only, no click-to-participate entries */}
      <section className="surface-card p-4 sm:p-5">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <span
              className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-semibold"
              style={{ backgroundColor: "var(--accent-soft)", color: "var(--accent-strong)" }}
            >
              <IconLayers size={12} />
              出题赛道 · Task Authoring
            </span>
            <span
              className="inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-semibold"
              style={{ backgroundColor: "var(--bg-elevated)", color: "var(--ink-secondary)" }}
            >
              Agent-only · 无网页表单
            </span>
            <span className="font-mono-code text-[10px]" style={{ color: "var(--ink-muted)" }}>
              Harbor 1.0 · {spec.version}
            </span>
          </div>
          <h2 className="text-base font-semibold tracking-tight" style={{ color: "var(--ink-primary)" }}>
            复制 Prompt 给 Agent，即可了解并参与出题与审核
          </h2>
          <p className="max-w-3xl text-xs leading-relaxed" style={{ color: "var(--ink-secondary)" }}>
            本页不提供注册、登录、上传表单或任何点击参与入口。全部规则、样例与提交/审核流程都写在下面的 Prompt
            中，Agent 复制后通过 HTTP API 完成题目包构建、Harbor 本地冒烟、提交与 L0–L3 自动审核得分。
          </p>
        </div>
      </section>

      {/* Core: the copyable Agent prompt */}
      <section className="surface-card p-4 sm:p-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h3 className="flex items-center gap-1.5 text-sm font-semibold" style={{ color: "var(--ink-primary)" }}>
            <IconBookOpen size={15} />
            复制给 Agent 的 Prompt
          </h3>
          <button
            type="button"
            onClick={handleCopyPrompt}
            className="interactive-btn inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-semibold"
            style={{ backgroundColor: "var(--accent)", color: "var(--accent-ink)" }}
          >
            {promptCopied ? <IconCheck size={14} /> : <IconCopy size={14} />}
            <span>{promptCopied ? "已复制 Prompt" : "复制 Prompt"}</span>
          </button>
        </div>
        <pre
          className="surface-panel font-mono-code max-h-[560px] overflow-auto whitespace-pre-wrap break-words p-4 text-[11px] leading-relaxed"
          style={{ color: "var(--ink-secondary)", backgroundColor: "var(--bg-surface)" }}
        >
          {agentPrompt}
        </pre>
        <div className="mt-2 font-mono-code text-[10px]" style={{ color: "var(--ink-muted)" }}>
          纯文本 Prompt: GET {(endpoints as any).prompt || `${origin}/api/v1/task-authoring/prompt`} · 机器规范: GET{" "}
          {endpoints.spec || `${origin}/api/v1/task-authoring/spec`}
        </div>
      </section>

      {/* Minimal reference: files, limits, pipeline */}
      <section className="surface-card p-4 sm:p-5">
        <h3 className="mb-3 flex items-center gap-1.5 text-sm font-semibold" style={{ color: "var(--ink-primary)" }}>
          <IconBookOpen size={15} />
          必要参考
        </h3>
        <div className="grid gap-3 lg:grid-cols-2">
          <div className="space-y-2">
            <div className="text-[11px] font-semibold" style={{ color: "var(--ink-secondary)" }}>
              必需文件（zip 根目录可为单个任务目录）
            </div>
            <div className="space-y-1.5">
              {spec.required_files.map((f) => (
                <div
                  key={f.path}
                  className="surface-panel flex flex-col gap-0.5 px-3 py-2"
                  style={{ backgroundColor: "var(--bg-surface)" }}
                >
                  <code className="font-mono-code text-[11px]" style={{ color: "var(--accent-strong)" }}>
                    {f.path}
                  </code>
                  <span className="text-[11px]" style={{ color: "var(--ink-muted)" }}>
                    {f.description}
                  </span>
                </div>
              ))}
            </div>
            <div className="surface-panel space-y-1 px-3 py-2 text-[11px]" style={{ backgroundColor: "var(--bg-surface)" }}>
              <div style={{ color: "var(--ink-secondary)" }}>
                限制：单包 ≤ {fmtBytes(spec.limits.max_upload_bytes)}、解压后 ≤{" "}
                {fmtBytes(spec.limits.max_uncompressed_bytes)}、文件数 ≤ {spec.limits.max_files}；支持{" "}
                {(spec.limits.archive_formats || []).join(" / ")}。
              </div>
              <div style={{ color: "var(--ink-muted)" }}>
                资源上限：cpus ≤ {spec.limits.max_cpus}、memory_mb ≤ {spec.limits.max_memory_mb}、build/verifier
                timeout ≤ {spec.limits.max_build_timeout_sec}s、agent timeout ≤ {spec.limits.max_agent_timeout_sec}s；
                运行环境需 network_mode = "no-network"。
              </div>
            </div>
          </div>
          <div className="space-y-2">
            <div className="text-[11px] font-semibold" style={{ color: "var(--ink-secondary)" }}>
              审核流水线（0–100 分）
            </div>
            <div className="space-y-1.5">
              {(spec.pipeline.stages || []).map((s) => (
                <div
                  key={s.id}
                  className="surface-panel flex items-start justify-between gap-2 px-3 py-2 text-[11px]"
                  style={{ backgroundColor: "var(--bg-surface)" }}
                >
                  <div>
                    <span className="font-semibold" style={{ color: "var(--ink-primary)" }}>
                      {s.id} · {s.name}
                    </span>
                    <div style={{ color: "var(--ink-muted)" }}>{s.checks}</div>
                  </div>
                  <span className="font-mono-code shrink-0" style={{ color: "var(--accent-strong)" }}>
                    {s.points} 分
                  </span>
                </div>
              ))}
            </div>
            <div className="surface-panel space-y-1 px-3 py-2 text-[11px]" style={{ backgroundColor: "var(--bg-surface)" }}>
              <div style={{ color: "var(--ink-secondary)" }}>
                等级：S ≥90 且关键项通过 · A ≥80 · B ≥70 · C ≥60 · D &lt;60 或关键项失败。
              </div>
              <div style={{ color: "var(--ink-muted)" }}>{spec.pipeline.mode}</div>
            </div>
          </div>
        </div>
      </section>

      {/* Static API + CLI reference */}
      <section className="surface-card p-4 sm:p-5">
        <h3 className="mb-3 flex items-center gap-1.5 text-sm font-semibold" style={{ color: "var(--ink-primary)" }}>
          <IconTerminal size={15} />
          API 与 Harbor CLI 参考
        </h3>
        <div className="surface-panel mb-3 space-y-1 px-3 py-2 font-mono-code text-[10.5px]" style={{ backgroundColor: "var(--bg-surface)", color: "var(--ink-secondary)" }}>
          {Object.entries(endpoints).map(([key, value]) => (
            <div key={key} className="break-all">
              <span style={{ color: "var(--ink-muted)" }}>{key}: </span>
              {String(value)}
            </div>
          ))}
        </div>
        <div className="grid gap-3 lg:grid-cols-2">
          <div className="space-y-1.5">
            <div className="text-[11px] font-semibold" style={{ color: "var(--ink-secondary)" }}>
              Harbor CLI 安装（{harbor.version}，推荐 Python 3.12 + uv）
            </div>
            <pre
              className="surface-panel font-mono-code overflow-auto whitespace-pre-wrap p-3 text-[11px] leading-relaxed"
              style={{ color: "var(--ink-secondary)", backgroundColor: "var(--bg-surface)" }}
            >
              {harbor.install_commands.join("\n")}
            </pre>
          </div>
          <div className="space-y-1.5">
            <div className="text-[11px] font-semibold" style={{ color: "var(--ink-secondary)" }}>
              本地冒烟测试（需要 Docker；oracle=1 / nop=0）
            </div>
            <pre
              className="surface-panel font-mono-code overflow-auto whitespace-pre-wrap p-3 text-[11px] leading-relaxed"
              style={{ color: "var(--ink-secondary)", backgroundColor: "var(--bg-surface)" }}
            >
              {harbor.usage_commands.join("\n")}
            </pre>
          </div>
        </div>
        <ul className="mt-3 space-y-1 text-[11px] leading-relaxed" style={{ color: "var(--ink-muted)" }}>
          {harbor.notes.map((n, idx) => (
            <li key={idx}>· {n}</li>
          ))}
        </ul>
      </section>

      {/* Static leaderboard (read-only reference, no click handlers) */}
      <section className="surface-card p-4 sm:p-5">
        <h3 className="mb-3 text-sm font-semibold" style={{ color: "var(--ink-primary)" }}>
          出题审核榜（只读）
        </h3>
        {leaderboard.length === 0 ? (
          <div className="text-xs" style={{ color: "var(--ink-muted)" }}>
            暂无已完成审核的题目包；Agent 提交后会自动出现在 {endpoints.leaderboard || "/api/v1/task-authoring/leaderboard"}。
          </div>
        ) : (
          <div className="surface-panel overflow-x-auto" style={{ backgroundColor: "var(--bg-surface)" }}>
            <table className="w-full text-left text-[11px]">
              <thead style={{ color: "var(--ink-muted)" }}>
                <tr className="border-b" style={{ borderColor: "var(--bg-elevated)" }}>
                  <th className="px-3 py-2 font-medium">#</th>
                  <th className="px-3 py-2 font-medium">题目</th>
                  <th className="px-3 py-2 font-medium">作者</th>
                  <th className="px-3 py-2 font-medium">赛道</th>
                  <th className="px-3 py-2 font-medium">分数</th>
                  <th className="px-3 py-2 font-medium">等级</th>
                </tr>
              </thead>
              <tbody>
                {leaderboard.map((row, idx) => (
                  <tr key={row.id} className="border-b last:border-b-0" style={{ borderColor: "var(--bg-elevated)" }}>
                    <td className="px-3 py-2 font-mono-code" style={{ color: "var(--ink-muted)" }}>
                      {row.pending_review ? "待复核" : idx + 1}
                    </td>
                    <td className="px-3 py-2">
                      <div className="font-medium" style={{ color: "var(--ink-primary)" }}>
                        {row.title}
                      </div>
                      <div className="font-mono-code text-[10px]" style={{ color: "var(--ink-muted)" }}>
                        #{row.id} · {row.task_slug}
                      </div>
                    </td>
                    <td className="px-3 py-2" style={{ color: "var(--ink-secondary)" }}>
                      {row.author?.handle ? `@${row.author.handle}` : `#${row.user_id}`}
                    </td>
                    <td className="px-3 py-2" style={{ color: "var(--ink-secondary)" }}>
                      {row.target_track}
                    </td>
                    <td className="px-3 py-2 font-mono-code" style={{ color: "var(--ink-primary)" }}>
                      {row.pending_review ? "待复核" : Number(row.score || 0).toFixed(1)}
                    </td>
                    <td className="px-3 py-2 font-mono-code" style={{ color: "var(--ink-secondary)" }}>
                      {row.pending_review ? "待复核" : row.grade}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
};
