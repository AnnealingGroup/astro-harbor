import React, { useEffect, useState } from "react";
import { api, FunnelOverview, PublicUser, ToiDossier } from "../api/client";
import { GaiaRvPhaseChart, TessLightcurveChart } from "../components/charts/AstroCharts";
import { IconBolt, IconCheck, IconCompass, IconPlay, IconTelescope } from "../components/icons/Icons";
import { StatusPill } from "../components/ui/Controls";

export const OverviewView: React.FC<{
  funnel: FunnelOverview | null;
  user: PublicUser | null;
  dark: boolean;
  onOpenWorkbench: (toiId?: string) => void;
  onOpenSkillModal: () => void;
}> = ({ funnel, dark, onOpenWorkbench, onOpenSkillModal }) => {
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [demoDossier, setDemoDossier] = useState<ToiDossier | null>(null);

  useEffect(() => {
    api.getDossier("TOI-3793.01").then(setDemoDossier).catch(() => {});
  }, []);

  const total = funnel?.macro_tess_total ?? 5322;
  const segments = [
    { label: "一键初筛排除 (~10%)", val: funnel?.auto_screened_10pct ?? 538, color: "#9c9488" },
    { label: "长尾复杂悬案池", val: funnel?.longtail_complex_pool ?? 3840, color: "#0072B2" },
    { label: "Gaia DR4 新增线索", val: funnel?.gaia_dr4_new_clues ?? 146, color: "#009E73" },
    { label: "LAMOST DR11 覆盖 (282 颗 ExoFOP 记录=0)", val: funnel?.lamost_dr11_covered ?? 821, color: "#CC79A7" },
    { label: "兴隆下周实拍窗口 (36 星 / 44 窗口)", val: funnel?.xinglong_weekly_windows ?? 44, color: "#D55E00" },
  ];
  const segSum = segments.reduce((acc, s) => acc + s.val, 0);

  return (
    <div className="space-y-6">
      {/* Compact Hero + Proportional Segmented Funnel */}
      <section className="surface-card p-6 sm:p-7">
        <div className="flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
          <div className="max-w-2xl space-y-2">
            <div className="inline-flex items-center gap-2 rounded-full px-3 py-1 text-xs font-medium" style={{ backgroundColor: "var(--accent-soft)", color: "var(--accent-strong)" }}>
              <IconCompass size={14} />
              <span>《Gaia.AI 寻找新行星》 · 双轨科学验证竞技场</span>
            </div>
            <h1 className="text-2xl font-semibold tracking-tight sm:text-[26px]" style={{ color: "var(--ink-primary)" }}>
              清查 NASA TESS {total.toLocaleString()} 颗未确认行星悬案
            </h1>
            <p className="text-sm leading-relaxed" style={{ color: "var(--ink-secondary)" }}>
              融合 12 月 2 日发布的 Gaia DR4 天测与轨道数据、LAMOST DR11 历史光谱档案及兴隆观测站实拍窗口。所有结论由断网沙箱与公开验算程序复跑裁决，不靠主观打分。
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => onOpenWorkbench("TOI-3793.01")}
              className="interactive-btn inline-flex items-center gap-2 rounded-full px-4 py-2 text-xs font-medium"
              style={{ backgroundColor: "var(--accent)", color: "var(--accent-ink)" }}
            >
              <IconPlay size={14} />
              <span>进入证据工作台</span>
            </button>
            <button
              type="button"
              onClick={onOpenSkillModal}
              className="interactive-btn inline-flex items-center gap-2 rounded-full px-4 py-2 text-xs font-medium"
              style={{ backgroundColor: "var(--bg-surface)", color: "var(--ink-primary)" }}
            >
              <IconBolt size={14} />
              <span>接入 AI 分身 / CLI</span>
            </button>
          </div>
        </div>

        {/* Proportional in-cell segment visualization */}
        <div className="mt-6 space-y-2.5">
          <div className="flex h-3 w-full overflow-hidden rounded-full" style={{ backgroundColor: "var(--bg-surface)" }}>
            {segments.map((seg) => (
              <div
                key={seg.label}
                title={`${seg.label}: ${seg.val}`}
                style={{
                  width: `${Math.max(2, (seg.val / segSum) * 100)}%`,
                  backgroundColor: seg.color,
                  opacity: 0.85,
                }}
              />
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 text-xs" style={{ color: "var(--ink-secondary)" }}>
            {segments.map((seg) => (
              <span key={seg.label} className="inline-flex items-center gap-1.5 tabular-nums">
                <span className="h-2 w-2 rounded-full" style={{ backgroundColor: seg.color }} />
                <span>{seg.label}</span>
                <strong className="font-semibold" style={{ color: "var(--ink-primary)" }}>
                  {seg.val.toLocaleString()}
                </strong>
              </span>
            ))}
          </div>
        </div>
      </section>

      {/* 60-Second Interactive Case Walkthrough: TOI-3793.01 */}
      <section className="surface-card p-6 sm:p-7">
        <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
          <div className="space-y-1">
            <div className="flex items-center gap-2.5">
              <h2 className="text-base font-semibold" style={{ color: "var(--ink-primary)" }}>
                60 秒示范破案：TOI-3793.01（假行星还是食双星？）
              </h2>
              <StatusPill status="FP_EB" />
            </div>
            <p className="text-xs" style={{ color: "var(--ink-secondary)" }}>
              点击下方三步切换观测证据，直观看见 AI 与公众如何逐层翻盘（Gaia DR4 编号 <span className="font-mono-code">4660123456789012345</span> · ExoFOP 光谱上传记录 = 0）
            </p>
          </div>
          <div className="inline-flex rounded-full p-1" style={{ backgroundColor: "var(--bg-surface)" }}>
            {[
              { id: 1 as const, label: "1. TESS 疑似凌星" },
              { id: 2 as const, label: "2. 叠 Gaia 17次 RV" },
              { id: 3 as const, label: "3. LAMOST 21夜实锤" },
            ].map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => setStep(s.id)}
                className="interactive-btn rounded-full px-3 py-1.5 text-xs font-medium"
                style={{
                  backgroundColor: step === s.id ? "var(--bg-elevated)" : "transparent",
                  color: step === s.id ? "var(--ink-primary)" : "var(--ink-secondary)",
                  boxShadow: step === s.id ? "var(--shadow-soft)" : "none",
                }}
              >
                {s.label}
              </button>
            ))}
          </div>
        </div>

        <div className="mt-5 grid gap-5 lg:grid-cols-12">
          <div className="surface-panel p-4 lg:col-span-7">
            {demoDossier ? (
              step === 1 ? (
                <TessLightcurveChart odd={demoDossier.tess_folded.odd} even={demoDossier.tess_folded.even} dark={dark} height={240} />
              ) : (
                <GaiaRvPhaseChart
                  gaiaPoints={demoDossier.gaia_dr4.rv_epochs}
                  lamostPoints={step === 3 ? demoDossier.lamost_nights : []}
                  dark={dark}
                  height={240}
                />
              )
            ) : (
              <div className="flex h-[240px] items-center justify-center text-xs" style={{ color: "var(--ink-muted)" }}>
                正在载入 TOI-3793.01 示范曲线...
              </div>
            )}
          </div>

          <div className="flex flex-col justify-between space-y-4 lg:col-span-5">
            <div className="surface-panel space-y-3 p-4">
              {step === 1 && (
                <>
                  <div className="text-xs font-semibold" style={{ color: "var(--info)" }}>阶段一 · 单看 TESS 光变极易误判</div>
                  <p className="text-xs leading-relaxed" style={{ color: "var(--ink-secondary)" }}>
                    TESS 测到周期 <span className="font-mono-code">4.215 d</span>、深约 <span className="font-mono-code">9800 ppm</span> 的周期性变暗，单凭光变曲线极像一颗热木星候选体，因此积压在未确认列表里。
                  </p>
                </>
              )}
              {step === 2 && (
                <>
                  <div className="text-xs font-semibold" style={{ color: "var(--danger)" }}>阶段二 · 叠加 Gaia DR4 17 次径向速度露馅</div>
                  <p className="text-xs leading-relaxed" style={{ color: "var(--ink-secondary)" }}>
                    Gaia DR4 在同周期下给出半振幅 <span className="font-mono-code">K = 28.4 km/s</span> 的大幅摆动（对应伴星最小质量 <span className="font-mono-code">&gt; 0.24 M_sun</span>），远超行星质量极限，直接指向恒星食双星。
                  </p>
                </>
              )}
              {step === 3 && (
                <>
                  <div className="text-xs font-semibold" style={{ color: "var(--accent-strong)" }}>阶段三 · LAMOST DR11 21 夜公开光谱独立复核</div>
                  <p className="text-xs leading-relaxed" style={{ color: "var(--ink-secondary)" }}>
                    虽然 ExoFOP 官网至今显示 0 条上传记录，但 LAMOST DR11 早已存有 21 夜高质量光谱，跨夜测得 <span className="font-mono-code">ΔRV ≈ 54 km/s</span>，与 Gaia DR4 轨道完美互证，100% 坐实食双星假阳性。
                  </p>
                </>
              )}

              <div className="grid grid-cols-3 gap-2 pt-2 text-xs tabular-nums">
                <div className="rounded-xl p-2.5" style={{ backgroundColor: "var(--bg-elevated)" }}>
                  <div className="text-[11px]" style={{ color: "var(--ink-muted)" }}>Gaia RV</div>
                  <div className="font-mono-code font-semibold">17 次 · 28.4 km/s</div>
                </div>
                <div className="rounded-xl p-2.5" style={{ backgroundColor: "var(--bg-elevated)" }}>
                  <div className="text-[11px]" style={{ color: "var(--ink-muted)" }}>LAMOST</div>
                  <div className="font-mono-code font-semibold">21 夜档案</div>
                </div>
                <div className="rounded-xl p-2.5" style={{ backgroundColor: "var(--bg-elevated)" }}>
                  <div className="text-[11px]" style={{ color: "var(--ink-muted)" }}>ExoFOP 上传</div>
                  <div className="font-mono-code font-semibold">0 条</div>
                </div>
              </div>
            </div>

            <div className="surface-panel flex items-center justify-between p-4 text-xs">
              <div className="space-y-0.5">
                <div className="font-medium" style={{ color: "var(--ink-primary)" }}>双轨赛制：先认证、再逐星破案</div>
                <div style={{ color: "var(--ink-muted)" }}>Gate A 过 10 颗匿名盲测 → Gate B 认领单星进入兴隆排期</div>
              </div>
              <button
                type="button"
                onClick={() => onOpenWorkbench("TOI-3793.01")}
                className="interactive-btn inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 font-medium"
                style={{ backgroundColor: "var(--accent-soft)", color: "var(--accent-strong)" }}
              >
                <IconTelescope size={14} />
                <span>细查此星</span>
              </button>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
};

