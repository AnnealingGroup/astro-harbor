import React, { useEffect, useState } from "react";
import { api, FunnelOverview, PublicUser, ToiDossier, ToiSummary } from "../api/client";
import { GaiaRvPhaseChart, TessLightcurveChart } from "../components/charts/AstroCharts";
import { IconBolt, IconCheck, IconCompass, IconCopy, IconPlay, IconShieldCheck, IconTelescope, IconTrophy } from "../components/icons/Icons";
import { OrbitalTransitCanvas } from "../components/space/OrbitalTransitCanvas";
import { SkyMapCanvas } from "../components/space/SkyMapCanvas";
import { StatusPill } from "../components/ui/Controls";

const HERO_PRESETS = [
  {
    toiId: "TOI-3793.01",
    label: "TOI-3793.01 · 食双星假阳性",
    periodDays: 4.215,
    depthPpm: 9800,
    rvSemiAmpKms: 28.4,
    nssType: "SB1",
    neighborCount: 0,
  },
  {
    toiId: "TOI-4101.01",
    label: "TOI-4101.01 · 优先行星候选",
    periodDays: 3.842,
    depthPpm: 5400,
    rvSemiAmpKms: 0.14,
    nssType: "NONE",
    neighborCount: 0,
  },
  {
    toiId: "TOI-4108.01",
    label: "TOI-4108.01 · 邻星串光稀释",
    periodDays: 4.55,
    depthPpm: 6500,
    rvSemiAmpKms: 0.22,
    nssType: "NONE",
    neighborCount: 1,
  },
];

const STARTER_PROMPT_TEMPLATE = `我要参加盖亚大赛（Gaia AI4S），请你帮我安装 CLI 并完成参赛提交：

1. 安装 gaia-cli（Python 3.9+，零第三方依赖）：
   pip install https://astro.deltae.tech/cli/gaia_cli-0.1.0-py3-none-any.whl

2. 登录并查看开放赛道：
   gaia auth login --api-key <YOUR_API_KEY>
   gaia tracks

3. 开发与参赛提交：
   - 解题赛道（exoplanet-triage / compact-object-triage）：阅读 https://astro.deltae.tech/api/v1/skill.md 与 https://astro.deltae.tech/api/v1/protocol，编写两阶段确定性脚本 predict.py（--stage scout / --stage final），提交盲测：
     gaia submit --track exoplanet-triage ./predict.py --wait
     gaia submit --track compact-object-triage ./predict.py --wait
   - 出题赛道（author）：阅读 https://astro.deltae.tech/api/v1/task-authoring/spec 与样例 https://astro.deltae.tech/api/v1/task-authoring/minimal.zip，构建 Harbor 1.0 题目包（含 paper.md）并提交审核：
     gaia submit --track author ./my-task.zip --title "<题目名>" --wait

4. 查看评测进度与榜单：
   gaia status <id>              # 出题提交加 --type author
   gaia submissions
   榜单：https://astro.deltae.tech/api/v1/leaderboard 、https://astro.deltae.tech/api/v1/task-authoring/leaderboard`;

