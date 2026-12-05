import React, { useState, useCallback, useMemo } from "react";

export interface FrontierPoint {
  id: number;
  ts: string;
  author: string;
  model_name?: string | null;
  agent_harness?: string | null;
  trust_tier?: string;
  score_100: number;
  running_best: number;
  kept: boolean;
  status: string;
  eval_state?: string;
  zero_reason?: string | null;
  task_id?: string;
}

export interface FrontierSeries {
  total_runs: number;
  kept_count: number;
  discarded_count: number;
  baseline_score: number;
  current_best: number;
  points: FrontierPoint[];
}

interface Props {
  series: FrontierSeries;
  baselineLabel?: string;
  height?: number;
}

const PAD = { top: 18, right: 24, bottom: 24, left: 36 };
const Y_TICKS = [0, 25, 50, 75, 100];
const EASING = "cubic-bezier(0.23,1,0.32,1)";

function yPct(val: number, h: number): number {
  return PAD.top + ((100 - val) / 100) * (h - PAD.top - PAD.bottom);
}

function xPos(idx: number, count: number, w: number): number {
  if (count <= 1) return PAD.left + (w - PAD.left - PAD.right) / 2;
  return PAD.left + (idx / (count - 1)) * (w - PAD.left - PAD.right);
}

export const FrontierChart: React.FC<Props> = ({
  series,
  baselineLabel = "基线",
  height = 240,
}) => {
  const [selected, setSelected] = useState<FrontierPoint | null>(null);
  const W = 720;
  const H = height;

  const pts = series.points;
  const n = pts.length;

  const baselineY = yPct(series.baseline_score, H);

  const stepPath = useMemo(() => {
    if (n === 0) return "";
    const parts: string[] = [];
    pts.forEach((p, i) => {
      const x = xPos(i, n, W);
      const y = yPct(p.running_best, H);
      if (i === 0) {
        parts.push(`M ${x} ${y}`);
      } else {
        const prevX = xPos(i - 1, n, W);
        parts.push(`L ${x} ${y}`);
        void prevX;
      }
    });
    return parts.join(" ");
  }, [pts, n, H]);

  const handlePoint = useCallback(
    (p: FrontierPoint) => {
      setSelected((prev) => (prev?.id === p.id ? null : p));
    },
    []
  );

  const metricItem = (label: string, value: string | number) => (
    <div style={{ display: "flex", flexDirection: "column", gap: 1 }}>
      <span style={{ fontSize: 9, color: "var(--ink-muted)", letterSpacing: "0.04em" }}>
        {label}
      </span>
      <span
        className="tabular-nums"
        style={{ fontSize: 13, fontWeight: 600, color: "var(--ink-primary)" }}
      >
        {value}
      </span>
    </div>
  );

  return (
    <div style={{ width: "100%" }}>
      {/* Header metrics */}
      <div
        style={{
          display: "flex",
          gap: 24,
          marginBottom: 10,
          flexWrap: "wrap",
        }}
      >
        {metricItem("总尝试", series.total_runs)}
        {metricItem("破纪录 Kept", series.kept_count)}
        {metricItem("未破纪录/失败", series.discarded_count)}
        {metricItem("当前最佳", series.current_best.toFixed(1))}
      </div>

      {n === 0 ? (
        <div
          style={{
            height: H,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            color: "var(--ink-muted)",
            fontSize: 13,
          }}
        >
          暂无提交记录
        </div>
      ) : (
        <svg
          viewBox={`0 0 ${W} ${H}`}
          width="100%"
          style={{ display: "block", overflow: "visible" }}
          aria-label="Frontier progress chart"
        >
          {/* Y-axis grid + labels */}
          {Y_TICKS.map((tick) => {
            const y = yPct(tick, H);
            return (
              <g key={tick}>
                <line
                  x1={PAD.left}
                  y1={y}
                  x2={W - PAD.right}
                  y2={y}
                  stroke="var(--ink-muted)"
                  strokeOpacity={0.15}
                  strokeWidth={1}
                />
                <text
                  x={PAD.left - 6}
                  y={y + 4}
                  textAnchor="end"
                  fontSize={10}
                  className="tabular-nums"
                  fill="var(--ink-muted)"
                  fillOpacity={0.7}
                >
                  {tick}
                </text>
              </g>
            );
          })}

          {/* Baseline dashed line */}
          <line
            x1={PAD.left}
            y1={baselineY}
            x2={W - PAD.right}
            y2={baselineY}
            stroke="var(--ink-muted)"
            strokeWidth={1.5}
            strokeDasharray="5 4"
            strokeOpacity={0.6}
          />
          <text
            x={W - PAD.right + 4}
            y={baselineY + 4}
            fontSize={9}
            fill="var(--ink-muted)"
            fillOpacity={0.8}
          >
            {baselineLabel} {series.baseline_score}
          </text>

          {/* Running best step path */}
          <path
            d={stepPath}
            fill="none"
            stroke="var(--accent)"
            strokeWidth={2}
            strokeLinejoin="round"
            style={{ transition: `d 0.4s ${EASING}` }}
          />

          {/* Points */}
          {pts.map((p, i) => {
            const cx = xPos(i, n, W);
            const cy = yPct(p.score_100, H);
            const isSelected = selected?.id === p.id;
            const isKept = p.kept;
            const isFailed =
              p.status === "failed" || p.eval_state === "error";

            return (
              <g
                key={p.id}
                style={{ cursor: "pointer", transition: `opacity 0.2s ${EASING}` }}
                onClick={() => handlePoint(p)}
              >
                {isKept ? (
                  <circle
                    cx={cx}
                    cy={cy}
                    r={isSelected ? 5.5 : 4}
                    fill="var(--accent-strong)"
                    style={{ transition: `r 0.15s ${EASING}` }}
                  />
                ) : (
                  <circle
                    cx={cx}
                    cy={cy}
                    r={isSelected ? 5 : 3.5}
                    fill="none"
                    stroke={isFailed ? "var(--warn)" : "var(--ink-muted)"}
                    strokeWidth={1.5}
                    strokeOpacity={0.7}
                    style={{ transition: `r 0.15s ${EASING}` }}
                  />
                )}
                {isSelected && (
                  <circle
                    cx={cx}
                    cy={cy}
                    r={9}
                    fill="var(--accent)"
                    fillOpacity={0.12}
                  />
                )}
                <title>
                  #{p.id} {p.author} — {p.score_100.toFixed(1)}
                </title>
              </g>
            );
          })}
        </svg>
      )}

      {/* Detail bar */}
      {selected && (
        <div
          className="surface-panel"
          style={{
            marginTop: 8,
            padding: "8px 12px",
            fontSize: 11,
            display: "flex",
            flexWrap: "wrap",
            gap: "6px 18px",
            alignItems: "center",
            transition: `opacity 0.2s ${EASING}`,
          }}
        >
          <span style={{ color: "var(--ink-muted)" }}>
            #<span className="tabular-nums">{selected.id}</span>
          </span>
          <span style={{ color: "var(--ink-primary)", fontWeight: 600 }}>
            {selected.author}
          </span>
          <span style={{ color: "var(--ink-secondary)" }}>
            {[selected.model_name, selected.agent_harness]
              .filter(Boolean)
              .join(" × ") || "—"}
          </span>
          <span className="tabular-nums" style={{ color: "var(--accent-strong)", fontWeight: 700 }}>
            {selected.score_100.toFixed(2)}
          </span>
          <span style={{ color: "var(--ink-muted)" }}>
            {selected.status}
            {selected.eval_state ? ` / ${selected.eval_state}` : ""}
          </span>
          {selected.zero_reason && (
            <span style={{ color: "var(--warn)", fontStyle: "italic" }}>
              {selected.zero_reason}
            </span>
          )}
          {selected.trust_tier && (
            <span style={{ color: "var(--ink-muted)", fontSize: 10 }}>
              tier: {selected.trust_tier}
            </span>
          )}
        </div>
      )}
    </div>
  );
};
