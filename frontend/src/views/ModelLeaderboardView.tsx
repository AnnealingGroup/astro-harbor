import React, { useEffect, useMemo, useState } from "react";
import {
  api,
  HarborTaskMeta,
  ModelBenchmarkEntry,
  ModelBenchmarkPayload,
  ModelEvalRunDetail,
  PublicUser,
} from "../api/client";
import {
  IconBolt,
  IconCheck,
  IconChevronDown,
  IconChevronUp,
  IconCopy,
  IconCpu,
  IconInfo,
  IconLayers,
  IconPlay,
  IconShieldCheck,
  IconTerminal,
  IconX,
} from "../components/icons/Icons";
import { CodeCopyButton } from "../components/ui/CodeCopyButton";

type GroupingMode = "pair" | "model" | "harness";
type MetricKey = "index_score" | "mean_score" | "trap_rejection_pct" | "pass_rate_pct";
type TopLimit = 12 | 20 | 9999;

const PROVIDER_META: Record<string, { label: string; color: string }> = {
  google: { label: "Google", color: "#818cf8" },
  openai: { label: "OpenAI", color: "#34d399" },
  anthropic: { label: "Anthropic", color: "#fb923c" },
  deepseek: { label: "DeepSeek", color: "#38bdf8" },
  qwen: { label: "Qwen", color: "#c084fc" },
  zhipu: { label: "Zhipu", color: "#f472b6" },
  reference: { label: "参考基线", color: "#2dd4bf" },
  other: { label: "Other", color: "#94a3b8" },
};

const METRIC_OPTIONS: { id: MetricKey; label: string; unit: string; shortLabel: string }[] = [
  { id: "index_score", label: "综合指数", unit: "", shortLabel: "指数" },
  { id: "mean_score", label: "过关均分", unit: "", shortLabel: "均分" },
  { id: "trap_rejection_pct", label: "陷阱拦截", unit: "%", shortLabel: "拦截" },
  { id: "pass_rate_pct", label: "通过率", unit: "%", shortLabel: "通过率" },
];

const TIER_COLORS: Record<string, string> = {
  T1: "#38bdf8",
  T2: "#818cf8",
  T3: "#34d399",
};

interface ModelLeaderboardViewProps {
  apiKey: string;
  user: PublicUser | null;
  onOpenAccount: () => void;
}

