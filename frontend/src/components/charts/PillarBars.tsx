import React from "react";

export interface PillarDef {
  key: string;
  weight: number;
  label_zh: string;
  short_zh?: string;
}

interface Props {
  pillars: Record<string, number>;
  defs: PillarDef[];
  delta?: number | null;
  compact?: boolean;
}

export const PillarBars: React.FC<Props> = ({ pillars, defs, delta, compact = false }) => {
  const TRACK_W = 44;
  const TRACK_H = 4;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: compact ? 4 : 6 }}>
      <div
        style={{
          display: "flex",
          flexWrap: "wrap",
          gap: "4px 12px",
          alignItems: "flex-end",
        }}
      >
        {defs.map((def) => {
          const val = pillars[def.key] ?? 0;
          const fillColor = val < 60 ? "var(--warn)" : "var(--accent)";
          const label = def.short_zh ?? def.label_zh;

          return (
            <div
              key={def.key}
              title={`${def.label_zh} · 权重 ${def.weight}%`}
              style={{
                display: "flex",
                flexDirection: "column",
                alignItems: "flex-start",
                gap: 2,
                fontSize: 10.5,
              }}
            >
              <span style={{ color: "var(--ink-muted)", whiteSpace: "nowrap" }}>
                {label}
              </span>
              <div
                style={{
                  width: TRACK_W,
                  height: TRACK_H,
                  borderRadius: TRACK_H / 2,
                  background: "var(--bg-elevated)",
                  overflow: "hidden",
                  flexShrink: 0,
                }}
              >
                <div
                  style={{
                    width: `${Math.min(100, Math.max(0, val))}%`,
                    height: "100%",
                    borderRadius: TRACK_H / 2,
                    background: fillColor,
                    transition: "width 0.4s cubic-bezier(0.23,1,0.32,1)",
                  }}
                />
              </div>
              <span
                className="tabular-nums"
                style={{ color: "var(--ink-secondary)", fontSize: 10.5 }}
              >
                {val.toFixed(1)}
              </span>
            </div>
          );
        })}
      </div>

      {typeof delta === "number" && (
        <div style={{ display: "flex", alignItems: "center" }}>
          <span
            className="tabular-nums"
            style={{
              fontSize: 10,
              padding: "1px 7px",
              borderRadius: 20,
              fontWeight: 600,
              color: delta >= 0 ? "var(--info)" : "var(--warn)",
              background: delta >= 0 ? "var(--accent-soft)" : "var(--warn-soft)",
              letterSpacing: "0.01em",
            }}
          >
            {delta >= 0 ? "+" : ""}
            {delta.toFixed(2)} vs 基线
          </span>
        </div>
      )}
    </div>
  );
};
