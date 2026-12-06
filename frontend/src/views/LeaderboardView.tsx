import React, { useEffect, useRef, useState } from "react";
import { api, GateASubmissionRow, LeaderboardPayload } from "../api/client";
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

function TrustBadge({ tier }: { tier?: string }) {
  if (!tier) return null;
  let bg = "var(--bg-elevated)";
  let color = "var(--ink-secondary)";
  if (tier === "Verified-Container") {
    bg = "var(--accent-soft)";
    color = "var(--info)";
  } else if (tier === "Trace-Attested") {
    bg = "var(--accent-soft)";
    color = "var(--accent-strong)";
  }
  return (
    <span
      className="rounded-full px-2 tabular-nums"
      style={{ fontSize: 10.5, background: bg, color, padding: "1px 8px" }}
    >
      {tier}
    </span>
  );
}

function EvalStateChip({ state }: { state: string }) {
  let color = "var(--ink-muted)";
  if (state === "SCORED") color = "var(--info)";
  else if (state === "ZEROED" || state === "EVAL_FAILED") color = "var(--warn)";
  return (
    <span
      className="rounded-full px-2"
      style={{ fontSize: 10.5, color, background: "var(--bg-elevated)", padding: "1px 8px" }}
    >
      {state}
    </span>
  );
}

function fmt2(n: number) {
  return n.toFixed(2);
}

function fmtTime(iso: string) {
  const d = new Date(iso);
  return `${d.getHours().toString().padStart(2, "0")}:${d.getMinutes().toString().padStart(2, "0")}:${d.getSeconds().toString().padStart(2, "0")}`;
}

