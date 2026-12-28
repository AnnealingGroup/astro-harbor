import React, { useEffect, useMemo, useRef, useState } from "react";
import { api, BenchV3Track, GateABoardEntry, GateASubmissionRow, LeaderboardPayload } from "../api/client";
import { IconBolt, IconShieldCheck, IconTrophy } from "../components/icons/Icons";
import { FrontierChart } from "../components/charts/FrontierChart";
import type { FrontierSeries } from "../components/charts/FrontierChart";
import { PillarBars } from "../components/charts/PillarBars";
import type { PillarDef } from "../components/charts/PillarBars";

const ROLE_LABEL: Record<string, string> = {
  DISCOVERER: "主发现提交",
  CROSS_VERIFIER: "跨队复核",
  SKEPTIC_HUNTER: "猎假反证",
  PHYSICAL_CONFIRMATION: "兴隆实拍结算",
};

type SortKey = "score_100" | "l1_class_f1" | "l1_trap_rejection_rate" | "l1_rv_amp_mae_kms" | "duration_sec";
type TrustFilter = "all" | "Trace-Attested" | "Verified-Container" | "CLI-Inferred";

function TrustChip({ tier, traceScore }: { tier?: string; traceScore?: number }) {
  const t = tier || "CLI-Inferred";
  let bg = "var(--bg-elevated)";
  let color = "var(--ink-muted)";
  let shortLabel = t;

  if (t === "Verified-Container") {
    bg = "var(--info-soft, var(--accent-soft))";
    color = "var(--info)";
    shortLabel = "Container";
  } else if (t === "Trace-Attested") {
    bg = "var(--accent-soft)";
    color = "var(--accent-strong)";
    shortLabel = traceScore ? `Trace ${traceScore}` : "Trace";
  } else if (t === "CLI-Inferred") {
    shortLabel = "CLI";
  } else if (t.includes("Dedup")) {
    shortLabel = "Dedup";
  }

  return (
    <span
      title={`${t}${typeof traceScore === "number" ? ` (COI trace_score=${traceScore}/100)` : ""}`}
      className="inline-flex items-center rounded px-1.5 py-0.5 font-mono-code text-[10px] font-medium leading-none whitespace-nowrap"
      style={{ background: bg, color }}
    >
      {shortLabel}
    </span>
  );
}

function EvalStateChip({ state }: { state: string }) {
  let color = "var(--ink-muted)";
  let bg = "var(--bg-elevated)";
  if (state === "SCORED" || state === "VERIFIED") {
    color = "var(--info)";
    bg = "var(--info-soft, var(--bg-elevated))";
  } else if (state === "ZEROED" || state === "EVAL_FAILED" || state === "FAILED") {
    color = "var(--warn)";
    bg = "var(--warn-soft, var(--bg-elevated))";
  }
  return (
    <span
      className="inline-flex items-center rounded px-1.5 py-0.5 font-mono-code text-[10px] font-medium leading-none"
      style={{ color, background: bg }}
    >
      {state}
    </span>
  );
}

function fmt2(n: number) {
  return Number(n || 0).toFixed(2);
}

function fmtTime(iso: string) {
  const d = new Date(iso);
  return `${d.getHours().toString().padStart(2, "0")}:${d.getMinutes().toString().padStart(2, "0")}:${d.getSeconds().toString().padStart(2, "0")}`;
}