export const OverviewView: React.FC<{
  funnel: FunnelOverview | null;
  user: PublicUser | null;
  dark: boolean;
  oidcEnabled?: boolean;
  oidcLoginUrl?: string;
  onOpenWorkbench: (toiId?: string) => void;
  onOpenSkillModal: () => void;
  onOpenGateASubmit: () => void;
}> = ({ funnel, user, dark, oidcEnabled = true, oidcLoginUrl = "/api/v1/auth/oidc/login", onOpenWorkbench, onOpenSkillModal, onOpenGateASubmit }) => {
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [heroPresetIdx, setHeroPresetIdx] = useState(0);
  const [demoDossier, setDemoDossier] = useState<ToiDossier | null>(null);
  const [targets, setTargets] = useState<ToiSummary[]>([]);
  const [promptCopied, setPromptCopied] = useState(false);

  const handleCopyStarterPrompt = async () => {
    try {
      await navigator.clipboard.writeText(STARTER_PROMPT_TEMPLATE);
      setPromptCopied(true);
      setTimeout(() => setPromptCopied(false), 2200);
    } catch {
      // ignore clipboard fallback
    }
  };

  useEffect(() => {
    api.getDossier("TOI-3793.01").then(setDemoDossier).catch(() => {});
    api.getTargets().then(setTargets).catch(() => {});
  }, []);

  const total = funnel?.macro_tess_total ?? 5322;
  const heroSys = HERO_PRESETS[heroPresetIdx];
  const segments = [
    { label: "一键初筛排除 (~10%)", val: funnel?.auto_screened_10pct ?? 538, color: "#94a3b8" },
    { label: "待深度甄别候选池", val: funnel?.longtail_complex_pool ?? 3840, color: dark ? "#38BDF8" : "#0072B2" },
    { label: "Gaia DR4 新增线索", val: funnel?.gaia_dr4_new_clues ?? 146, color: dark ? "#34D399" : "#009E73" },
    { label: "LAMOST DR11 覆盖 (282 颗 ExoFOP 记录=0)", val: funnel?.lamost_dr11_covered ?? 821, color: dark ? "#F472B6" : "#CC79A7" },
    { label: "兴隆下周实拍窗口 (36 星 / 44 窗口)", val: funnel?.xinglong_weekly_windows ?? 44, color: dark ? "#F59E0B" : "#D55E00" },
  ];
  const segSum = segments.reduce((acc, s) => acc + s.val, 0);

  return (
    <div className="space-y-6">
      {/* Interstellar Hero Mission Console */}
      <section className="surface-card p-6 sm:p-7">
        <div className="grid items-center gap-6 lg:grid-cols-12">
          <div className="space-y-4 lg:col-span-7">
            <div
              className="inline-flex items-center gap-2 rounded-full px-3 py-1 text-xs font-medium"
              style={{ backgroundColor: "var(--accent-soft)", color: "var(--accent-strong)" }}
            >
              <span className="star-pulse h-2 w-2 rounded-full" style={{ backgroundColor: "var(--accent-strong)" }} />
              <IconCompass size={14} />
              <span>《Gaia.AI 寻找新行星》 · 深空协同观测与沙箱验证台</span>
            </div>

            <h1 className="text-2xl font-semibold tracking-tight sm:text-[28px]" style={{ color: "var(--ink-primary)" }}>
              TESS {total.toLocaleString()} 颗疑似系外行星中，哪些是真正的新世界？
            </h1>

            <p className="text-sm leading-relaxed" style={{ color: "var(--ink-secondary)" }}>
              融合 Gaia DR4 天测轨道、LAMOST DR11 巡天光谱与国家天文台兴隆站观测窗口，识破食双星与亮邻星伪装，用断网沙箱复跑筛出最值得实拍确认的新行星。
            </p>

            <div className="flex flex-wrap items-center gap-2.5 pt-1">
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
                onClick={onOpenGateASubmit}
                className="interactive-btn inline-flex items-center gap-2 rounded-full px-4 py-2 text-xs font-medium"
                style={{ backgroundColor: "var(--warn-soft)", color: "var(--warn)" }}
              >
                <IconTrophy size={14} />
                <span>Gate A 盲测算法打榜</span>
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

          {/* Live Keplerian Orbital & Transit Telemetry Canvas */}
          <div className="surface-panel overflow-hidden p-3 lg:col-span-5">
            <div className="mb-1.5 flex flex-wrap items-center justify-between gap-1.5 px-1">
              <span className="text-[11px] font-medium" style={{ color: "var(--ink-secondary)" }}>
                实时轨道与凌星光变遥测
              </span>
              <div className="flex flex-wrap gap-1">
                {HERO_PRESETS.map((p, idx) => (
                  <button
                    key={p.toiId}
                    type="button"
                    onClick={() => setHeroPresetIdx(idx)}
                    className="interactive-btn rounded-full px-2 py-0.5 text-[10px] font-medium"
                    style={{
                      backgroundColor: heroPresetIdx === idx ? "var(--accent-soft)" : "var(--bg-elevated)",
                      color: heroPresetIdx === idx ? "var(--accent-strong)" : "var(--ink-muted)",
                    }}
                  >
                    {p.toiId}
                  </button>
                ))}
              </div>
            </div>
            <OrbitalTransitCanvas
              toiId={heroSys.toiId}
              periodDays={heroSys.periodDays}
              depthPpm={heroSys.depthPpm}
              rvSemiAmpKms={heroSys.rvSemiAmpKms}
              nssType={heroSys.nssType}
              neighborCount={heroSys.neighborCount}
              dark={dark}
              height={208}
            />
          </div>
        </div>

        {/* Proportional in-cell mission funnel */}
        <div className="mt-6 space-y-2.5">
          <div className="flex h-2.5 w-full overflow-hidden rounded-full" style={{ backgroundColor: "var(--bg-surface)" }}>
            {segments.map((seg) => (
              <div
                key={seg.label}
                title={`${seg.label}: ${seg.val}`}
                style={{
                  width: `${Math.max(2, (seg.val / segSum) * 100)}%`,
                  backgroundColor: seg.color,
                  opacity: 0.9,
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

      {/* One-Click Starter Prompt Card (Plan C Fast Onboarding) */}
      <section className="surface-card p-5 sm:p-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold"
                style={{ backgroundColor: "var(--info-soft)", color: "var(--info)" }}
              >
                <IconBolt size={12} />
                开赛 3 步 · 一键复制 Prompt
              </span>
              <span className="text-xs font-medium" style={{ color: "var(--ink-secondary)" }}>
                astro-triage-bench v3.0 双赛道 · 两阶段 predict.py 直交（&le; 512 KB）
              </span>
            </div>
            <h2 className="text-base font-semibold" style={{ color: "var(--ink-primary)" }}>
              未登录也能立刻开跑：把开赛 Prompt 贴进 Claude Code / Cursor / Codex，生成 predict.py 后直接盲测上榜
            </h2>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleCopyStarterPrompt}
              className="interactive-btn inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-semibold"
              style={{ backgroundColor: "var(--accent)", color: "var(--accent-ink)" }}
            >
              {promptCopied ? <IconCheck size={14} /> : <IconCopy size={14} />}
              <span>{promptCopied ? "已复制开赛 Prompt" : "一键复制开赛 Prompt"}</span>
            </button>
            {!user && oidcEnabled && (
              <a
                href={oidcLoginUrl}
                className="interactive-btn inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-semibold"
                style={{ backgroundColor: "var(--info-soft)", color: "var(--info)" }}
              >
                <IconShieldCheck size={14} />
                <span>使用统一账号登录</span>
              </a>
            )}
            <button
              type="button"
              onClick={onOpenGateASubmit}
              className="interactive-btn inline-flex items-center gap-1.5 rounded-full px-3.5 py-2 text-xs font-medium"
              style={{ backgroundColor: "var(--bg-surface)", color: "var(--ink-primary)" }}
            >
              <IconTrophy size={14} />
              <span>提交 predict.py</span>
            </button>
          </div>
        </div>
        <pre
          className="surface-panel font-mono-code mt-3.5 whitespace-pre-wrap break-words p-3.5 text-[11.5px] leading-relaxed"
          style={{ color: "var(--ink-secondary)" }}
        >
          {STARTER_PROMPT_TEMPLATE}
        </pre>
      </section>

      {/* Interactive All-Sky RA/Dec Starfield Projection */}
      <section className="surface-card p-5 sm:p-6">
        <div className="mb-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-sm font-semibold" style={{ color: "var(--ink-primary)" }}>
              全天区待甄别行星候选星图（Week 1 · {targets.length} 颗实测坐标）
            </h2>
            <p className="text-xs" style={{ color: "var(--ink-muted)" }}>
              悬停光点查看赤经/赤纬与光谱覆盖状态，点击任意目标直达三联多源证据工作台
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3 text-[11px]" style={{ color: "var(--ink-secondary)" }}>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full" style={{ backgroundColor: "#34D399" }} /> 已复核/确认
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full" style={{ backgroundColor: "#F59E0B" }} /> 72h 挑战期
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full" style={{ backgroundColor: "#38BDF8" }} /> 已排兴隆实拍
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full" style={{ backgroundColor: "#FB7185" }} /> 已证伪翻盘
            </span>
          </div>
        </div>
        <div className="surface-panel overflow-hidden p-2">
          <SkyMapCanvas targets={targets} dark={dark} height={220} onSelectTarget={(id) => onOpenWorkbench(id)} />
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
              点击下方三步切换观测证据，直观看见 AI 与公众如何逐层翻盘（Gaia DR4 编号{" "}
              <span className="font-mono-code">4660123456789012345</span> · ExoFOP 光谱上传记录 = 0）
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
                  <div className="text-xs font-semibold" style={{ color: "var(--accent-strong)" }}>阶段一 · 单看 TESS 光变极易误判</div>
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
                  <div className="text-xs font-semibold" style={{ color: "var(--info)" }}>阶段三 · LAMOST DR11 21 夜公开光谱独立复核</div>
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
