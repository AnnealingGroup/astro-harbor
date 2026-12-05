import React, { useEffect, useState } from "react";
import { api, PublicUser, StreamSubmissionEvent, ToiDossier, ToiSummary } from "../api/client";
import { GaiaRvPhaseChart, LamostSpectrumChart, TessLightcurveChart } from "../components/charts/AstroCharts";
import { IconBolt, IconTrophy, IconUpload, IconWaveform } from "../components/icons/Icons";
import { OrbitalTransitCanvas } from "../components/space/OrbitalTransitCanvas";
import { PillSelect, StatusPill, Tooltip } from "../components/ui/Controls";

export const WorkbenchView: React.FC<{
  initialToiId?: string;
  user: PublicUser | null;
  dark: boolean;
  lastSubmitEvt: StreamSubmissionEvent | null;
  onOpenSubmitModal: (track: "gate_a" | "gate_b", dossier: ToiDossier | null) => void;
}> = ({ initialToiId, user, dark, lastSubmitEvt, onOpenSubmitModal }) => {
  const [targets, setTargets] = useState<ToiSummary[]>([]);
  const [filter, setFilter] = useState<string>("all");
  const [selectedId, setSelectedId] = useState<string>(initialToiId || "");
  const [dossier, setDossier] = useState<ToiDossier | null>(null);
  const [selectedObsid, setSelectedObsid] = useState<string>("");
  const [spectrumPts, setSpectrumPts] = useState<[number, number][]>([]);

  useEffect(() => {
    api.getTargets().then((rows) => {
      setTargets(rows);
      if (initialToiId) {
        setSelectedId(initialToiId);
      } else if (rows.length > 0 && !selectedId) {
        setSelectedId(rows[0].toi_id);
      }
    });
  }, [initialToiId]);

  useEffect(() => {
    if (!selectedId) return;
    let active = true;
    setDossier(null);
    setSpectrumPts([]);
    setSelectedObsid("");
    api.getDossier(selectedId).then((d) => {
      if (!active) return;
      setDossier(d);
      if (d.lamost_nights.length > 0) {
        setSelectedObsid(d.lamost_nights[0].obsid);
      }
    });
    return () => {
      active = false;
    };
  }, [selectedId]);

  // Refresh dossier automatically after modal submission completes
  useEffect(() => {
    if (!lastSubmitEvt || !selectedId) return;
    if (lastSubmitEvt.status !== "QUEUED" && lastSubmitEvt.status !== "RUNNING") {
      api.getDossier(selectedId).then(setDossier).catch(() => {});
    }
  }, [lastSubmitEvt, selectedId]);

  useEffect(() => {
    if (
      !selectedId ||
      !selectedObsid ||
      !dossier ||
      dossier.target.toi_id !== selectedId ||
      !dossier.lamost_nights.some((n) => n.obsid === selectedObsid)
    ) {
      return;
    }
    let active = true;
    api.getLamostSpectrum(selectedId, selectedObsid).then((res) => {
      if (active) setSpectrumPts(res.points);
    });
    return () => {
      active = false;
    };
  }, [selectedId, selectedObsid, dossier]);

  const filteredTargets = targets.filter((t) => {
    if (filter === "zero_lamost") return t.lamost_n_nights === 0;
    if (filter === "challenge") return t.status === "CHALLENGE_WINDOW";
    if (filter === "confirmed") return t.status === "CROSS_CONFIRMED" || t.status === "VERIFIED_PHYSICAL";
    return true;
  });

  const rvVals = dossier?.gaia_dr4.rv_epochs.map((r) => r.rv_kms) ?? [];
  const kEst = rvVals.length >= 2 ? 0.5 * (Math.max(...rvVals) - Math.min(...rvVals)) : dossier?.gaia_dr4.meta.rv_semi_amp_kms ?? 0;

  return (
    <div className="grid gap-5 lg:grid-cols-12">
      {/* Left compact TOI list */}
      <aside className="surface-card flex flex-col p-4 lg:col-span-4">
        <div className="flex items-center justify-between pb-3">
          <div className="text-sm font-semibold" style={{ color: "var(--ink-primary)" }}>
            本周工作包（{filteredTargets.length} 颗）
          </div>
          <PillSelect
            ariaLabel="筛选悬案状态"
            value={filter}
            onChange={setFilter}
            options={[
              { value: "all", label: "全部目标" },
              { value: "zero_lamost", label: "零光谱长尾" },
              { value: "challenge", label: "72h 挑战期" },
              { value: "confirmed", label: "已复核确认" },
            ]}
          />
        </div>

        <div className="max-h-[760px] space-y-1.5 overflow-y-auto pr-1">
          {filteredTargets.map((t) => {
            const active = t.toi_id === selectedId;
            return (
              <button
                key={t.toi_id}
                type="button"
                onClick={() => setSelectedId(t.toi_id)}
                className="interactive-btn w-full rounded-2xl p-3 text-left"
                style={{
                  backgroundColor: active ? "var(--accent-soft)" : "var(--bg-surface)",
                }}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono-code text-xs font-semibold" style={{ color: active ? "var(--accent-strong)" : "var(--ink-primary)" }}>
                    {t.toi_id}
                  </span>
                  <StatusPill status={t.status} />
                </div>
                <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] tabular-nums" style={{ color: "var(--ink-secondary)" }}>
                  <span>P={t.tess_period_days.toFixed(2)}d</span>
                  <span>深 {t.tess_depth_ppm.toFixed(0)} ppm</span>
                  <span>LAMOST {t.lamost_n_nights}夜</span>
                  <span>ExoFOP {t.exofop_spec_count}</span>
                </div>
              </button>
            );
          })}
        </div>
      </aside>

      {/* Right triple diagnostic workbench */}
      <section className="space-y-5 lg:col-span-8">
        {dossier ? (
          <>
            {/* Target header + live orbital telemetry + upload submit actions */}
            <div className="surface-card p-5">
              <div className="grid items-center gap-4 lg:grid-cols-12">
                <div className="space-y-2.5 lg:col-span-7">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <h2 className="font-mono-code text-lg font-semibold" style={{ color: "var(--ink-primary)" }}>
                      {dossier.target.toi_id}
                    </h2>
                    <StatusPill status={dossier.target.status} />
                    {dossier.target.is_demo_benchmark && (
                      <span className="rounded-full px-2.5 py-0.5 text-[11px] font-medium" style={{ backgroundColor: "var(--info-soft)", color: "var(--info)" }}>
                        标准示范标杆
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs tabular-nums" style={{ color: "var(--ink-secondary)" }}>
                    <span>Gaia DR4: <code className="font-mono-code">{dossier.target.gaia_dr4_source_id}</code></span>
                    <span>NSS 解: <code className="font-mono-code">{dossier.gaia_dr4.meta.nss_solution_type || "NONE"}</code></span>
                    <span>10″内邻星: {dossier.gaia_dr4.neighbors.length} 颗</span>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <Tooltip label="上传本星 reproduce.py + verdict.json，或填入示范脚本后核验打分">
                      <button
                        type="button"
                        disabled={!user}
                        onClick={() => onOpenSubmitModal("gate_b", dossier)}
                        className="interactive-btn inline-flex items-center gap-2 rounded-full px-4 py-2 text-xs font-medium"
                        style={{ backgroundColor: "var(--accent)", color: "var(--accent-ink)" }}
                      >
                        <IconUpload size={14} />
                        <span>上传 / 提交验算</span>
                      </button>
                    </Tooltip>
                    <button
                      type="button"
                      disabled={!user}
                      onClick={() => onOpenSubmitModal("gate_a", dossier)}
                      className="interactive-btn inline-flex items-center gap-1.5 rounded-full px-3.5 py-2 text-xs font-medium"
                      style={{ backgroundColor: "var(--bg-surface)", color: "var(--ink-primary)" }}
                    >
                      <IconTrophy size={13} />
                      <span>Gate A 盲测打榜</span>
                    </button>
                  </div>
                </div>

                <div className="surface-panel overflow-hidden lg:col-span-5">
                  <OrbitalTransitCanvas
                    toiId={dossier.target.toi_id}
                    periodDays={dossier.target.tess_period_days}
                    depthPpm={dossier.target.tess_depth_ppm}
                    rvSemiAmpKms={kEst}
                    nssType={dossier.gaia_dr4.meta.nss_solution_type || "NONE"}
                    neighborCount={dossier.gaia_dr4.neighbors.length}
                    dark={dark}
                    height={145}
                  />
                </div>
              </div>

              {lastSubmitEvt && lastSubmitEvt.status !== "QUEUED" && lastSubmitEvt.status !== "RUNNING" && (
                <div className="surface-panel mt-3.5 flex flex-wrap items-center justify-between gap-3 p-3 text-xs">
                  <div className="flex items-center gap-2">
                    <IconBolt size={14} style={{ color: "var(--accent-strong)" }} />
                    <span className="font-medium">最新沙箱回执（提交 #{lastSubmitEvt.submission_id}）：</span>
                    <StatusPill status={lastSubmitEvt.status} />
                  </div>
                  <div className="flex flex-wrap items-center gap-3 font-mono-code tabular-nums" style={{ color: "var(--ink-secondary)" }}>
                    <span>积分变动: {(lastSubmitEvt.score_delta ?? 0) >= 0 ? `+${lastSubmitEvt.score_delta}` : lastSubmitEvt.score_delta}</span>
                    {lastSubmitEvt.verification?.execution_time_sec && <span>耗时: {lastSubmitEvt.verification.execution_time_sec}s</span>}
                  </div>
                </div>
              )}
            </div>

            {/* Triple Scientific Diagnostic Charts */}
            <div className="grid gap-5 md:grid-cols-2">
              <div className="surface-card p-4">
                <div className="mb-1 flex items-center justify-between text-xs">
                  <span className="font-semibold">TESS 奇偶次折叠光变曲线</span>
                  <span className="tabular-nums" style={{ color: "var(--ink-muted)" }}>P={dossier.target.tess_period_days}d</span>
                </div>
                <TessLightcurveChart odd={dossier.tess_folded.odd} even={dossier.tess_folded.even} dark={dark} height={205} />
              </div>

              <div className="surface-card p-4">
                <div className="mb-1 flex items-center justify-between text-xs">
                  <span className="font-semibold">Gaia DR4 + LAMOST 径向速度曲线</span>
                  <span className="tabular-nums" style={{ color: "var(--ink-muted)" }}>
                    Gaia {dossier.gaia_dr4.rv_epochs.length} 次 · K={dossier.gaia_dr4.meta.rv_semi_amp_kms ?? 0} km/s
                  </span>
                </div>
                <GaiaRvPhaseChart
                  gaiaPoints={dossier.gaia_dr4.rv_epochs}
                  lamostPoints={dossier.lamost_nights}
                  dark={dark}
                  height={205}
                />
              </div>
            </div>

            {/* Lazy per-night LAMOST spectrum viewer */}
            <div className="surface-card p-4">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-semibold">
                  <IconWaveform size={15} />
                  <span>LAMOST DR11 逐夜光谱检查（按夜懒加载）</span>
                </div>
                {dossier.lamost_nights.length > 0 && (
                  <PillSelect
                    ariaLabel="选择观测夜光谱"
                    value={selectedObsid}
                    onChange={setSelectedObsid}
                    options={dossier.lamost_nights.map((n) => ({
                      value: n.obsid,
                      label: `${n.obsid} (SNR ${n.snr} · ${n.quality_flag})`,
                    }))}
                  />
                )}
              </div>
              {dossier.lamost_nights.length === 0 ? (
                <div className="surface-panel flex h-[150px] flex-col items-center justify-center gap-1 text-center text-xs" style={{ color: "var(--ink-muted)" }}>
                  <span>该长尾目标在 LAMOST DR11 档案中暂无光谱覆盖（lamost_n_nights = 0）</span>
                  <span>动态数据源探针已自动兼容零光谱提交，请结合 TESS 与 Gaia DR4 邻星/天测指标排查</span>
                </div>
              ) : (
                <LamostSpectrumChart points={spectrumPts} obsid={selectedObsid} dark={dark} height={200} />
              )}
            </div>

            {/* Existing submissions & evidence trail */}
            {dossier.submissions.length > 0 && (
              <div className="surface-card space-y-2.5 p-4">
                <div className="text-xs font-semibold">历史可复跑证据卡</div>
                {dossier.submissions.map((s) => (
                  <div key={s.id} className="surface-panel flex flex-col gap-1.5 p-3 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-mono-code font-medium">提交 #{s.id} · 质量分 {(s.public_reward * 100).toFixed(1)}</span>
                      <div className="flex items-center gap-2">
                        {s.verdict_item && <StatusPill status={s.verdict_item.verdict} />}
                        <StatusPill status={s.status} />
                      </div>
                    </div>
                    {s.verdict_item && (
                      <p className="leading-relaxed" style={{ color: "var(--ink-secondary)" }}>
                        {s.verdict_item.evidence?.rejection_or_support_reason}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            )}
          </>
        ) : (
          <div className="surface-card flex h-[400px] items-center justify-center text-xs" style={{ color: "var(--ink-muted)" }}>
            正在载入三联多源观测数据...
          </div>
        )}
      </section>
    </div>
  );
};