function BenchV3TrackCard({
  track,
  compact,
  onOpenSubmit,
}: {
  track: BenchV3Track;
  compact: boolean;
  onOpenSubmit?: () => void;
}) {
  const board = track.leaderboard || [];
  const recent = (track.submissions || []).slice(0, compact ? 6 : 30);
  return (
    <section className="surface-card overflow-hidden">
      <div
        className="flex flex-col gap-2 border-b px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
        style={{ borderColor: "var(--bg-elevated)" }}
      >
        <div className="flex flex-wrap items-center gap-2">
          <IconTrophy size={15} style={{ color: "var(--warn)" }} />
          <h2 className="text-sm font-semibold tracking-tight" style={{ color: "var(--ink-primary)" }}>
            {track.label} · {track.title}
          </h2>
          <span
            className="inline-flex items-center rounded px-1.5 py-0.5 font-mono-code text-[10px]"
            style={{ background: "var(--bg-elevated)", color: "var(--ink-secondary)" }}
          >
            {track.competition} · top_k={track.top_k} · {track.physics_key}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-mono-code text-[11px]" style={{ color: "var(--ink-muted)" }}>
            {track.scored_submissions}/{track.total_submissions} scored
            {typeof track.best_score_100 === "number" ? ` · best ${track.best_score_100.toFixed(2)}` : ""}
          </span>
          {onOpenSubmit && (
            <button
              type="button"
              onClick={onOpenSubmit}
              className="interactive-btn inline-flex items-center gap-1 rounded px-2.5 py-1 text-[11px] font-semibold"
              style={{ backgroundColor: "var(--accent)", color: "var(--accent-ink)" }}
            >
              <IconBolt size={12} />
              <span>提交 predict.py</span>
            </button>
          )}
        </div>
      </div>
      {board.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-[12px] tabular-nums">
            <thead>
              <tr
                className="border-b text-[10.5px] font-semibold uppercase tracking-wider"
                style={{
                  borderColor: "var(--bg-elevated)",
                  color: "var(--ink-muted)",
                  backgroundColor: "var(--bg-surface)",
                }}
              >
                <th className="w-9 px-3 py-2 text-center">#</th>
                <th className="px-2.5 py-2">Contestant</th>
                <th className="px-2.5 py-2">Score</th>
                <th className="px-2.5 py-2 text-right">Initial → Final</th>
                <th className="px-2.5 py-2 text-right">Δ</th>
                <th className="px-2.5 py-2 text-right">Hours</th>
                <th className="px-2.5 py-2">Model / Harness</th>
                <th className="px-2.5 py-2 text-right">Latency</th>
              </tr>
            </thead>
            <tbody>
              {board.map((row, idx) => (
                <tr key={`${track.track_id}-${row.user_id}-${row.submission_id}`} className="border-b" style={{ borderColor: "var(--bg-elevated)" }}>
                  <td className="px-3 py-2 text-center font-mono-code text-[11px]" style={{ color: idx === 0 ? "var(--warn)" : "var(--ink-muted)" }}>
                    {idx + 1}
                  </td>
                  <td className="px-2.5 py-2">
                    <span className="font-medium" style={{ color: "var(--ink-primary)" }}>{row.display_name}</span>
                    <span className="ml-1.5 font-mono-code text-[10px]" style={{ color: "var(--ink-muted)" }}>#{row.submission_id}</span>
                  </td>
                  <td className="px-2.5 py-2 font-mono-code font-semibold" style={{ color: idx === 0 ? "var(--warn)" : "var(--ink-primary)" }}>
                    {row.score_100.toFixed(2)}
                  </td>
                  <td className="px-2.5 py-2 text-right font-mono-code text-[11px]" style={{ color: "var(--ink-secondary)" }}>
                    {(Number(row.initial_reward || 0) * 100).toFixed(2)} → {(Number(row.final_reward || 0) * 100).toFixed(2)}
                  </td>
                  <td className="px-2.5 py-2 text-right font-mono-code text-[11px]" style={{ color: Number(row.delta || 0) >= 0 ? "var(--info)" : "var(--warn)" }}>
                    {Number(row.delta || 0) >= 0 ? "+" : ""}{(Number(row.delta || 0) * 100).toFixed(2)}
                  </td>
                  <td className="px-2.5 py-2 text-right font-mono-code text-[11px]" style={{ color: "var(--ink-secondary)" }}>
                    {typeof row.used_hours === "number" ? row.used_hours.toFixed(2) : "—"}
                  </td>
                  <td className="max-w-[180px] truncate px-2.5 py-2 text-[11px]" style={{ color: "var(--ink-secondary)" }}>
                    {row.model_name || "—"} × {row.agent_harness || "—"}
                  </td>
                  <td className="px-2.5 py-2 text-right font-mono-code text-[11px]" style={{ color: "var(--ink-muted)" }}>
                    {row.duration_sec ? `${row.duration_sec.toFixed(1)}s` : "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {recent.length > 0 && (
        <div className="border-t px-3 py-2" style={{ borderColor: "var(--bg-elevated)" }}>
          <div className="mb-1.5 text-[10.5px] font-semibold uppercase tracking-wider" style={{ color: "var(--ink-muted)" }}>
            最近提交记录（真实沙箱评测）
          </div>
          <div className="space-y-1">
            {recent.map((row) => (
              <div key={`recent-${track.track_id}-${row.submission_id}`} className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <span className="font-mono-code" style={{ color: "var(--ink-secondary)" }}>
                  #{row.submission_id} · {row.display_name} · {row.model_name || "—"}
                </span>
                <span className="flex items-center gap-2">
                  <EvalStateChip state={row.eval_state} />
                  <span className="font-mono-code" style={{ color: row.status === "VERIFIED" ? "var(--info)" : "var(--warn)" }}>
                    {row.score_100.toFixed(2)}
                  </span>
                  <span style={{ color: "var(--ink-muted)" }}>{fmtTime(row.created_at)}</span>
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
      {board.length === 0 && recent.length === 0 && (
        <div className="px-4 py-4 text-xs" style={{ color: "var(--ink-muted)" }}>
          暂无提交记录，提交两阶段 predict.py 后自动写入该赛道榜单。
        </div>
      )}
    </section>
  );
}

function BenchV3Section({
  tracks,
  compact,
  onOpenSubmit,
}: {
  tracks?: Record<string, BenchV3Track>;
  compact: boolean;
  onOpenSubmit: () => void;
}) {
  if (!tracks) return null;
  const ordered = ["exoplanet-triage", "compact-object-triage"]
    .map((id) => tracks[id])
    .filter(Boolean);
  if (ordered.length === 0) return null;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <IconShieldCheck size={15} style={{ color: "var(--info)" }} />
          <h2 className="text-sm font-semibold tracking-tight" style={{ color: "var(--ink-primary)" }}>
            astro-triage-bench v3 · 双赛道两阶段盲测榜（真实 seccomp + nobody 隔离）
          </h2>
        </div>
        <span className="font-mono-code text-[10.5px]" style={{ color: "var(--ink-muted)" }}>
          predict.py · --stage scout / --stage final · 4h budget
        </span>
      </div>
      <div className="grid gap-3 xl:grid-cols-2">
        {ordered.map((t) => (
          <BenchV3TrackCard key={t.track_id} track={t} compact={compact} onOpenSubmit={onOpenSubmit} />
        ))}
      </div>
    </div>
  );
}

export const LeaderboardView: React.FC<{
  onOpenGateASubmit: () => void;
  compact?: boolean;
}> = ({ onOpenGateASubmit, compact = false }) => {
  const [board, setBoard] = useState<LeaderboardPayload | null>(null);
  const [sseConnected, setSseConnected] = useState(false);
  const [lastSynced, setLastSynced] = useState<Date | null>(null);
  const [viewMode, setViewMode] = useState<"top" | "all">("top");
  const [sortKey, setSortKey] = useState<SortKey>("score_100");
  const [sortAsc, setSortAsc] = useState<boolean>(false);
  const [trustFilter, setTrustFilter] = useState<TrustFilter>("all");
  const [query, setQuery] = useState<string>("");
  const [showFrontier, setShowFrontier] = useState<boolean>(!compact);
  const [expandedSubId, setExpandedSubId] = useState<number | null>(null);
  const lastRevRef = useRef<string | null>(null);

  useEffect(() => {
    api.getLeaderboard().then((data) => {
      setBoard(data);
      if (data.revision) lastRevRef.current = data.revision;
    }).catch(() => {});
  }, []);

  useEffect(() => {
    const es = new EventSource("/api/v1/board/stream");
    es.addEventListener("board_sync", (e: MessageEvent) => {
      try {
        const data = JSON.parse(e.data);
        if (data.revision && data.revision !== lastRevRef.current) {
          lastRevRef.current = data.revision;
          api.getLeaderboard().then((fresh) => {
            setBoard(fresh);
            setLastSynced(new Date());
          }).catch(() => {});
        } else {
          setLastSynced(new Date());
        }
      } catch {
        // ignore parse errors
      }
    });
    es.onopen = () => setSseConnected(true);
    es.onerror = () => {
      setSseConnected(false);
      es.close();
    };
    return () => {
      es.close();
      setSseConnected(false);
    };
  }, []);

  const pillarDefs: PillarDef[] = board?.pillar_defs ?? [];
  const frontier: FrontierSeries | undefined = board?.frontier;
  const baselineScore = board?.baseline_score ?? 74.5;

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortAsc((prev) => !prev);
    } else {
      setSortKey(key);
      // Lower is better for RV MAE and Latency
      setSortAsc(key === "l1_rv_amp_mae_kms" || key === "duration_sec");
    }
  };

  const sortIndicator = (key: SortKey) => {
    if (sortKey !== key) return "";
    return sortAsc ? " ↑" : " ↓";
  };

  const filteredTopRows = useMemo<GateABoardEntry[]>(() => {
    const list = board?.gate_a_board ?? [];
    const q = query.trim().toLowerCase();
    const filtered = list.filter((row) => {
      if (trustFilter !== "all" && (row.trust_tier || "CLI-Inferred") !== trustFilter) {
        return false;
      }
      if (!q) return true;
      const hay = `${row.display_name} ${row.handle} ${row.model_name || ""} ${row.agent_harness || ""} #${row.submission_id}`.toLowerCase();
      return hay.includes(q);
    });
    return [...filtered].sort((a, b) => {
      const av = Number(a[sortKey] ?? (sortKey === "duration_sec" ? 9999 : 0));
      const bv = Number(b[sortKey] ?? (sortKey === "duration_sec" ? 9999 : 0));
      return sortAsc ? av - bv : bv - av;
    });
  }, [board?.gate_a_board, query, trustFilter, sortKey, sortAsc]);

  const filteredAllRows = useMemo<GateASubmissionRow[]>(() => {
    const list = board?.all_submissions ?? [];
    const q = query.trim().toLowerCase();
    return list.filter((row) => {
      if (trustFilter !== "all" && (row.trust_tier || "CLI-Inferred") !== trustFilter) {
        return false;
      }
      if (!q) return true;
      const hay = `${row.author} ${row.handle} ${row.model_name || ""} ${row.agent_harness || ""} ${row.eval_state} #${row.submission_id}`.toLowerCase();
      return hay.includes(q);
    });
  }, [board?.all_submissions, query, trustFilter]);

  const maxScore = useMemo(() => {
    const scores = (board?.gate_a_board ?? []).map((r) => r.score_100);
    return Math.max(100, ...scores);
  }, [board?.gate_a_board]);

  return (
    <div className="space-y-4">
      <BenchV3Section
        tracks={board?.bench_tracks}
        compact={compact}
        onOpenSubmit={onOpenGateASubmit}
      />
      {/* Artificial Analysis Style Compact Leaderboard */}
      <section className="surface-card overflow-hidden">
        {/* Compact Header & Controls Bar */}
        <div
          className="flex flex-col gap-2.5 border-b px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
          style={{ borderColor: "var(--bg-elevated)" }}
        >
          <div className="flex flex-wrap items-center gap-2">
            <IconTrophy size={15} style={{ color: "var(--warn)" }} />
            <h2 className="text-sm font-semibold tracking-tight" style={{ color: "var(--ink-primary)" }}>
              {compact ? "Legacy Gate A · Leaderboard" : "Legacy Gate A · Benchmark Leaderboard"}
            </h2>
            <span
              className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-mono-code text-[10px]"
              style={{ background: "var(--bg-elevated)", color: "var(--ink-secondary)" }}
            >
              <span
                className={`inline-block h-1.5 w-1.5 rounded-full${sseConnected ? " animate-pulse" : ""}`}
                style={{ background: sseConnected ? "var(--info)" : "var(--ink-muted)" }}
              />
              {sseConnected ? "LIVE" : "SYNC"}
              {lastSynced ? ` ${fmtTime(lastSynced.toISOString())}` : ""}
            </span>
            <span className="font-mono-code text-[11px]" style={{ color: "var(--ink-muted)" }}>
              {board?.gate_a_board.length ?? 0} ranked · base {baselineScore}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {frontier && (
              <button
                type="button"
                onClick={() => setShowFrontier((v) => !v)}
                className="interactive-btn rounded px-2 py-1 text-[11px] font-medium"
                style={{
                  backgroundColor: showFrontier ? "var(--accent-soft)" : "var(--bg-surface)",
                  color: showFrontier ? "var(--accent-strong)" : "var(--ink-secondary)",
                }}
              >
                {showFrontier ? "隐藏趋势图" : "Frontier 趋势"}
              </button>
            )}
            <button
              type="button"
              onClick={onOpenGateASubmit}
              className="interactive-btn inline-flex items-center gap-1 rounded px-2.5 py-1 text-[11px] font-semibold"
              style={{ backgroundColor: "var(--accent)", color: "var(--accent-ink)" }}
            >
              <IconBolt size={12} />
              <span>提交</span>
            </button>
          </div>
        </div>

        {/* Optional Collapsible Frontier Chart */}
        {frontier && showFrontier && (
          <div className="border-b px-4 py-3" style={{ borderColor: "var(--bg-elevated)" }}>
            <FrontierChart series={frontier} baselineLabel="Heuristic v1 基线" />
          </div>
        )}

        {/* Filter & Search Toolbar */}
        <div
          className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-2"
          style={{ borderColor: "var(--bg-elevated)", backgroundColor: "var(--bg-surface)" }}
        >
          <div className="flex flex-wrap items-center gap-1.5">
            {/* Top vs All segmented toggle */}
            <div
              className="inline-flex rounded p-0.5"
              style={{ background: "var(--bg-elevated)" }}
            >
              <button
                type="button"
                onClick={() => setViewMode("top")}
                className="rounded px-2 py-0.5 text-[11px] font-medium transition-colors"
                style={{
                  background: viewMode === "top" ? "var(--bg-card, var(--bg-surface))" : "transparent",
                  color: viewMode === "top" ? "var(--ink-primary)" : "var(--ink-secondary)",
                }}
              >
                Top ({board?.gate_a_board.length ?? 0})
              </button>
              <button
                type="button"
                onClick={() => setViewMode("all")}
                className="rounded px-2 py-0.5 text-[11px] font-medium transition-colors"
                style={{
                  background: viewMode === "all" ? "var(--bg-card, var(--bg-surface))" : "transparent",
                  color: viewMode === "all" ? "var(--ink-primary)" : "var(--ink-secondary)",
                }}
              >
                All Runs ({board?.all_submissions?.length ?? 0})
              </button>
            </div>

            {/* Trust Tier quick filter pills */}
            <div className="hidden items-center gap-1 sm:flex">
              {(
                [
                  { id: "all", label: "全部" },
                  { id: "Trace-Attested", label: "Trace-Attested" },
                  { id: "Verified-Container", label: "Container" },
                  { id: "CLI-Inferred", label: "CLI" },
                ] as { id: TrustFilter; label: string }[]
              ).map((f) => {
                const active = trustFilter === f.id;
                return (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setTrustFilter(f.id)}
                    className="rounded px-2 py-0.5 text-[10.5px] font-medium transition-colors"
                    style={{
                      background: active ? "var(--accent-soft)" : "transparent",
                      color: active ? "var(--accent-strong)" : "var(--ink-muted)",
                    }}
                  >
                    {f.label}
                  </button>
                );
              })}
            </div>
          </div>

          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="筛选选手 / 模型 / Harness..."
            className="w-full rounded border px-2.5 py-1 text-[11px] outline-none sm:w-52"
            style={{
              backgroundColor: "var(--bg-card, var(--bg-surface))",
              borderColor: "var(--bg-elevated)",
              color: "var(--ink-primary)",
            }}
          />
        </div>

        {/* Top View: High-Density Artificial Analysis Data Table */}
        {viewMode === "top" && (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-[12px] tabular-nums">
              <thead>
                <tr
                  className="border-b text-[10.5px] font-semibold uppercase tracking-wider"
                  style={{
                    borderColor: "var(--bg-elevated)",
                    color: "var(--ink-muted)",
                    backgroundColor: "var(--bg-surface)",
                  }}
                >
                  <th className="w-9 px-3 py-2 text-center">#</th>
                  <th className="px-2.5 py-2">Contestant</th>
                  <th className="px-2.5 py-2">Model / Harness</th>
                  <th
                    className="cursor-pointer select-none px-2.5 py-2 hover:opacity-80"
                    onClick={() => toggleSort("score_100")}
                  >
                    Score{sortIndicator("score_100")}
                  </th>
                  <th
                    className="cursor-pointer select-none px-2 py-2 text-right hover:opacity-80"
                    onClick={() => toggleSort("l1_class_f1")}
                  >
                    F1{sortIndicator("l1_class_f1")}
                  </th>
                  <th
                    className="cursor-pointer select-none px-2 py-2 text-right hover:opacity-80"
                    onClick={() => toggleSort("l1_trap_rejection_rate")}
                  >
                    Trap Rej{sortIndicator("l1_trap_rejection_rate")}
                  </th>
                  <th
                    className="cursor-pointer select-none px-2 py-2 text-right hover:opacity-80"
                    onClick={() => toggleSort("l1_rv_amp_mae_kms")}
                    title="RV Amplitude MAE (km/s), lower is better"
                  >
                    RV MAE{sortIndicator("l1_rv_amp_mae_kms")}
                  </th>
                  <th
                    className="hidden cursor-pointer select-none px-2 py-2 text-right hover:opacity-80 md:table-cell"
                    onClick={() => toggleSort("duration_sec")}
                  >
                    Latency{sortIndicator("duration_sec")}
                  </th>
                  <th className="px-2.5 py-2 text-right">COI Trust</th>
                </tr>
              </thead>
              <tbody>
                {filteredTopRows.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="px-4 py-6 text-center text-xs" style={{ color: "var(--ink-muted)" }}>
                      暂无匹配的榜单记录
                    </td>
                  </tr>
                ) : (
                  filteredTopRows.map((row, idx) => {
                    const isExpanded = expandedSubId === row.submission_id;
                    const scorePct = Math.min(100, Math.max(2, (row.score_100 / maxScore) * 100));
                    const f1Pct = Math.round((row.l1_class_f1 || 0) * 100);
                    const trapPct = Math.round((row.l1_trap_rejection_rate || 0) * 100);
                    const delta = row.delta_vs_baseline ?? Number((row.score_100 - baselineScore).toFixed(2));
                    const barColor = idx === 0 ? "var(--warn)" : idx === 1 ? "var(--info)" : "var(--accent)";

                    return (
                      <React.Fragment key={`${row.user_id}-${row.submission_id}`}>
                        <tr
                          onClick={() => setExpandedSubId(isExpanded ? null : row.submission_id)}
                          className="cursor-pointer border-b transition-colors hover:bg-white/[0.03]"
                          style={{ borderColor: "var(--bg-elevated)" }}
                        >
                          {/* Rank */}
                          <td className="px-3 py-2 text-center">
                            <span
                              className="font-mono-code inline-flex h-5 w-5 items-center justify-center rounded text-[11px] font-semibold"
                              style={{
                                backgroundColor:
                                  idx === 0 ? "var(--warn-soft)" : idx === 1 ? "var(--accent-soft)" : "transparent",
                                color:
                                  idx === 0 ? "var(--warn)" : idx === 1 ? "var(--accent-strong)" : "var(--ink-muted)",
                              }}
                            >
                              {idx + 1}
                            </span>
                          </td>

                          {/* Contestant */}
                          <td className="max-w-[180px] px-2.5 py-2">
                            <div className="flex items-center gap-1.5 truncate">
                              <span className="truncate font-medium" style={{ color: "var(--ink-primary)" }}>
                                {row.display_name}
                              </span>
                              <span className="font-mono-code shrink-0 text-[10px]" style={{ color: "var(--ink-muted)" }}>
                                #{row.submission_id}
                              </span>
                            </div>
                          </td>

                          {/* Model / Harness */}
                          <td className="max-w-[210px] px-2.5 py-2">
                            <div className="flex items-center gap-1.5 truncate">
                              <span className="truncate text-[11.5px]" style={{ color: "var(--ink-primary)" }}>
                                {row.model_name || "—"}
                              </span>
                              {row.agent_harness && (
                                <span
                                  className="shrink-0 rounded px-1.5 py-0.5 text-[10px] leading-none"
                                  style={{ backgroundColor: "var(--bg-elevated)", color: "var(--ink-secondary)" }}
                                >
                                  {row.agent_harness}
                                </span>
                              )}
                            </div>
                          </td>

                          {/* Score with inline Artificial Analysis bar */}
                          <td className="min-w-[155px] px-2.5 py-2">
                            <div className="flex items-center gap-2">
                              <span
                                className="font-mono-code w-11 text-right text-[12px] font-semibold"
                                style={{ color: idx === 0 ? "var(--warn)" : "var(--ink-primary)" }}
                              >
                                {fmt2(row.score_100)}
                              </span>
                              <div
                                className="h-2 w-16 overflow-hidden rounded-sm sm:w-20"
                                style={{ backgroundColor: "var(--bg-elevated)" }}
                              >
                                <div
                                  className="h-full rounded-sm"
                                  style={{ width: `${scorePct}%`, backgroundColor: barColor }}
                                />
                              </div>
                              <span
                                className="font-mono-code hidden text-[10px] sm:inline"
                                style={{ color: delta >= 0 ? "var(--info)" : "var(--warn)" }}
                              >
                                {delta >= 0 ? `+${delta.toFixed(1)}` : delta.toFixed(1)}
                              </span>
                            </div>
                          </td>

                          {/* Classification F1 */}
                          <td className="px-2 py-2 text-right font-mono-code text-[11.5px]">
                            <div className="inline-flex flex-col items-end">
                              <span style={{ color: "var(--ink-primary)" }}>{f1Pct}%</span>
                              <div className="mt-0.5 h-[2px] w-10 rounded-full" style={{ backgroundColor: "var(--bg-elevated)" }}>
                                <div className="h-full rounded-full" style={{ width: `${f1Pct}%`, backgroundColor: "var(--info)" }} />
                              </div>
                            </div>
                          </td>

                          {/* Trap Rejection */}
                          <td className="px-2 py-2 text-right font-mono-code text-[11.5px]">
                            <div className="inline-flex flex-col items-end">
                              <span style={{ color: "var(--ink-primary)" }}>{trapPct}%</span>
                              <div className="mt-0.5 h-[2px] w-10 rounded-full" style={{ backgroundColor: "var(--bg-elevated)" }}>
                                <div className="h-full rounded-full" style={{ width: `${trapPct}%`, backgroundColor: "var(--accent)" }} />
                              </div>
                            </div>
                          </td>

                          {/* RV MAE */}
                          <td className="px-2 py-2 text-right font-mono-code text-[11.5px]" style={{ color: "var(--ink-secondary)" }}>
                            {Number(row.l1_rv_amp_mae_kms || 0).toFixed(2)}
                            <span className="ml-0.5 text-[9.5px]" style={{ color: "var(--ink-muted)" }}>km/s</span>
                          </td>

                          {/* Latency */}
                          <td className="hidden px-2 py-2 text-right font-mono-code text-[11px] md:table-cell" style={{ color: "var(--ink-muted)" }}>
                            {row.duration_sec && row.duration_sec > 0 ? `${row.duration_sec.toFixed(1)}s` : "—"}
                          </td>

                          {/* COI Trust */}
                          <td className="px-2.5 py-2 text-right">
                            <TrustChip tier={row.trust_tier} traceScore={row.trace_score} />
                          </td>
                        </tr>

                        {/* Expandable 5-Pillar Detail Row */}
                        {isExpanded && row.pillars && pillarDefs.length > 0 && (
                          <tr style={{ backgroundColor: "var(--bg-surface)" }}>
                            <td colSpan={9} className="border-b px-4 py-2.5" style={{ borderColor: "var(--bg-elevated)" }}>
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <PillarBars
                                  pillars={row.pillars}
                                  defs={pillarDefs}
                                  delta={row.delta_vs_baseline}
                                  compact
                                />
                                <span className="font-mono-code text-[10.5px]" style={{ color: "var(--ink-muted)" }}>
                                  @{row.handle} · sandbox: {row.sandbox_mode || "restricted"} · {fmtTime(row.created_at)}
                                </span>
                              </div>
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        )}

        {/* All Submissions View: Compact Table */}
        {viewMode === "all" && (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-[11.5px] tabular-nums">
              <thead>
                <tr
                  className="border-b text-[10.5px] font-semibold uppercase tracking-wider"
                  style={{
                    borderColor: "var(--bg-elevated)",
                    color: "var(--ink-muted)",
                    backgroundColor: "var(--bg-surface)",
                  }}
                >
                  <th className="px-3 py-2">ID</th>
                  <th className="px-2.5 py-2">Contestant</th>
                  <th className="px-2.5 py-2">State</th>
                  <th className="px-2.5 py-2 text-right">Score</th>
                  <th className="px-2.5 py-2">Model / Harness</th>
                  <th className="hidden px-2 py-2 text-right sm:table-cell">Latency</th>
                  <th className="px-2.5 py-2 text-right">COI Trust</th>
                </tr>
              </thead>
              <tbody>
                {filteredAllRows.map((row: GateASubmissionRow) => (
                  <tr
                    key={row.submission_id}
                    className="border-b hover:bg-white/[0.03]"
                    style={{ borderColor: "var(--bg-elevated)" }}
                  >
                    <td className="px-3 py-1.5 font-mono-code" style={{ color: "var(--ink-muted)" }}>
                      #{row.submission_id}
                    </td>
                    <td className="max-w-[160px] truncate px-2.5 py-1.5 font-medium" style={{ color: "var(--ink-primary)" }}>
                      {row.author}
                    </td>
                    <td className="px-2.5 py-1.5">
                      <EvalStateChip state={row.eval_state} />
                      {row.zero_reason && (
                        <span className="ml-1.5 text-[10px] italic" style={{ color: "var(--warn)" }}>
                          {row.zero_reason}
                        </span>
                      )}
                    </td>
                    <td className="px-2.5 py-1.5 text-right font-mono-code font-semibold" style={{ color: "var(--info)" }}>
                      {fmt2(row.score_100)}
                    </td>
                    <td className="max-w-[200px] truncate px-2.5 py-1.5" style={{ color: "var(--ink-secondary)" }}>
                      {row.model_name || "—"} × {row.agent_harness || "—"}
                    </td>
                    <td className="hidden px-2 py-1.5 text-right font-mono-code sm:table-cell" style={{ color: "var(--ink-muted)" }}>
                      {row.duration_sec > 0 ? `${row.duration_sec.toFixed(1)}s` : "—"}
                    </td>
                    <td className="px-2.5 py-1.5 text-right">
                      <TrustChip tier={row.trust_tier} traceScore={row.trace_score} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Main Public Score & Skeptic Hunter Leaderboards (non-compact view only) */}
      {!compact && (
        <>
          <div className="grid gap-4 lg:grid-cols-2">
            <section className="surface-card p-4">
              <div className="mb-2.5 flex items-center justify-between">
                <h3 className="text-xs font-semibold uppercase tracking-wider">综合科学贡献总榜</h3>
                <span className="text-[10.5px]" style={{ color: "var(--ink-muted)" }}>
                  Gate A + 单星破案 + 猎假 + 实拍
                </span>
              </div>
              <div className="divide-y" style={{ borderColor: "var(--bg-elevated)" }}>
                {board?.main_board.map((u, idx) => (
                  <div key={u.id} className="flex items-center justify-between py-1.5 text-xs tabular-nums">
                    <div className="flex items-center gap-2">
                      <span className="font-mono-code w-4 text-center text-[11px]" style={{ color: "var(--ink-muted)" }}>
                        {idx + 1}
                      </span>
                      <span className="font-medium">{u.display_name}</span>
                      <span className="text-[10.5px]" style={{ color: "var(--ink-muted)" }}>
                        {u.gate_a_certified ? "✓ Gate A" : ""}
                      </span>
                    </div>
                    <span className="font-mono-code font-semibold" style={{ color: "var(--accent-strong)" }}>
                      {u.public_score}
                    </span>
                  </div>
                ))}
              </div>
            </section>

            <section className="surface-card p-4">
              <div className="mb-2.5 flex items-center justify-between">
                <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider">
                  <IconShieldCheck size={14} style={{ color: "var(--info)" }} />
                  <h3>猎假侦探榜（Skeptic Hunters）</h3>
                </div>
                <span className="text-[10.5px]" style={{ color: "var(--ink-muted)" }}>
                  推翻错误候选 +80
                </span>
              </div>
              <div className="divide-y" style={{ borderColor: "var(--bg-elevated)" }}>
                {board?.skeptic_board.map((u, idx) => (
                  <div key={u.id} className="flex items-center justify-between py-1.5 text-xs tabular-nums">
                    <div className="flex items-center gap-2">
                      <span className="font-mono-code w-4 text-center text-[11px]" style={{ color: "var(--ink-muted)" }}>
                        {idx + 1}
                      </span>
                      <span className="font-medium">{u.display_name}</span>
                    </div>
                    <span className="font-mono-code font-semibold" style={{ color: "var(--info)" }}>
                      {u.skeptic_score}
                    </span>
                  </div>
                ))}
              </div>
            </section>
          </div>

          {/* Traceable Attribution Credit Ledger */}
          <section className="surface-card p-4">
            <div className="mb-2.5 flex items-center justify-between">
              <h3 className="text-xs font-semibold uppercase tracking-wider">可追溯联合署名贡献账本</h3>
              <span className="text-[10.5px]" style={{ color: "var(--ink-muted)" }}>
                SHA256 证据指纹
              </span>
            </div>
            <div className="grid gap-2 md:grid-cols-2">
              {board?.credit_ledger.map((c) => (
                <div key={c.id} className="surface-panel flex flex-col gap-1 px-3 py-2 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono-code font-semibold">{c.toi_id} · {c.contributor}</span>
                    <div className="flex items-center gap-1.5 tabular-nums">
                      <span className="rounded px-1.5 py-0.5 text-[10px]" style={{ backgroundColor: "var(--bg-elevated)" }}>
                        {ROLE_LABEL[c.role] || c.role}
                      </span>
                      <span className="font-mono-code font-semibold" style={{ color: "var(--info)" }}>
                        +{c.points_delta}
                      </span>
                    </div>
                  </div>
                  <div className="text-[11px]" style={{ color: "var(--ink-secondary)" }}>{c.note}</div>
                </div>
              ))}
            </div>
          </section>
        </>
      )}
    </div>
  );
};
