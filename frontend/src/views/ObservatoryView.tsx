import { formatBeijingTime } from "../utils/time";
import React, { useEffect, useState } from "react";
import { api, PublicUser } from "../api/client";
import { XinglongAirmassChart } from "../components/charts/AstroCharts";
import { IconCheck, IconTelescope } from "../components/icons/Icons";
import { StatusPill, Tooltip } from "../components/ui/Controls";

export const ObservatoryView: React.FC<{
  apiKey: string;
  user: PublicUser | null;
  dark: boolean;
  onRefreshUser: () => void;
}> = ({ apiKey, user, dark, onRefreshUser }) => {
  const [xlData, setXlData] = useState<{ observatory: string; unique_stars: number; total_windows: number; slots: any[] } | null>(null);
  const [msg, setMsg] = useState("");

  const load = () => {
    api.getXinglongWindows().then(setXlData).catch(() => {});
  };

  useEffect(() => {
    load();
  }, []);

  const handleApprove = async (toiId: string) => {
    if (!user) return;
    try {
      await api.approveXinglong(toiId, apiKey);
      setMsg(`已签批 ${toiId} 进入兴隆观测队列`);
      load();
    } catch (e: any) {
      setMsg(e.message);
    }
  };

  const handleSimulateCallback = async (slotId: string, toiId: string) => {
    if (!user) return;
    try {
      const res = await api.callbackXinglong(
        { slot_id: slotId, confirmed_planet: true, measured_rv_k_kms: 0.12, notes: "兴隆 2.16m 实测 RV 摆动低于 0.2 km/s，支持行星候选。" },
        apiKey
      );
      const ptsMsg = res.settled_points > 0 ? `，已向 ${res.beneficiary} 结算实拍奖金 +${res.settled_points} 分并记入联合署名账本` : "";
      setMsg(`${toiId} 兴隆实测结果已回传${ptsMsg}`);
      load();
      onRefreshUser();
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
              基于兴隆台址（40.39°N, 117.58°E）实际星历计算夜间太阳高度角（&lt;-18°）与最小大气质量（Airmass ≤ 2.2），由专家一键签批进入实拍验证并自动结算科研赏金。
            </p>
          </div>
          {user?.role !== "expert" && (
            <span className="rounded-full px-3 py-1 text-xs" style={{ backgroundColor: "var(--bg-surface)", color: "var(--ink-muted)" }}>
              需认证观测站专家权限审批窗口并回传实测结果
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
            <XinglongAirmassChart slots={xlData.slots} dark={dark} height={220} />
          ) : null}
        </div>

        <div className="mt-4 max-h-[380px] space-y-1.5 overflow-y-auto pr-1">
          {xlData?.slots.slice(0, 18).map((s) => (
            <div key={s.slot_id} className="surface-panel flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-xs tabular-nums">
              <div className="flex flex-wrap items-center gap-3">
                <span className="font-mono-code font-semibold">{s.slot_id}</span>
                <span className="font-mono-code">{s.toi_id}</span>
                <span style={{ color: "var(--ink-secondary)" }}>{formatBeijingTime(s.window_start_utc)} (UTC+8)</span>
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
                    模拟实测回传（+150分结算）
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
};