export const ModelLeaderboardView: React.FC<ModelLeaderboardViewProps> = ({
  apiKey,
  user,
  onOpenAccount,
}) => {
  const [payload, setPayload] = useState<ModelBenchmarkPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [grouping, setGrouping] = useState<GroupingMode>("pair");
  const [metric, setMetric] = useState<MetricKey>("index_score");
  const [limit, setLimit] = useState<TopLimit>(12);
  const [includeBaselines, setIncludeBaselines] = useState(true);
  const [methodologyOpen, setMethodologyOpen] = useState(false);

  // Slide-over Run Inspector state
  const [inspectedEntry, setInspectedEntry] = useState<ModelBenchmarkEntry | null>(null);
  const [inspectedRun, setInspectedRun] = useState<ModelEvalRunDetail | null>(null);
  const [runLoading, setRunLoading] = useState(false);

  // Evaluate My Model modal state
  const [evalModalOpen, setEvalModalOpen] = useState(false);
  const [evalTab, setEvalTab] = useState<"cli" | "upload">("cli");
  const [cliCopied, setCliCopied] = useState(false);
  const [uploadModel, setUploadModel] = useState("");
  const [uploadHarness, setUploadHarness] = useState("Antigravity");
  const [uploadTaskId, setUploadTaskId] = useState("t2-toi-vet-0001");
  const [uploadScore, setUploadScore] = useState("96.5");
  const [uploadWallSec, setUploadWallSec] = useState("4.2");
  const [uploadPassed, setUploadPassed] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [uploadNotice, setUploadNotice] = useState("");

  const fetchBoard = async (withBaselines = includeBaselines) => {
    setLoading(true);
    try {
      const res = await api.getModelBenchmark(withBaselines);
      setPayload(res);
    } catch {
      // ignore transient network errors
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchBoard(includeBaselines);
  }, [includeBaselines]);

  const rawEntries = useMemo(() => {
    if (!payload) return [];
    if (grouping === "model") return payload.by_model;
    if (grouping === "harness") return payload.by_harness;
    return payload.by_pair;
  }, [payload, grouping]);

  const sortedEntries = useMemo(() => {
    const copy = [...rawEntries];
    copy.sort((a, b) => {
      const va = Number(a[metric] ?? 0);
      const vb = Number(b[metric] ?? 0);
      if (vb !== va) return vb - va;
      if (b.index_score !== a.index_score) return b.index_score - a.index_score;
      return b.mean_score - a.mean_score;
    });
    return copy;
  }, [rawEntries, metric]);

  const visibleEntries = useMemo(() => {
    return limit >= 9999 ? sortedEntries : sortedEntries.slice(0, limit);
  }, [sortedEntries, limit]);

  const activeMetricMeta = METRIC_OPTIONS.find((m) => m.id === metric) || METRIC_OPTIONS[0];

  const openInspector = async (entry: ModelBenchmarkEntry, explicitRunId?: number | null) => {
    setInspectedEntry(entry);
    const targetRunId = explicitRunId ?? entry.best_run_id;
    if (!targetRunId) {
      setInspectedRun(null);
      return;
    }
    setRunLoading(true);
    try {
      const detail = await api.getModelEvalRun(targetRunId);
      setInspectedRun(detail);
    } catch {
      setInspectedRun(null);
    } finally {
      setRunLoading(false);
    }
  };

  const selectInspectedTask = async (runId: number | null) => {
    if (!runId) return;
    setRunLoading(true);
    try {
      const detail = await api.getModelEvalRun(runId);
      setInspectedRun(detail);
    } catch {
      // keep prior state
    } finally {
      setRunLoading(false);
    }
  };

  const cliEvalSnippet = `# 1. 使用 astro CLI 登录并在本地预检后带模型与 Harness 标记上榜
astro login --token ${apiKey || "<YOUR_API_KEY>"} --api-url ${typeof window !== "undefined" ? window.location.origin : "https://astro.deltae.tech"}/api/v1
astro submit --track gate_a --verdict ./work/verdict.json --script ./work/reproduce.py \\
  --model "Claude Opus 4" --harness "Claude Code"

# 2. 或直接上传标准化 6 题 Harbor 评测 JSON 报告
astro benchmark upload ./bench_report.json`;

  const handleCopyCli = async () => {
    await navigator.clipboard.writeText(cliEvalSnippet);
    setCliCopied(true);
    setTimeout(() => setCliCopied(false), 1800);
  };

  const handleUploadSubmit = async () => {
    if (!user) {
      setUploadNotice("请先登录账号后再上传评测结果");
      return;
    }
    if (!uploadModel.trim() || !uploadHarness.trim()) {
      setUploadNotice("请填写模型名称与 Agent Harness");
      return;
    }
    const scoreNum = Math.max(0, Math.min(100, Number(uploadScore) || 0));
    const wallNum = Math.max(0.1, Number(uploadWallSec) || 1.0);
    setUploading(true);
    setUploadNotice("");
    try {
      await api.uploadModelEvalRuns(
        {
          model_name: uploadModel.trim(),
          agent_harness: uploadHarness.trim(),
          eval_mode: "self_reported",
          runs: [
            {
              task_id: uploadTaskId,
              passed: uploadPassed,
              reward: Number((scoreNum / 100).toFixed(4)),
              score_100: scoreNum,
              wall_time_sec: wallNum,
            },
          ],
        },
        apiKey
      );
      setUploadNotice("已提交评测记录并刷新榜单");
      await fetchBoard(includeBaselines);
    } catch (e: any) {
      setUploadNotice(e.message || "上传失败");
    } finally {
      setUploading(false);
    }
  };

  // Chart geometry
  const chartRows = visibleEntries.slice(0, 12);
  const chartW = 860;
  const chartH = 270;
  const padL = 44;
  const padR = 24;
  const padT = 28;
  const padB = 78;
  const plotW = chartW - padL - padR;
  const plotH = chartH - padT - padB;
  const maxVal = 100;

  return (
    <div className="space-y-6">
      {/* Main Benchmark Card */}
      <section className="surface-card space-y-5 p-5 sm:p-6">
        {/* Header & Primary Action Row */}
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2.5">
              <span
                className="flex h-7 w-7 items-center justify-center rounded-xl"
                style={{ backgroundColor: "var(--accent-soft)", color: "var(--accent-strong)" }}
              >
                <IconCpu size={15} />
              </span>
              <h2 className="text-base font-semibold tracking-tight sm:text-lg">
                模型 × Agent Harness 能力评测榜
              </h2>
              <span
                className="rounded-full px-2.5 py-0.5 text-[11px] font-medium"
                style={{ backgroundColor: "var(--bg-surface)", color: "var(--ink-muted)" }}
              >
                Harbor v1.0 · {payload?.tasks_total ?? 6} 道断网容器题 · 点击柱体或行查看证据
              </span>
            </div>
            <p className="text-xs leading-relaxed" style={{ color: "var(--ink-secondary)" }}>
              联合评测基础大模型（Model）与智能体框架（Agent Harness）在 LAMOST 低信噪比过滤、Gaia DR4 NSS 公度性、邻星稀释排假及 20 星盲测沙箱中的真实物理推理能力。
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setMethodologyOpen((v) => !v)}
              className="interactive-btn inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-medium"
              style={{
                backgroundColor: methodologyOpen ? "var(--accent-soft)" : "var(--bg-surface)",
                color: methodologyOpen ? "var(--accent-strong)" : "var(--ink-secondary)",
              }}
            >
              <IconInfo size={14} />
              <span>口径说明</span>
            </button>
            <button
              type="button"
              onClick={() => setEvalModalOpen(true)}
              className="interactive-btn inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-xs font-medium"
              style={{ backgroundColor: "var(--accent)", color: "var(--accent-ink)" }}
            >
              <IconBolt size={14} />
              <span>评测我的模型</span>
            </button>
          </div>
        </div>

        {/* Collapsible Methodology Disclosure */}
        {methodologyOpen && (
          <div className="surface-panel space-y-2.5 p-4 text-xs leading-relaxed" style={{ color: "var(--ink-secondary)" }}>
            <div className="flex items-center justify-between">
              <span className="font-semibold" style={{ color: "var(--ink-primary)" }}>
                评测口径与防刷榜指标说明
              </span>
              <span className="font-mono-code text-[11px]" style={{ color: "var(--ink-muted)" }}>
                Suite: {payload?.suite_id || "astro-harbor-toi-rlvr-v1"}
              </span>
            </div>
            <div className="grid gap-3 md:grid-cols-3">
              <div>
                <div className="font-medium" style={{ color: "var(--ink-primary)" }}>
                  1. 覆盖率加权综合指数（Index）
                </div>
                <p className="mt-0.5 text-[11px]" style={{ color: "var(--ink-muted)" }}>
                  计算公式为{" "}
                  <span className="font-mono-code">sum_best / 6</span>（每道 Harbor 题取最优过关/最高分，再除以全部 6 题总数），防止仅靠 1 道简单题刷高均分。
                </p>
              </div>
              <div>
                <div className="font-medium" style={{ color: "var(--ink-primary)" }}>
                  2. 断网容器三层验证（Harbor v1.0）
                </div>
                <p className="mt-0.5 text-[11px]" style={{ color: "var(--ink-muted)" }}>
                  全程以 <span className="font-mono-code">--network none</span> 运行；评测前隔离{" "}
                  <span className="font-mono-code">/tests</span>，拦截空洞 JSON 与源码读取真值，Tier 3 额外检查 DuckDB/SQL 探针与物理自洽。
                </p>
              </div>
              <div>
                <div className="font-medium" style={{ color: "var(--ink-primary)" }}>
                  3. 样本偏差与基线标注
                </div>
                <p className="mt-0.5 text-[11px]" style={{ color: "var(--ink-muted)" }}>
                  带「参考基线」徽标为服务端 Harbor Docker 实跑确定性基线；仅 1 名贡献者提交的社区组合自动标注「仅 1 人」以提示样本偏差。
                </p>
              </div>
            </div>
          </div>
        )}

        {/* 3 Control Groups Row */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          {/* Grouping Switch */}
          <div className="inline-flex flex-wrap rounded-full p-1" style={{ backgroundColor: "var(--bg-surface)" }}>
            {[
              { id: "pair" as const, label: `模型 × Harness (${payload?.by_pair.length ?? 0})` },
              { id: "model" as const, label: `仅按模型 (${payload?.by_model.length ?? 0})` },
              { id: "harness" as const, label: `仅按 Harness (${payload?.by_harness.length ?? 0})` },
            ].map((item) => {
              const active = grouping === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setGrouping(item.id)}
                  className="interactive-btn rounded-full px-3 py-1.5 text-xs font-medium"
                  style={{
                    backgroundColor: active ? "var(--bg-elevated)" : "transparent",
                    color: active ? "var(--ink-primary)" : "var(--ink-secondary)",
                    boxShadow: active ? "var(--shadow-soft)" : "none",
                  }}
                >
                  {item.label}
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Metric & Sort Switch */}
            <div className="inline-flex flex-wrap rounded-full p-1" style={{ backgroundColor: "var(--bg-surface)" }}>
              {METRIC_OPTIONS.map((m) => {
                const active = metric === m.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setMetric(m.id)}
                    className="interactive-btn rounded-full px-3 py-1 text-xs font-medium"
                    style={{
                      backgroundColor: active ? "var(--accent-soft)" : "transparent",
                      color: active ? "var(--accent-strong)" : "var(--ink-secondary)",
                    }}
                  >
                    {m.label}
                  </button>
                );
              })}
            </div>

            {/* Limit Switch */}
            <div className="inline-flex rounded-full p-1" style={{ backgroundColor: "var(--bg-surface)" }}>
              {[
                { id: 12 as const, label: "前 12" },
                { id: 20 as const, label: "前 20" },
                { id: 9999 as const, label: "全部" },
              ].map((l) => {
                const active = limit === l.id;
                return (
                  <button
                    key={l.id}
                    type="button"
                    onClick={() => setLimit(l.id)}
                    className="interactive-btn rounded-full px-2.5 py-1 text-[11px] font-medium"
                    style={{
                      backgroundColor: active ? "var(--bg-elevated)" : "transparent",
                      color: active ? "var(--ink-primary)" : "var(--ink-muted)",
                    }}
                  >
                    {l.label}
                  </button>
                );
              })}
            </div>

            {/* Include Reference Baselines Toggle */}
            <button
              type="button"
              onClick={() => setIncludeBaselines((v) => !v)}
              className="interactive-btn inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[11px] font-medium"
              style={{
                backgroundColor: includeBaselines ? "var(--accent-soft)" : "var(--bg-surface)",
                color: includeBaselines ? "var(--accent-strong)" : "var(--ink-muted)",
              }}
            >
              <IconLayers size={13} />
              <span>参考基线</span>
            </button>
          </div>
        </div>

        {/* Visual Bar Chart Panel */}
        <div className="surface-panel space-y-3 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <div className="flex flex-wrap items-center gap-3">
              {(["google", "openai", "anthropic", "deepseek", "qwen", "zhipu", "reference"] as const).map((pkey) => (
                <span key={pkey} className="inline-flex items-center gap-1.5" style={{ color: "var(--ink-secondary)" }}>
                  <span className="h-2 w-2 rounded-full" style={{ backgroundColor: PROVIDER_META[pkey].color }} />
                  <span>{PROVIDER_META[pkey].label}</span>
                </span>
              ))}
            </div>
            <span className="font-mono-code rounded-full px-2.5 py-0.5" style={{ backgroundColor: "var(--bg-elevated)", color: "var(--ink-muted)" }}>
              显示 {chartRows.length}/{sortedEntries.length} · 指标：{activeMetricMeta.label}
            </span>
          </div>

          {loading ? (
            <div className="flex h-52 items-center justify-center text-xs" style={{ color: "var(--ink-muted)" }}>
              正在聚合模型与 Harness 评测数据...
            </div>
          ) : chartRows.length === 0 ? (
            <div className="flex h-44 flex-col items-center justify-center gap-2 text-xs" style={{ color: "var(--ink-muted)" }}>
              <span>当前筛选条件下暂无已标注模型的评测记录（可开启「参考基线」或点击「评测我的模型」上传）。</span>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <svg viewBox={`0 0 ${chartW} ${chartH}`} className="h-64 w-full min-w-[600px]">
                {/* Dashed Horizontal Gridlines */}
                {[0, 25, 50, 75, 100].map((tick) => {
                  const y = padT + plotH - (tick / maxVal) * plotH;
                  return (
                    <g key={tick}>
                      <line
                        x1={padL}
                        y1={y}
                        x2={chartW - padR}
                        y2={y}
                        stroke="rgba(148,163,184,0.16)"
                        strokeDasharray="3 4"
                      />
                      <text
                        x={padL - 8}
                        y={y + 3}
                        textAnchor="end"
                        fontSize="10"
                        fill="var(--ink-muted)"
                        className="font-mono-code"
                      >
                        {tick}
                      </text>
                    </g>
                  );
                })}

                {/* Bars */}
                {chartRows.map((row, idx) => {
                  const slotW = plotW / Math.max(chartRows.length, 1);
                  const barW = Math.min(44, Math.max(18, slotW * 0.56));
                  const cx = padL + idx * slotW + slotW / 2;
                  const val = Math.max(0, Math.min(100, Number(row[metric] ?? 0)));
                  const barH = Math.max(2, (val / maxVal) * plotH);
                  const y = padT + plotH - barH;
                  const color = (PROVIDER_META[row.provider] || PROVIDER_META.other).color;
                  const shortLabel = row.label.length > 20 ? `${row.label.slice(0, 19)}…` : row.label;

                  return (
                    <g
                      key={row.id}
                      onClick={() => openInspector(row)}
                      className="cursor-pointer transition-opacity hover:opacity-85"
                    >
                      <rect
                        x={cx - barW / 2}
                        y={y}
                        width={barW}
                        height={barH}
                        rx={5}
                        fill={color}
                        fillOpacity={row.is_reference_baseline ? 0.72 : 0.92}
                      />
                      <text
                        x={cx}
                        y={Math.max(14, y - 6)}
                        textAnchor="middle"
                        fontSize="10"
                        fontWeight="600"
                        fill="var(--ink-primary)"
                        className="font-mono-code"
                      >
                        {val.toFixed(metric === "pass_rate_pct" || metric === "trap_rejection_pct" ? 1 : 2)}
                        {activeMetricMeta.unit}
                      </text>
                      <text
                        x={cx}
                        y={padT + plotH + 14}
                        textAnchor="end"
                        fontSize="10"
                        fill="var(--ink-secondary)"
                        transform={`rotate(-26 ${cx} ${padT + plotH + 14})`}
                      >
                        {shortLabel}
                      </text>
                    </g>
                  );
                })}
              </svg>
            </div>
          )}
        </div>

        {/* Ranked Leaderboard Table */}
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs tabular-nums">
            <thead>
              <tr style={{ color: "var(--ink-muted)" }}>
                <th className="px-3 py-2.5 font-medium">#</th>
                <th className="px-3 py-2.5 font-medium">模型 / Agent Harness</th>
                <th className="px-3 py-2.5 font-medium">过关题数</th>
                <th
                  className="rounded-t-xl px-3 py-2.5 font-medium"
                  style={{ backgroundColor: metric === "index_score" ? "var(--accent-soft)" : "transparent", color: metric === "index_score" ? "var(--accent-strong)" : undefined }}
                >
                  综合指数
                </th>
                <th
                  className="rounded-t-xl px-3 py-2.5 font-medium"
                  style={{ backgroundColor: metric === "mean_score" ? "var(--accent-soft)" : "transparent", color: metric === "mean_score" ? "var(--accent-strong)" : undefined }}
                >
                  过关均分
                </th>
                <th
                  className="rounded-t-xl px-3 py-2.5 font-medium"
                  style={{ backgroundColor: metric === "trap_rejection_pct" ? "var(--accent-soft)" : "transparent", color: metric === "trap_rejection_pct" ? "var(--accent-strong)" : undefined }}
                >
                  陷阱拦截
                </th>
                <th
                  className="rounded-t-xl px-3 py-2.5 font-medium"
                  style={{ backgroundColor: metric === "pass_rate_pct" ? "var(--accent-soft)" : "transparent", color: metric === "pass_rate_pct" ? "var(--accent-strong)" : undefined }}
                >
                  通过率
                </th>
                <th className="px-3 py-2.5 font-medium">T1 / T2 / T3 能力分布</th>
                <th className="px-3 py-2.5 font-medium text-right">人数</th>
                <th className="px-3 py-2.5 font-medium text-right">通过 / 总提交</th>
              </tr>
            </thead>
            <tbody>
              {visibleEntries.map((row, idx) => {
                const pmeta = PROVIDER_META[row.provider] || PROVIDER_META.other;
                const t1 = Number(row.tier_scores?.T1 ?? 0);
                const t2 = Number(row.tier_scores?.T2 ?? 0);
                const t3 = Number(row.tier_scores?.T3 ?? 0);
                const tSum = Math.max(t1 + t2 + t3, 1);

                return (
                  <tr
                    key={row.id}
                    onClick={() => openInspector(row)}
                    className="cursor-pointer transition-colors hover:bg-white/[0.03]"
                    style={{ borderTop: "1px solid rgba(148,163,184,0.10)" }}
                  >
                    <td className="px-3 py-3 font-mono-code font-semibold" style={{ color: idx === 0 ? "var(--warn)" : "var(--ink-muted)" }}>
                      #{idx + 1}
                    </td>

                    <td className="px-3 py-3">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: pmeta.color }} />
                        <span className="font-semibold" style={{ color: "var(--ink-primary)" }}>
                          {grouping === "harness" ? row.harness : row.model}
                        </span>

                        {grouping === "pair" && (
                          <span
                            className="rounded-full px-2 py-0.5 text-[11px]"
                            style={{ backgroundColor: "var(--bg-surface)", color: "var(--info)" }}
                          >
                            {row.harness}
                          </span>
                        )}

                        {grouping === "model" &&
                          row.harnesses.slice(0, 3).map((h) => (
                            <span
                              key={h}
                              className="rounded-full px-2 py-0.5 text-[11px]"
                              style={{ backgroundColor: "var(--bg-surface)", color: "var(--info)" }}
                            >
                              {h}
                            </span>
                          ))}

                        {grouping === "harness" &&
                          row.models.slice(0, 3).map((m) => (
                            <span
                              key={m}
                              className="rounded-full px-2 py-0.5 text-[11px]"
                              style={{ backgroundColor: "var(--bg-surface)", color: "var(--ink-secondary)" }}
                            >
                              {m}
                            </span>
                          ))}

                        {row.is_reference_baseline && (
                          <span
                            className="rounded-full px-2 py-0.5 text-[10px] font-medium"
                            style={{ backgroundColor: "var(--bg-elevated)", color: "var(--info)" }}
                          >
                            参考基线
                          </span>
                        )}

                        {!row.is_reference_baseline && row.distinct_authors === 1 && (
                          <span
                            className="rounded-full px-2 py-0.5 text-[10px] font-medium"
                            style={{ backgroundColor: "var(--warn-soft)", color: "var(--warn)" }}
                          >
                            仅 1 人
                          </span>
                        )}
                      </div>
                    </td>

                    <td className="px-3 py-3">
                      <span
                        className="font-mono-code rounded-full px-2.5 py-0.5 text-[11px] font-medium"
                        style={{ backgroundColor: "var(--accent-soft)", color: "var(--accent-strong)" }}
                      >
                        {row.tasks_solved}/{row.tasks_total}
                      </span>
                    </td>

                    <td
                      className="font-mono-code px-3 py-3 font-semibold"
                      style={{
                        backgroundColor: metric === "index_score" ? "rgba(129,140,248,0.08)" : "transparent",
                        color: metric === "index_score" ? "var(--accent-strong)" : "var(--ink-primary)",
                      }}
                    >
                      {row.index_score.toFixed(2)}
                    </td>

                    <td
                      className="font-mono-code px-3 py-3"
                      style={{
                        backgroundColor: metric === "mean_score" ? "rgba(129,140,248,0.08)" : "transparent",
                        color: metric === "mean_score" ? "var(--accent-strong)" : "var(--ink-secondary)",
                      }}
                    >
                      {row.mean_score.toFixed(2)}
                    </td>

                    <td
                      className="font-mono-code px-3 py-3"
                      style={{
                        backgroundColor: metric === "trap_rejection_pct" ? "rgba(129,140,248,0.08)" : "transparent",
                        color: metric === "trap_rejection_pct" ? "var(--accent-strong)" : "var(--ink-secondary)",
                      }}
                    >
                      {row.trap_rejection_pct.toFixed(1)}%
                    </td>

                    <td
                      className="font-mono-code px-3 py-3"
                      style={{
                        backgroundColor: metric === "pass_rate_pct" ? "rgba(129,140,248,0.08)" : "transparent",
                        color: metric === "pass_rate_pct" ? "var(--accent-strong)" : "var(--ink-secondary)",
                      }}
                    >
                      {row.pass_rate_pct.toFixed(1)}%
                    </td>

                    {/* In-cell Tier Breakdown Proportional Color Bar */}
                    <td className="px-3 py-3">
                      <div className="w-36 space-y-1">
                        <div className="flex h-2 w-full overflow-hidden rounded-full" style={{ backgroundColor: "var(--bg-elevated)" }}>
                          <div style={{ width: `${(t1 / tSum) * 100}%`, backgroundColor: TIER_COLORS.T1 }} />
                          <div style={{ width: `${(t2 / tSum) * 100}%`, backgroundColor: TIER_COLORS.T2 }} />
                          <div style={{ width: `${(t3 / tSum) * 100}%`, backgroundColor: TIER_COLORS.T3 }} />
                        </div>
                        <div className="font-mono-code flex justify-between text-[10px]" style={{ color: "var(--ink-muted)" }}>
                          <span>T1:{t1.toFixed(0)}</span>
                          <span>T2:{t2.toFixed(0)}</span>
                          <span>T3:{t3.toFixed(0)}</span>
                        </div>
                      </div>
                    </td>

                    <td className="font-mono-code px-3 py-3 text-right" style={{ color: "var(--ink-secondary)" }}>
                      {row.distinct_authors}
                    </td>

                    <td className="font-mono-code px-3 py-3 text-right" style={{ color: "var(--ink-secondary)" }}>
                      {row.passed_runs}/{row.total_runs}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* Footer Expand & Honest Telemetry Footnote */}
        <div className="flex flex-col gap-3 pt-1 sm:flex-row sm:items-center sm:justify-between">
          <div className="text-[11px] leading-relaxed" style={{ color: "var(--ink-muted)" }}>
            纳入{" "}
            <span className="font-mono-code font-medium" style={{ color: "var(--ink-secondary)" }}>
              {payload?.labeled_runs ?? 0}
            </span>{" "}
            次带模型/Harness 标注评测（历史总提交 {payload?.total_runs ?? 0} 次，未标注{" "}
            {payload?.unlabeled_runs ?? 0} 次未计入）。含提示词工程与重试预算差异，实测前请点击任意行查看单题沙箱凭证。
          </div>

          {sortedEntries.length > 12 && (
            <button
              type="button"
              onClick={() => setLimit((prev) => (prev >= 9999 ? 12 : 9999))}
              className="interactive-btn inline-flex shrink-0 items-center gap-1 rounded-full px-3.5 py-1.5 text-xs font-medium"
              style={{ backgroundColor: "var(--bg-surface)", color: "var(--ink-secondary)" }}
            >
              {limit >= 9999 ? (
                <>
                  <IconChevronUp size={14} />
                  <span>收起</span>
                </>
              ) : (
                <>
                  <IconChevronDown size={14} />
                  <span>展开全部 {sortedEntries.length} 项</span>
                </>
              )}
            </button>
          )}
        </div>
      </section>

      {/* Slide-over Benchmark Run Inspector Drawer */}
      {inspectedEntry && (
        <div
          className="fixed inset-0 z-50 flex justify-end backdrop-blur-sm"
          style={{ backgroundColor: "oklch(0 0 0 / 0.48)" }}
          onClick={() => setInspectedEntry(null)}
        >
          <aside
            className="surface-float h-full w-full max-w-2xl space-y-5 overflow-y-auto rounded-l-3xl rounded-r-none p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className="h-2.5 w-2.5 rounded-full"
                    style={{ backgroundColor: (PROVIDER_META[inspectedEntry.provider] || PROVIDER_META.other).color }}
                  />
                  <h3 className="text-base font-semibold">{inspectedEntry.label}</h3>
                  {inspectedEntry.is_reference_baseline && (
                    <span
                      className="rounded-full px-2 py-0.5 text-[10px] font-medium"
                      style={{ backgroundColor: "var(--bg-elevated)", color: "var(--info)" }}
                    >
                      参考基线
                    </span>
                  )}
                </div>
                <p className="font-mono-code text-xs" style={{ color: "var(--ink-muted)" }}>
                  综合指数 {inspectedEntry.index_score.toFixed(2)} · 过关 {inspectedEntry.tasks_solved}/
                  {inspectedEntry.tasks_total} · 通过率 {inspectedEntry.pass_rate_pct.toFixed(1)}% · 平均耗时{" "}
                  {inspectedEntry.avg_wall_sec.toFixed(2)}s
                </p>
              </div>
              <button
                type="button"
                aria-label="关闭评测抽屉"
                onClick={() => setInspectedEntry(null)}
                className="interactive-btn flex h-8 w-8 items-center justify-center rounded-full"
                style={{ backgroundColor: "var(--bg-surface)", color: "var(--ink-secondary)" }}
              >
                <IconX size={15} />
              </button>
            </div>

            {/* 6-Task Harbor Breakdown Selector */}
            <div className="space-y-2">
              <div className="text-xs font-semibold" style={{ color: "var(--ink-secondary)" }}>
                Harbor v1.0 单题得分切片（点击题目切换详情）
              </div>
              <div className="grid gap-2 sm:grid-cols-2">
                {inspectedEntry.task_breakdown.map((tb) => {
                  const selected = inspectedRun?.task_id === tb.task_id;
                  return (
                    <button
                      key={tb.task_id}
                      type="button"
                      disabled={!tb.best_run_id}
                      onClick={() => selectInspectedTask(tb.best_run_id)}
                      className="interactive-btn surface-panel flex flex-col gap-1 p-3 text-left text-xs disabled:opacity-60"
                      style={{
                        backgroundColor: selected ? "var(--accent-soft)" : undefined,
                        boxShadow: selected ? "var(--shadow-soft)" : undefined,
                      }}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono-code font-semibold" style={{ color: TIER_COLORS[tb.tier] || "var(--ink-primary)" }}>
                          {tb.tier} · {tb.task_id}
                        </span>
                        <span
                          className="font-mono-code rounded-full px-2 py-0.5 text-[10px] font-semibold"
                          style={{
                            backgroundColor: tb.passed ? "rgba(52,211,153,0.16)" : "rgba(248,113,113,0.16)",
                            color: tb.passed ? "#34d399" : "#f87171",
                          }}
                        >
                          {tb.attempts > 0 ? `${tb.best_score.toFixed(1)} 分` : "未测"}
                        </span>
                      </div>
                      <div className="line-clamp-1 text-[11px]" style={{ color: "var(--ink-secondary)" }}>
                        {tb.title}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Selected Run Evidence */}
            <div className="surface-panel space-y-3 p-4 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold">
                  沙箱校验凭证 {inspectedRun ? `(#${inspectedRun.id} · ${inspectedRun.task_id})` : ""}
                </span>
                {inspectedRun && (
                  <span
                    className="font-mono-code rounded-full px-2.5 py-0.5 text-[11px]"
                    style={{ backgroundColor: "var(--bg-elevated)", color: "var(--info)" }}
                  >
                    {inspectedRun.eval_mode} · {inspectedRun.wall_time_sec.toFixed(2)}s
                  </span>
                )}
              </div>

              {runLoading ? (
                <div className="py-6 text-center" style={{ color: "var(--ink-muted)" }}>
                  正在载入沙箱 reward.json 与脚本摘要...
                </div>
              ) : inspectedRun ? (
                <div className="space-y-3">
                  <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                    <div className="rounded-xl p-2.5" style={{ backgroundColor: "var(--bg-elevated)" }}>
                      <div className="text-[10px]" style={{ color: "var(--ink-muted)" }}>得分</div>
                      <div className="font-mono-code mt-0.5 text-sm font-semibold">{inspectedRun.score_100.toFixed(2)}</div>
                    </div>
                    <div className="rounded-xl p-2.5" style={{ backgroundColor: "var(--bg-elevated)" }}>
                      <div className="text-[10px]" style={{ color: "var(--ink-muted)" }}>状态</div>
                      <div className="font-mono-code mt-0.5 text-sm font-semibold" style={{ color: inspectedRun.passed ? "#34d399" : "#f87171" }}>
                        {inspectedRun.passed ? "PASS" : "FAIL"}
                      </div>
                    </div>
                    <div className="rounded-xl p-2.5" style={{ backgroundColor: "var(--bg-elevated)" }}>
                      <div className="text-[10px]" style={{ color: "var(--ink-muted)" }}>分类 F1</div>
                      <div className="font-mono-code mt-0.5 text-sm font-semibold">
                        {inspectedRun.l1_class_f1 != null ? `${(inspectedRun.l1_class_f1 * 100).toFixed(1)}%` : "—"}
                      </div>
                    </div>
                    <div className="rounded-xl p-2.5" style={{ backgroundColor: "var(--bg-elevated)" }}>
                      <div className="text-[10px]" style={{ color: "var(--ink-muted)" }}>RV MAE</div>
                      <div className="font-mono-code mt-0.5 text-sm font-semibold">
                        {inspectedRun.l1_rv_amp_mae_kms != null ? `${inspectedRun.l1_rv_amp_mae_kms.toFixed(2)} km/s` : "—"}
                      </div>
                    </div>
                  </div>

                  <div>
                    <div className="mb-1 text-[11px] font-medium" style={{ color: "var(--ink-muted)" }}>
                      Verifier reward.json 输出
                    </div>
                    <div className="relative">
                      <pre
                        className="font-mono-code max-h-48 overflow-auto rounded-xl p-3 pr-11 text-[11px]"
                        style={{ backgroundColor: "var(--bg-elevated)", color: "var(--ink-secondary)" }}
                      >
                        {JSON.stringify(inspectedRun.reward_detail, null, 2)}
                      </pre>
                      <div className="absolute right-2 top-2 z-10">
                        <CodeCopyButton text={JSON.stringify(inspectedRun.reward_detail, null, 2)} />
                      </div>
                    </div>
                  </div>

                  {inspectedRun.script_snippet && (
                    <div>
                      <div className="mb-1 text-[11px] font-medium" style={{ color: "var(--ink-muted)" }}>
                        求解脚本摘要
                      </div>
                      <div className="relative">
                        <pre
                          className="font-mono-code max-h-48 overflow-auto rounded-xl p-3 pr-11 text-[11px]"
                          style={{ backgroundColor: "var(--bg-elevated)", color: "var(--ink-secondary)" }}
                        >
                          {inspectedRun.script_snippet}
                        </pre>
                        <div className="absolute right-2 top-2 z-10">
                          <CodeCopyButton text={inspectedRun.script_snippet} />
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                <div className="py-4" style={{ color: "var(--ink-muted)" }}>
                  暂无可查看的单次运行明细。
                </div>
              )}
            </div>
          </aside>
        </div>
      )}

      {/* Evaluate My Model Modal */}
      {evalModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 backdrop-blur-md"
          style={{ backgroundColor: "oklch(0 0 0 / 0.52)" }}
          onClick={() => setEvalModalOpen(false)}
        >
          <div
            className="surface-float max-h-[90vh] w-full max-w-2xl space-y-4 overflow-y-auto p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-semibold">评测模型与 Agent Harness 并上榜</h3>
                <p className="text-xs" style={{ color: "var(--ink-secondary)" }}>
                  可通过 astro CLI 附带模型与 Harness 标记提交或上传评测报告，也可在此直接提交单题评测结果。
                </p>
              </div>
              <button
                type="button"
                aria-label="关闭评测弹窗"
                onClick={() => setEvalModalOpen(false)}
                className="interactive-btn flex h-8 w-8 items-center justify-center rounded-full"
                style={{ backgroundColor: "var(--bg-surface)", color: "var(--ink-secondary)" }}
              >
                <IconX size={15} />
              </button>
            </div>

            <div className="flex items-center justify-between gap-3">
              <div className="inline-flex rounded-full p-1" style={{ backgroundColor: "var(--bg-surface)" }}>
                <button
                  type="button"
                  onClick={() => setEvalTab("cli")}
                  className="interactive-btn inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-medium"
                  style={{
                    backgroundColor: evalTab === "cli" ? "var(--bg-elevated)" : "transparent",
                    color: evalTab === "cli" ? "var(--ink-primary)" : "var(--ink-secondary)",
                  }}
                >
                  <IconTerminal size={13} />
                  <span>Harbor Docker 命令行评测</span>
                </button>
                <button
                  type="button"
                  onClick={() => setEvalTab("upload")}
                  className="interactive-btn inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-medium"
                  style={{
                    backgroundColor: evalTab === "upload" ? "var(--bg-elevated)" : "transparent",
                    color: evalTab === "upload" ? "var(--ink-primary)" : "var(--ink-secondary)",
                  }}
                >
                  <IconShieldCheck size={13} />
                  <span>快速提交单题评测记录</span>
                </button>
              </div>

              {!user && (
                <button
                  type="button"
                  onClick={() => {
                    setEvalModalOpen(false);
                    onOpenAccount();
                  }}
                  className="interactive-btn rounded-full px-3 py-1 text-xs font-medium"
                  style={{ backgroundColor: "var(--accent-soft)", color: "var(--accent-strong)" }}
                >
                  登录 / 获取 Key
                </button>
              )}
            </div>

            {evalTab === "cli" ? (
              <div className="surface-panel space-y-3 p-4 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-semibold">运行 6 题全量 Docker 评测并自动上传</span>
                  <button
                    type="button"
                    onClick={handleCopyCli}
                    className="interactive-btn inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-medium"
                    style={{ backgroundColor: "var(--accent)", color: "var(--accent-ink)" }}
                  >
                    {cliCopied ? <IconCheck size={13} /> : <IconCopy size={13} />}
                    <span>{cliCopied ? "已复制命令" : "复制命令"}</span>
                  </button>
                </div>
                <pre
                  className="font-mono-code overflow-x-auto rounded-xl p-3 text-[11px] leading-relaxed"
                  style={{ backgroundColor: "var(--bg-elevated)", color: "var(--ink-primary)" }}
                >
                  {cliEvalSnippet}
                </pre>
                <p className="text-[11px]" style={{ color: "var(--ink-muted)" }}>
                  说明：也可在提交 Gate A 算法时填写「模型名称」与「Agent Harness」，验证通过后将自动同步计入 T3 盲测能力维。
                </p>
              </div>
            ) : (
              <div className="surface-panel space-y-3 p-4 text-xs">
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <label htmlFor="eval-model-input" className="font-medium" style={{ color: "var(--ink-secondary)" }}>
                      模型名称
                    </label>
                    <input
                      id="eval-model-input"
                      type="text"
                      value={uploadModel}
                      onChange={(e) => setUploadModel(e.target.value)}
                      placeholder="例如：Claude Opus 4 / DeepSeek-R1"
                      className="w-full rounded-xl px-3 py-2 text-xs outline-none"
                      style={{ backgroundColor: "var(--bg-elevated)", color: "var(--ink-primary)" }}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label htmlFor="eval-harness-input" className="font-medium" style={{ color: "var(--ink-secondary)" }}>
                      Agent Harness
                    </label>
                    <input
                      id="eval-harness-input"
                      type="text"
                      value={uploadHarness}
                      onChange={(e) => setUploadHarness(e.target.value)}
                      placeholder="例如：Antigravity / Codex CLI"
                      className="w-full rounded-xl px-3 py-2 text-xs outline-none"
                      style={{ backgroundColor: "var(--bg-elevated)", color: "var(--ink-primary)" }}
                    />
                  </div>
                </div>

                {/* Custom Task Pill Selector (No native <select>) */}
                <div className="space-y-1.5">
                  <div className="font-medium" style={{ color: "var(--ink-secondary)" }}>
                    选择 Harbor 任务
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {(payload?.task_catalog || []).map((t: HarborTaskMeta) => {
                      const active = uploadTaskId === t.task_id;
                      return (
                        <button
                          key={t.task_id}
                          type="button"
                          onClick={() => setUploadTaskId(t.task_id)}
                          className="interactive-btn font-mono-code rounded-full px-2.5 py-1 text-[11px]"
                          style={{
                            backgroundColor: active ? "var(--accent-soft)" : "var(--bg-elevated)",
                            color: active ? "var(--accent-strong)" : "var(--ink-secondary)",
                          }}
                        >
                          {t.tier} · {t.task_id}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="grid gap-3 sm:grid-cols-3">
                  <div className="space-y-1">
                    <label htmlFor="eval-score-input" className="font-medium" style={{ color: "var(--ink-secondary)" }}>
                      得分 (0–100)
                    </label>
                    <input
                      id="eval-score-input"
                      type="number"
                      min={0}
                      max={100}
                      step="0.1"
                      value={uploadScore}
                      onChange={(e) => setUploadScore(e.target.value)}
                      className="font-mono-code w-full rounded-xl px-3 py-1.5 text-xs outline-none"
                      style={{ backgroundColor: "var(--bg-elevated)", color: "var(--ink-primary)" }}
                    />
                  </div>
                  <div className="space-y-1">
                    <label htmlFor="eval-wall-input" className="font-medium" style={{ color: "var(--ink-secondary)" }}>
                      耗时 (秒)
                    </label>
                    <input
                      id="eval-wall-input"
                      type="number"
                      min={0.1}
                      step="0.1"
                      value={uploadWallSec}
                      onChange={(e) => setUploadWallSec(e.target.value)}
                      className="font-mono-code w-full rounded-xl px-3 py-1.5 text-xs outline-none"
                      style={{ backgroundColor: "var(--bg-elevated)", color: "var(--ink-primary)" }}
                    />
                  </div>
                  <div className="space-y-1">
                    <div className="font-medium" style={{ color: "var(--ink-secondary)" }}>判定结果</div>
                    <div className="inline-flex rounded-full p-1" style={{ backgroundColor: "var(--bg-elevated)" }}>
                      {[
                        { val: true, label: "通过 PASS" },
                        { val: false, label: "未过 FAIL" },
                      ].map((opt) => (
                        <button
                          key={String(opt.val)}
                          type="button"
                          onClick={() => setUploadPassed(opt.val)}
                          className="interactive-btn rounded-full px-2.5 py-1 text-[11px]"
                          style={{
                            backgroundColor: uploadPassed === opt.val ? "var(--accent-soft)" : "transparent",
                            color: uploadPassed === opt.val ? "var(--accent-strong)" : "var(--ink-muted)",
                          }}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {uploadNotice && (
                  <div className="text-xs font-medium" style={{ color: "var(--info)" }}>
                    {uploadNotice}
                  </div>
                )}

                <div className="flex justify-end">
                  <button
                    type="button"
                    disabled={uploading}
                    onClick={handleUploadSubmit}
                    className="interactive-btn inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-semibold"
                    style={{ backgroundColor: "var(--accent)", color: "var(--accent-ink)" }}
                  >
                    <IconPlay size={13} />
                    <span>{uploading ? "正在上传..." : "写入评测排行榜"}</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
