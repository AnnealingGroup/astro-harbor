import React, { useEffect, useState } from "react";
import { api, LeaderboardPayload } from "../api/client";
import { IconBolt, IconShieldCheck, IconTrophy } from "../components/icons/Icons";

const ROLE_LABEL: Record<string, string> = {
  DISCOVERER: "主发现提交",
  CROSS_VERIFIER: "跨队复核",
  SKEPTIC_HUNTER: "猎假反证",
  PHYSICAL_CONFIRMATION: "兴隆实拍结算",
};

export const LeaderboardView: React.FC<{
  onOpenGateASubmit: () => void;
}> = ({ onOpenGateASubmit }) => {
  const [board, setBoard] = useState<LeaderboardPayload | null>(null);

  useEffect(() => {
    api.getLeaderboard().then(setBoard).catch(() => {});
  }, []);

  return (
    <div className="space-y-6">
      {/* Gate A Algorithmic Leaderboard */}
      <section className="surface-card p-5 sm:p-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-sm font-semibold">
              <IconTrophy size={16} style={{ color: "var(--warn)" }} />
              <span>Gate A · 通用天文算法盲测天梯榜（0–100 客观分）</span>
            </div>
            <p className="text-xs" style={{ color: "var(--ink-secondary)" }}>
              所有代码在服务端无网容器中针对 10 颗匿名盲测星运行，按分类 F1、假阳性归因、RV 振幅误差与防 `INCONCLUSIVE` 覆盖率自动计分。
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

        <div className="mt-4 space-y-2">
          {board?.gate_a_board.map((row, idx) => (
            <div
              key={`${row.user_id}-${row.submission_id}`}
              className="surface-panel flex flex-col gap-2.5 p-3.5 text-xs tabular-nums sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="flex items-center gap-3">
                <span
                  className="font-mono-code flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold"
                  style={{
                    backgroundColor: idx === 0 ? "var(--warn-soft)" : idx === 1 ? "var(--accent-soft)" : "var(--bg-elevated)",
                    color: idx === 0 ? "var(--warn)" : idx === 1 ? "var(--accent-strong)" : "var(--ink-secondary)",
                  }}
                >
                  {idx + 1}
                </span>
                <div>
                  <div className="font-medium">{row.display_name}</div>
                  <div className="text-[11px]" style={{ color: "var(--ink-muted)" }}>
                    提交 #{row.submission_id} · 分类 F1 {(row.l1_class_f1 * 100).toFixed(0)}% · 陷阱拦截 {(row.l1_trap_rejection_rate * 100).toFixed(0)}% · RV MAE {row.l1_rv_amp_mae_kms} km/s
                  </div>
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
                  {row.score_100.toFixed(2)}
                </span>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Main Public Score & Skeptic Hunter Leaderboards */}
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
    </div>
  );
};