export const LeaderboardView: React.FC<{
  onOpenGateASubmit: () => void;
  compact?: boolean;
}> = ({ onOpenGateASubmit, compact = false }) => {
  const [board, setBoard] = useState<LeaderboardPayload | null>(null);
  const [sseConnected, setSseConnected] = useState(false);
  const [lastSynced, setLastSynced] = useState<Date | null>(null);
  const [viewMode, setViewMode] = useState<"top" | "all">("top");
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

  return (
    <div className="space-y-6">
      {/* Gate A Algorithmic Leaderboard */}
      <section className="surface-card p-5 sm:p-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-sm font-semibold flex-wrap">
              <IconTrophy size={16} style={{ color: "var(--warn)" }} />
              <span>{compact ? "Leaderboard · 实时盲测天梯榜" : "Gate A · 通用天文算法盲测天梯榜（0–100 客观分）"}</span>
              {/* Live sync pill */}
              <span
                className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5"
                style={{ background: "var(--bg-elevated)", fontSize: 10.5, color: "var(--ink-secondary)", fontWeight: 400 }}
              >
                <span
                  className={`inline-block h-1.5 w-1.5 rounded-full${sseConnected ? " animate-pulse" : ""}`}
                  style={{ background: sseConnected ? "var(--info)" : "var(--ink-muted)", flexShrink: 0 }}
                />
                {sseConnected ? "LIVE" : "实时同步"}
                {lastSynced ? ` · ${fmtTime(lastSynced.toISOString())}` : ""}
              </span>
            </div>
            <p className="text-xs" style={{ color: "var(--ink-secondary)" }}>
              断网容器匿名盲测自动计分（0–100 分），按分类 F1、假阳性陷阱拦截率与 RV 振幅误差综合排序。
            </p>
          </div>
          <button
            type="button"
            onClick={onOpenGateASubmit}
            className="interactive-btn inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-medium"
            style={{ backgroundColor: "var(--accent)", color: "var(--accent-ink)" }}
          >
            <IconBolt size={14} />
            <span>提交算法上榜</span>
          </button>
        </div>

        {/* Frontier chart */}
        {frontier && (
          <div className="mt-4">
            <FrontierChart series={frontier} baselineLabel="Heuristic v1 基线" />
          </div>
        )}

        {/* Pill toggle */}
        <div className="mt-4 flex items-center gap-0" style={{ display: "inline-flex", background: "var(--bg-elevated)", borderRadius: 999, padding: 2 }}>
          <button
            type="button"
            onClick={() => setViewMode("top")}
            className="rounded-full px-3 py-1 text-xs font-medium transition-colors"
            style={{
              background: viewMode === "top" ? "var(--surface-panel, var(--bg-surface))" : "transparent",
              color: viewMode === "top" ? "var(--ink-primary)" : "var(--ink-secondary)",
              boxShadow: viewMode === "top" ? "0 1px 3px rgba(0,0,0,0.12)" : "none",
            }}
          >
            排行榜 Top
          </button>
          <button
            type="button"
            onClick={() => setViewMode("all")}
            className="rounded-full px-3 py-1 text-xs font-medium transition-colors"
            style={{
              background: viewMode === "all" ? "var(--surface-panel, var(--bg-surface))" : "transparent",
              color: viewMode === "all" ? "var(--ink-primary)" : "var(--ink-secondary)",
              boxShadow: viewMode === "all" ? "0 1px 3px rgba(0,0,0,0.12)" : "none",
            }}
          >
            全部提交含失败
          </button>
        </div>

        {/* Top view */}
        {viewMode === "top" && (
          <div className="mt-3 space-y-2">
            {board?.gate_a_board.map((row, idx) => (
              <div
                key={`${row.user_id}-${row.submission_id}`}
                className="surface-panel flex flex-col gap-2.5 p-3.5 text-xs tabular-nums sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="flex items-center gap-3 flex-1 min-w-0">
                  <span
                    className="font-mono-code flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold"
                    style={{
                      backgroundColor: idx === 0 ? "var(--warn-soft)" : idx === 1 ? "var(--accent-soft)" : "var(--bg-elevated)",
                      color: idx === 0 ? "var(--warn)" : idx === 1 ? "var(--accent-strong)" : "var(--ink-secondary)",
                    }}
                  >
                    {idx + 1}
                  </span>
                  <div className="flex flex-col gap-1 min-w-0">
                    <div className="font-medium">{row.display_name}</div>
                    <div className="text-[11px]" style={{ color: "var(--ink-muted)" }}>
                      提交 #{row.submission_id} · 分类 F1 {(row.l1_class_f1 * 100).toFixed(0)}% · 陷阱拦截 {(row.l1_trap_rejection_rate * 100).toFixed(0)}% · RV MAE {row.l1_rv_amp_mae_kms} km/s
                    </div>
                    {/* Model × Harness line */}
                    {(row.model_name || row.agent_harness) && (
                      <div className="text-[11px]" style={{ color: "var(--ink-muted)" }}>
                        {row.model_name || "未识别模型"} × {row.agent_harness || "未识别 Harness"}
                      </div>
                    )}
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <TrustBadge tier={row.trust_tier} />
                    </div>
                    {/* Pillar bars */}
                    {row.pillars && pillarDefs.length > 0 && (
                      <div className="mt-1">
                        <PillarBars
                          pillars={row.pillars}
                          defs={pillarDefs}
                          delta={row.delta_vs_baseline}
                          compact
                        />
                      </div>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-3 sm:min-w-[210px] sm:justify-end">
                  <div className="h-2 w-28 overflow-hidden rounded-full" style={{ backgroundColor: "var(--bg-elevated)" }}>
                    <div
                      className="h-full rounded-full"
                      style={{
                        width: `${Math.min(100, Math.max(4, row.score_100))}%`,
                        backgroundColor: idx === 0 ? "var(--warn)" : "var(--accent)",
                      }}
                    />
                  </div>
                  <span className="font-mono-code text-sm font-semibold" style={{ color: "var(--info)" }}>
                    {fmt2(row.score_100)}
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* All submissions view */}
        {viewMode === "all" && (
          <div className="mt-3 space-y-1.5">
            {(board?.all_submissions ?? []).map((row: GateASubmissionRow) => (
              <div
                key={row.submission_id}
                className="surface-panel flex flex-col gap-1.5 px-3.5 py-3 text-xs tabular-nums"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span style={{ color: "var(--ink-muted)" }}>#{row.submission_id}</span>
                  <span className="font-medium">{row.author}</span>
                  <EvalStateChip state={row.eval_state} />
                  <span className="font-mono-code font-semibold" style={{ color: "var(--info)" }}>
                    {fmt2(row.score_100)}
                  </span>
                  <span style={{ color: "var(--ink-secondary)" }}>
                    {row.model_name || "未识别模型"} × {row.agent_harness || "未识别 Harness"}
                  </span>
                  <TrustBadge tier={row.trust_tier} />
                  {!row.counts_toward_quota && (
                    <span style={{ color: "var(--ink-muted)" }}>不计入次数</span>
                  )}
                </div>
                {row.zero_reason && (
                  <div style={{ color: "var(--warn)", fontStyle: "italic" }}>{row.zero_reason}</div>
                )}
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Main Public Score & Skeptic Hunter Leaderboards */}
      {!compact && (
      <>
      <div className="grid gap-5 lg:grid-cols-2">
        <section className="surface-card p-5">
          <div className="mb-3 flex items-center justify-between">
            <h3 className="text-sm font-semibold">综合科学贡献总榜</h3>
            <span className="text-[11px]" style={{ color: "var(--ink-muted)" }}>
              含 Gate A 奖励、单星破案、猎假赏金与实拍回传
            </span>
          </div>
          <div className="space-y-2">
            {board?.main_board.map((u, idx) => (
              <div key={u.id} className="surface-panel flex items-center justify-between px-3.5 py-2.5 text-xs tabular-nums">
                <div className="flex items-center gap-2.5">
                  <span className="font-mono-code w-5 text-center font-semibold" style={{ color: "var(--ink-muted)" }}>
                    {idx + 1}
                  </span>
                  <div>
                    <div className="font-medium">{u.display_name}</div>
                    <div className="text-[11px]" style={{ color: "var(--ink-muted)" }}>
                      {u.gate_a_certified ? "Gate A 已认证" : "未认证"} · 猎假 {u.skeptic_score}
                    </div>
                  </div>
                </div>
                <span className="font-mono-code text-sm font-semibold" style={{ color: "var(--accent-strong)" }}>
                  {u.public_score}
                </span>
              </div>
            ))}
          </div>
        </section>

        <section className="surface-card p-5">
          <div className="mb-3 flex items-center justify-between">
            <div className="flex items-center gap-2 text-sm font-semibold">
              <IconShieldCheck size={15} style={{ color: "var(--info)" }} />
              <h3>猎假侦探榜（Skeptic Hunters）</h3>
            </div>
            <span className="text-[11px]" style={{ color: "var(--ink-muted)" }}>
              成功推翻错误候选 +80 赏金
            </span>
          </div>
          <div className="space-y-2">
            {board?.skeptic_board.map((u, idx) => (
              <div key={u.id} className="surface-panel flex items-center justify-between px-3.5 py-2.5 text-xs tabular-nums">
                <div className="flex items-center gap-2.5">
                  <span className="font-mono-code w-5 text-center font-semibold" style={{ color: "var(--ink-muted)" }}>
                    {idx + 1}
                  </span>
                  <div>
                    <div className="font-medium">{u.display_name}</div>
                    <div className="text-[11px]" style={{ color: "var(--ink-muted)" }}>
                      总积分 {u.public_score}
                    </div>
                  </div>
                </div>
                <span className="font-mono-code text-sm font-semibold" style={{ color: "var(--info)" }}>
                  {u.skeptic_score}
                </span>
              </div>
            ))}
          </div>
        </section>
      </div>

      {/* Traceable Attribution Credit Ledger */}
      <section className="surface-card p-5">
        <div className="mb-3 flex items-center justify-between">
          <h3 className="text-sm font-semibold">可追溯联合署名贡献账本</h3>
          <span className="text-[11px]" style={{ color: "var(--ink-muted)" }}>
            每一笔积分变动均绑定 SHA256 证据指纹
          </span>
        </div>
        <div className="grid gap-2.5 md:grid-cols-2">
          {board?.credit_ledger.map((c) => (
            <div key={c.id} className="surface-panel flex flex-col gap-1.5 px-3.5 py-3 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono-code font-semibold">{c.toi_id} · {c.contributor}</span>
                <div className="flex items-center gap-2 tabular-nums">
                  <span className="rounded-full px-2 py-0.5 text-[11px]" style={{ backgroundColor: "var(--bg-elevated)" }}>
                    {ROLE_LABEL[c.role] || c.role}
                  </span>
                  <span className="font-mono-code font-semibold" style={{ color: "var(--info)" }}>
                    +{c.points_delta}
                  </span>
                </div>
              </div>
              <div style={{ color: "var(--ink-secondary)" }}>{c.note}</div>
            </div>
          ))}
        </div>
      </section>
      </>
      )}
    </div>
  );
};
