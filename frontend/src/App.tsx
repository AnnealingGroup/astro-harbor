import React, { useEffect, useState } from "react";
import { api, FunnelOverview, PublicUser } from "./api/client";
import {
  IconBrandOrbit,
  IconCheck,
  IconCompass,
  IconCopy,
  IconMoon,
  IconShieldCheck,
  IconSun,
  IconTelescope,
  IconTerminal,
  IconWaveform,
  IconX,
} from "./components/icons/Icons";
import { PillSelect, Tooltip } from "./components/ui/Controls";
import { AttackArenaView } from "./views/AttackArenaView";
import { ObservatoryView } from "./views/ObservatoryView";
import { OverviewView } from "./views/OverviewView";
import { WorkbenchView } from "./views/WorkbenchView";

type TabId = "overview" | "workbench" | "attack" | "observatory";

export const App: React.FC = () => {
  const [tab, setTab] = useState<TabId>("overview");
  const [dark, setDark] = useState<boolean>(false);
  const [role, setRole] = useState<"contestant" | "skeptic" | "expert">("contestant");
  const [user, setUser] = useState<PublicUser | null>(null);
  const [apiKey, setApiKey] = useState<string>("");
  const [funnel, setFunnel] = useState<FunnelOverview | null>(null);
  const [workbenchToi, setWorkbenchToi] = useState<string>("TOI-3793.01");
  const [skillModalOpen, setSkillModalOpen] = useState(false);
  const [skillMd, setSkillMd] = useState<string>("");
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
  }, [dark]);

  const switchRole = async (r: "contestant" | "skeptic" | "expert") => {
    setRole(r);
    try {
      const res = await api.demoSwitch(r);
      setUser(res.user);
      setApiKey(res.api_key);
    } catch {
      // ignore during initial boot
    }
  };

  useEffect(() => {
    switchRole("contestant");
    api.getFunnel().then(setFunnel).catch(() => {});
  }, []);

  const openSkillModal = async () => {
    setSkillModalOpen(true);
    if (!skillMd) {
      const md = await api.getSkillMd();
      setSkillMd(md);
    }
  };

  const copyAgentPrompt = async () => {
    const snippet = `请读取 ${window.location.origin}/api/v1/skill.md 并使用 API Key 接入 AstroHarbor《Gaia.AI 寻找新行星》比赛，先完成 Gate A 盲测认证，再认领 Week 1 长尾 TOI 开展多源排假与复跑提交。`;
    await navigator.clipboard.writeText(snippet);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const navItems: { id: TabId; label: string; icon: React.ReactNode }[] = [
    { id: "overview", label: "星海总览", icon: <IconCompass size={15} /> },
    { id: "workbench", label: "证据工作台", icon: <IconWaveform size={15} /> },
    { id: "attack", label: "猎假擂台", icon: <IconShieldCheck size={15} /> },
    { id: "observatory", label: "兴隆 VaaS & 榜单", icon: <IconTelescope size={15} /> },
  ];

  return (
    <div className="min-h-screen pb-14">
      {/* Top frameless sticky bar */}
      <header
        className="sticky top-0 z-40 backdrop-blur-md"
        style={{ backgroundColor: dark ? "oklch(0.165 0.008 65 / 0.86)" : "oklch(0.978 0.008 78 / 0.86)" }}
      >
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-6">
            <button
              type="button"
              onClick={() => setTab("overview")}
              className="interactive-btn flex items-center gap-2.5 text-left"
            >
              <span
                className="flex h-8 w-8 items-center justify-center rounded-xl"
                style={{ backgroundColor: "var(--accent-soft)", color: "var(--accent-strong)" }}
              >
                <IconBrandOrbit size={18} />
              </span>
              <div>
                <div className="text-sm font-semibold tracking-tight">AstroHarbor</div>
                <div className="text-[10px]" style={{ color: "var(--ink-muted)" }}>
                  科学验证竞技场
                </div>
              </div>
            </button>

            <nav className="flex flex-wrap items-center gap-1 rounded-full p-1" style={{ backgroundColor: "var(--bg-surface)" }}>
              {navItems.map((n) => {
                const active = tab === n.id;
                return (
                  <button
                    key={n.id}
                    type="button"
                    onClick={() => setTab(n.id)}
                    className="interactive-btn inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium"
                    style={{
                      backgroundColor: active ? "var(--bg-elevated)" : "transparent",
                      color: active ? "var(--ink-primary)" : "var(--ink-secondary)",
                      boxShadow: active ? "var(--shadow-soft)" : "none",
                    }}
                  >
                    {n.icon}
                    <span>{n.label}</span>
                  </button>
                );
              })}
            </nav>
          </div>

          <div className="flex items-center gap-2.5">
            {user && (
              <span className="hidden rounded-full px-3 py-1 text-xs tabular-nums sm:inline-flex" style={{ backgroundColor: "var(--bg-surface)", color: "var(--ink-secondary)" }}>
                积分 <strong className="ml-1 font-mono-code" style={{ color: "var(--ink-primary)" }}>{user.public_score}</strong>
              </span>
            )}

            <PillSelect
              ariaLabel="切换演示身份"
              value={role}
              onChange={(v) => switchRole(v as "contestant" | "skeptic" | "expert")}
              options={[
                { value: "contestant", label: "参赛者（林栖 + AI）" },
                { value: "skeptic", label: "猎假侦探（沈星）" },
                { value: "expert", label: "台里专家（兴隆站）" },
              ]}
            />

            <Tooltip label="获取 Agent 一键接入协议">
              <button
                type="button"
                aria-label="获取 Agent 一键接入协议"
                onClick={openSkillModal}
                className="interactive-btn flex h-8 w-8 items-center justify-center rounded-full"
                style={{ backgroundColor: "var(--bg-surface)", color: "var(--ink-primary)" }}
              >
                <IconTerminal size={15} />
              </button>
            </Tooltip>

            <Tooltip label={dark ? "切换暖纸浅色" : "切换深空暖墨"}>
              <button
                type="button"
                aria-label="切换色彩模式"
                onClick={() => setDark((d) => !d)}
                className="interactive-btn flex h-8 w-8 items-center justify-center rounded-full"
                style={{ backgroundColor: "var(--bg-surface)", color: "var(--ink-primary)" }}
              >
                {dark ? <IconSun size={15} /> : <IconMoon size={15} />}
              </button>
            </Tooltip>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="mx-auto max-w-7xl px-4 pt-4 sm:px-6">
        {tab === "overview" && (
          <OverviewView
            funnel={funnel}
            user={user}
            dark={dark}
            onOpenWorkbench={(toiId) => {
              if (toiId) setWorkbenchToi(toiId);
              setTab("workbench");
            }}
            onOpenSkillModal={openSkillModal}
          />
        )}
        {tab === "workbench" && (
          <WorkbenchView initialToiId={workbenchToi} apiKey={apiKey} user={user} dark={dark} />
        )}
        {tab === "attack" && (
          <AttackArenaView apiKey={apiKey} user={user} onRefreshUser={() => switchRole(role)} />
        )}
        {tab === "observatory" && (
          <ObservatoryView apiKey={apiKey} user={user} dark={dark} />
        )}
      </main>

      {/* Click-outside-to-close Agent Skill Modal */}
      {skillModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 backdrop-blur-sm"
          style={{ backgroundColor: "oklch(0 0 0 / 0.35)" }}
          onClick={() => setSkillModalOpen(false)}
        >
          <div
            className="surface-float w-full max-w-2xl space-y-4 p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-semibold">AI 分身与 CLI 一键接入协议</h3>
                <p className="text-xs" style={{ color: "var(--ink-secondary)" }}>
                  将接入指令发给你的智能体或终端 CLI，沙箱评测在服务端断网自动完成
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={copyAgentPrompt}
                  className="interactive-btn inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-medium"
                  style={{ backgroundColor: "var(--accent)", color: "var(--accent-ink)" }}
                >
                  {copied ? <IconCheck size={14} /> : <IconCopy size={14} />}
                  <span>{copied ? "已复制接入指令" : "复制接入指令"}</span>
                </button>
                <button
                  type="button"
                  aria-label="关闭弹窗"
                  onClick={() => setSkillModalOpen(false)}
                  className="interactive-btn flex h-8 w-8 items-center justify-center rounded-full"
                  style={{ backgroundColor: "var(--bg-surface)", color: "var(--ink-secondary)" }}
                >
                  <IconX size={15} />
                </button>
              </div>
            </div>

            <div className="surface-panel space-y-2 p-3.5 text-xs">
              <div className="font-medium">CLI 快速命令</div>
              <pre className="font-mono-code overflow-x-auto text-[11px]" style={{ color: "var(--ink-secondary)" }}>
{`astro batch list
astro batch claim 1 --track gate_b --toi TOI-3793.01 --out ./work
astro verify --verdict ./work/verdict.json --script ./work/reproduce.py
astro submit --track gate_b --verdict ./work/verdict.json --script ./work/reproduce.py`}
              </pre>
            </div>

            <div className="surface-panel max-h-[260px] overflow-y-auto p-3.5">
              <pre className="font-mono-code whitespace-pre-wrap text-[11px] leading-relaxed" style={{ color: "var(--ink-secondary)" }}>
                {skillMd || "正在加载 /api/v1/skill.md ..."}
              </pre>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default App;
