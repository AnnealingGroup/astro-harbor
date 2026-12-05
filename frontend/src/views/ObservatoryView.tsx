import React, { useEffect, useState } from "react";
import { api, PublicUser } from "../api/client";
import { XinglongAirmassChart } from "../components/charts/AstroCharts";
import { IconCheck, IconTelescope } from "../components/icons/Icons";
import { StatusPill, Tooltip } from "../components/ui/Controls";

export const ObservatoryView: React.FC<{
  apiKey: string;
  user: PublicUser | null;
  dark: boolean;
}> = ({ apiKey, user, dark }) => {
  const [xlData, setXlData] = useState<{ observatory: string; unique_stars: number; total_windows: number; slots: any[] } | null>(null);
  const [board, setBoard] = useState<{ main_board: PublicUser[]; skeptic_board: PublicUser[]; credit_ledger: any[] } | null>(null);
  const [msg, setMsg] = useState("");

  const load = () => {
    api.getXinglongWindows().then(setXlData);
    api.getLeaderboard().then(setBoard);
  };

  useEffect(() => {
    load();
  }, []);

  const handleApprove = async (toiId: string) => {
    if (!apiKey) return;
    try {
      await api.approveXinglong(toiId, apiKey);
      setMsg(`已签批 ${toiId} 进入兴隆观测队列`);
      load();
    } catch (e: any) {
      setMsg(e.message);
    }
  };

  const handleSimulateCallback = async (slotId: string, toiId: string) => {
    if (!apiKey) return;
    try {
      await api.callbackXinglong(
        { slot_id: slotId, confirmed_planet: true, measured_rv_k_kms: 0.12, notes: "兴隆 2.16m 实测 RV 摆动低于 0.2 km/s，支持行星候选。" },
        apiKey
      );
      setMsg(`${toiId} 兴隆实测结果已回传并锁定联合署名账本`);
      load();
    } catch (e: any) {
      setMsg(e.message);
    }
  };

  return (
    <div className="space-y-6">
      {/* Xinglong VaaS Timeline */}
      <section className="surface-card p-5 sm:p-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-sm font-semibold">
              <IconTelescope size={16} />
              <span>兴隆观测站 VaaS 实拍窗口（{xlData?.unique_stars ?? 36} 颗星 · {xlData?.total_windows ?? 44} 个天文夜窗口）</span>
            </div>
            <p className="text-xs" style={{ color: "var(--ink-secondary)" }}>
              基于兴隆台址（40.39°N, 117.58°E）实际星历计算夜间太阳高度角（&lt;-18°）与最小大气质量（Airmass ≤ 2.2），由专家一键签批进入实拍验证闭环。
            </p>
          </div>
          {user?.role !== "expert" && (
            <span className="rounded-full px-3 py-1 text-xs" style={{ backgroundColor: "var(--bg-surface)", color: "var(--ink-muted)" }}>
              切换顶部角色为“台里专家”可演示一键签批与实测回传
            </span>
          )}
        </div>

        {msg && (
          <div className="mt-3 rounded-xl px-3.5 py-2 text-xs font-medium" style={{ backgroundColor: "var(--accent-soft)", color: "var(--accent-strong)" }}>
            {msg}
          </div>
        )}

        <div className="surface-panel mt-4 p-3">
          {xlData ? (
            <XinglongAirmassChart slots={xlData.slots} dark={dark} height={210} />
          ) : null}
        </div>

        <div className="mt-4 max-h-[260px] space-y-1.5 overflow-y-auto pr-1">
          {xlData?.slots.slice(0, 14).map((s) => (
            <div key={s.slot_id} className="surface-panel flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-xs tabular-nums">
              <div className="flex flex-wrap items-center gap-3">
                <span className="font-mono-code font-semibold">{s.slot_id}</span>
                <span className="font-mono-code">{s.toi_id}</span>
                <span style={{ color: "var(--ink-secondary)" }}>{s.window_start_utc.slice(0, 16)} UTC</span>
                <span style={{ color: "var(--ink-muted)" }}>Airmass {s.min_airmass} · MaxAlt {s.max_alt_deg}°</span>
              </div>
              <div className="flex items-center gap-2">
                <StatusPill status={s.obs_status} />
                {user?.role === "expert" && s.obs_status === "AVAILABLE" && (
                  <Tooltip label="专家签批排入本周实拍">
                    <button
                      type="button"
                      onClick={() => handleApprove(s.toi_id)}
                      className="interactive-btn inline-flex items-center gap-1 rounded-full px-3 py-1 text-[11px] font-medium"
                      style={{ backgroundColor: "var(--accent)", color: "var(--accent-ink)" }}
                    >
                      <IconCheck size={12} />
                      <span>签批实拍</span>
                    </button>
                  </Tooltip>
                )}
                {user?.role === "expert" && s.obs_status === "OBS_SCHEDULED" && (
                  <button
                    type="button"
                    onClick={() => handleSimulateCallback(s.slot_id, s.toi_id)}
                    className="interactive-btn rounded-full px-3 py-1 text-[11px] font-medium"
                    style={{ backgroundColor: "var(--info-soft)", color: "var(--info)" }}
                  >
                    模拟实测回传
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Leaderboards & Credit Ledger */}
      <div className="grid gap-5 lg:grid-cols-12">
        <section className="surface-card p-5 lg:col-span-5">
          <h3 className="mb-3 text-sm font-semibold">主赛 & 猎假公开榜</h3>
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
                <span className="font-mono-code font-semibold" style={{ color: "var(--accent-strong)" }}>
                  {u.public_score}
                </span>
              </div>
            ))}
          </div>
        </section>

        <section className="surface-card p-5 lg:col-span-7">
          <h3 className="mb-3 text-sm font-semibold">可追溯联合署名贡献账本</h3>
          <div className="space-y-2">
            {board?.credit_ledger.map((c) => (
              <div key={c.id} className="surface-panel flex flex-col gap-1 px-3.5 py-2.5 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-mono-code font-semibold">{c.toi_id} · {c.contributor}</span>
                  <div className="flex items-center gap-2 tabular-nums">
                    <span className="rounded-full px-2 py-0.5 text-[11px]" style={{ backgroundColor: "var(--bg-elevated)" }}>
                      {c.role}
                    </span>
                    <span className="font-mono-code font-semibold" style={{ color: "var(--accent-strong)" }}>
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
    </div>
  );
};

