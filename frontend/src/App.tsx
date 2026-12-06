import React, { useEffect, useState } from "react";
import { api, FunnelOverview, PublicUser, StreamSubmissionEvent, ToiDossier } from "./api/client";
import {
  IconBookOpen,
  IconBrandOrbit,
  IconCheck,
  IconCompass,
  IconCopy,
  IconCpu,
  IconMoon,
  IconShieldCheck,
  IconSun,
  IconTelescope,
  IconTerminal,
  IconTrophy,
  IconUser,
  IconWaveform,
  IconX,
} from "./components/icons/Icons";
import { StarfieldCanvas } from "./components/space/StarfieldCanvas";
import { AccountModal } from "./components/ui/AccountModal";
import { Tooltip } from "./components/ui/Controls";
import { HelpDrawer } from "./components/ui/HelpDrawer";
import { MarkdownMath } from "./components/ui/MarkdownMath";
import { SubmissionModal } from "./components/ui/SubmissionModal";
import { AttackArenaView } from "./views/AttackArenaView";
import { LeaderboardView } from "./views/LeaderboardView";
import { ModelLeaderboardView } from "./views/ModelLeaderboardView";
import { ObservatoryView } from "./views/ObservatoryView";
import { OverviewView } from "./views/OverviewView";
import { TechniquesView } from "./views/TechniquesView";
import { WorkbenchView } from "./views/WorkbenchView";

type TabId = "overview" | "workbench" | "attack" | "observatory" | "techniques" | "models" | "leaderboard";

export const App: React.FC = () => {
  const [tab, setTab] = useState<TabId>("overview");
  const [dark, setDark] = useState<boolean>(true);
  const [user, setUser] = useState<PublicUser | null>(null);
  const [apiKey, setApiKey] = useState<string>("");
  const [demoSwitchEnabled, setDemoSwitchEnabled] = useState<boolean>(false);
  const [oidcEnabled, setOidcEnabled] = useState<boolean>(true);
  const [oidcLoginUrl, setOidcLoginUrl] = useState<string>("/api/v1/auth/oidc/login");
  const [funnel, setFunnel] = useState<FunnelOverview | null>(null);
  const [workbenchToi, setWorkbenchToi] = useState<string>("TOI-3793.01");

  const [skillModalOpen, setSkillModalOpen] = useState(false);
  const [helpDrawerOpen, setHelpDrawerOpen] = useState(false);
  const [accountModalOpen, setAccountModalOpen] = useState(false);
  const [skillMd, setSkillMd] = useState<string>("");
  const [copied, setCopied] = useState(false);

  const [submitModalOpen, setSubmitModalOpen] = useState(false);
  const [submitTrack, setSubmitTrack] = useState<"gate_a" | "gate_b">("gate_b");
  const [submitDossier, setSubmitDossier] = useState<ToiDossier | null>(null);
  const [lastSubmitEvt, setLastSubmitEvt] = useState<StreamSubmissionEvent | null>(null);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
  }, [dark]);

  const applySession = (u: PublicUser, key = "") => {
    setUser(u);
    if (key) {
      setApiKey(key);
    }
  };

  const switchRole = async (r: "contestant" | "skeptic" | "expert") => {
    try {
      const res = await api.demoSwitch(r);
      applySession(res.user, res.api_key);
    } catch {
      // ignore when demo role switching is disabled
    }
  };

  const refreshCurrentUser = async () => {
    try {
      const u = await api.getMe(apiKey || undefined);
      setUser(u);
    } catch {
      // keep existing state on transient error
    }
  };

  const logoutSession = async () => {
    try {
      await api.logout();
    } catch {
      // ignore transient logout errors
    }
    setUser(null);
    setApiKey("");
  };

  useEffect(() => {
    const bootAuth = async () => {
      try {
        localStorage.removeItem("astro_harbor_api_key");
      } catch {
        // ignore storage access errors
      }
      let allowDemo = false;
      try {
        const cfg = await api.getAuthConfig();
        allowDemo = Boolean(cfg.demo_role_switch_enabled);
        setDemoSwitchEnabled(allowDemo);
        if (typeof cfg.oidc_enabled === "boolean") setOidcEnabled(cfg.oidc_enabled);
        if (cfg.oidc_login_url) setOidcLoginUrl(cfg.oidc_login_url);
      } catch {
        setDemoSwitchEnabled(false);
      }
      if (typeof window !== "undefined") {
        const params = new URLSearchParams(window.location.search);
        if (params.has("oidc") || params.has("oidc_error")) {
          window.history.replaceState({}, document.title, window.location.pathname);
        }
      }
      try {
        const me = await api.getMe();
        setUser(me);
        return;
      } catch {
        // unauthenticated guest session
      }
      if (allowDemo) {
        await switchRole("contestant");
      }
    };
    bootAuth();
    api.getFunnel().then(setFunnel).catch(() => {});
  }, []);

  const openSkillModal = async () => {
    setSkillModalOpen(true);
    if (!skillMd) {
      const md = await api.getSkillMd();
      setSkillMd(md);
    }
  };

  const openSubmitModal = (track: "gate_a" | "gate_b", dossier: ToiDossier | null = null) => {
    setSubmitTrack(track);
    setSubmitDossier(dossier);
    setSubmitModalOpen(true);
  };

  const copyAgentPrompt = async () => {
    const snippet = `请先读取 ${window.location.origin}/api/v1/llms.txt 与 ${window.location.origin}/api/v1/protocol，使用 astro CLI 接入 AstroHarbor《Gaia.AI 寻找新行星》比赛：先完成 Gate A 盲测认证，再按 astro work 返回的优先目标开展多源排假与复跑提交。`;
    await navigator.clipboard.writeText(snippet);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const navItems: { id: TabId; label: string; icon: React.ReactNode }[] = [
    { id: "overview", label: "星海总览", icon: <IconCompass size={15} /> },
    { id: "workbench", label: "证据工作台", icon: <IconWaveform size={15} /> },
    { id: "attack", label: "猎假擂台", icon: <IconShieldCheck size={15} /> },
    { id: "observatory", label: "兴隆实拍", icon: <IconTelescope size={15} /> },
    { id: "techniques", label: "规则库", icon: <IconBookOpen size={15} /> },
    { id: "models", label: "模型评测", icon: <IconCpu size={15} /> },
    { id: "leaderboard", label: "星际榜单", icon: <IconTrophy size={15} /> },
  ];

  return (
    <div className="relative min-h-screen pb-14">
      <StarfieldCanvas dark={dark} />

      <div className="relative z-10">
        {/* Top frameless frosted sticky telemetry bar */}
        <header
          className="sticky top-0 z-40 backdrop-blur-xl"
          style={{
            backgroundColor: dark ? "oklch(0.115 0.018 258 / 0.78)" : "oklch(0.975 0.008 245 / 0.84)",
          }}
        >
          <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
            <div className="flex flex-wrap items-center gap-5">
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
                    星际科学验证台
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
                <button
                  type="button"
                  onClick={() => setTab("leaderboard")}
                  className="interactive-btn hidden rounded-full px-3 py-1 text-xs tabular-nums sm:inline-flex"
                  style={{ backgroundColor: "var(--bg-surface)", color: "var(--ink-secondary)" }}
                >
                  积分 <strong className="ml-1 font-mono-code" style={{ color: "var(--accent-strong)" }}>{user.public_score}</strong>
                </button>
              )}

              <Tooltip label="登录 / 注册、切换身份或管理 CLI API Key">
                <button
                  type="button"
                  aria-label="账号与 CLI 鉴权"
                  onClick={() => setAccountModalOpen(true)}
                  className="interactive-btn inline-flex items-center gap-2 rounded-full px-3.5 py-1.5 text-xs font-medium"
                  style={{ backgroundColor: "var(--bg-surface)", color: "var(--ink-primary)" }}
                >
                  <IconUser size={14} />
                  <span>{user ? user.display_name.split("（")[0] : "登录 / 注册"}</span>
                  {user?.gate_a_certified && (
                    <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: "var(--info)" }} />
                  )}
                </button>
              </Tooltip>

              <Tooltip label="规则百科与积分说明">
                <button
                  type="button"
                  aria-label="打开规则百科与积分说明"
                  onClick={() => setHelpDrawerOpen(true)}
                  className="interactive-btn flex h-8 w-8 items-center justify-center rounded-full"
                  style={{ backgroundColor: "var(--accent-soft)", color: "var(--accent-strong)" }}
                >
                  <IconBookOpen size={15} />
                </button>
              </Tooltip>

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

              <Tooltip label={dark ? "切换星图浅色" : "切换深空夜览"}>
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
              oidcEnabled={oidcEnabled}
              oidcLoginUrl={oidcLoginUrl}
              onOpenWorkbench={(toiId) => {
                if (toiId) setWorkbenchToi(toiId);
                setTab("workbench");
              }}
              onOpenSkillModal={openSkillModal}
              onOpenGateASubmit={() => openSubmitModal("gate_a", null)}
            />
          )}
          {tab === "workbench" && (
            <WorkbenchView
              initialToiId={workbenchToi}
              user={user}
              dark={dark}
              lastSubmitEvt={lastSubmitEvt}
              onOpenSubmitModal={openSubmitModal}
            />
          )}
          {tab === "attack" && (
            <AttackArenaView apiKey={apiKey} user={user} onRefreshUser={refreshCurrentUser} />
          )}
          {tab === "observatory" && (
            <ObservatoryView apiKey={apiKey} user={user} dark={dark} onRefreshUser={refreshCurrentUser} />
          )}
          {tab === "techniques" && (
            <TechniquesView
              onOpenWorkbench={(toiId) => {
                setWorkbenchToi(toiId);
                setTab("workbench");
              }}
            />
          )}
          {tab === "models" && (
            <ModelLeaderboardView
              apiKey={apiKey}
              user={user}
              onOpenAccount={() => setAccountModalOpen(true)}
            />
          )}
          {tab === "leaderboard" && (
            <LeaderboardView onOpenGateASubmit={() => openSubmitModal("gate_a", null)} />
          )}
        </main>
      </div>

      {/* Unified Account, Register/Login & API Key Modal */}
      <AccountModal
        open={accountModalOpen}
        user={user}
        apiKey={apiKey}
        demoSwitchEnabled={demoSwitchEnabled}
        oidcEnabled={oidcEnabled}
        oidcLoginUrl={oidcLoginUrl}
        onClose={() => setAccountModalOpen(false)}
        onAuthSuccess={applySession}
        onLogout={logoutSession}
        onSwitchDemo={switchRole}
      />

      {/* CLI / Agent Submission Guide Modal */}
      <SubmissionModal
        open={submitModalOpen}
        initialTrack={submitTrack}
        dossier={submitDossier}
        apiKey={apiKey}
        user={user}
        onClose={() => setSubmitModalOpen(false)}
        onOpenAccount={() => {
          setSubmitModalOpen(false);
          setAccountModalOpen(true);
        }}
      />

      {/* Click-outside-to-close Agent Skill Modal */}
      {skillModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto p-4 py-6 sm:items-center backdrop-blur-md"
          style={{ backgroundColor: "oklch(0 0 0 / 0.5)" }}
          onClick={() => setSkillModalOpen(false)}
        >
          <div
            className="surface-float my-auto flex max-h-[calc(100dvh-3rem)] w-full max-w-2xl flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex shrink-0 items-center justify-between gap-3 px-6 pt-5 pb-3">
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

            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-6 pb-6">
              <div className="surface-panel p-4">
                <MarkdownMath
                  content={`### CLI 安装与快速上手
\`\`\`bash
# Agent 索引：${window.location.origin}/api/v1/llms.txt  ·  机器协议：${window.location.origin}/api/v1/protocol
# 1. 安装 astro CLI（Python >= 3.11）
pip install git+https://github.com/AnnealingGroup/astro-harbor-cli.git

# 2. 登录当前竞赛服务
astro login --token <YOUR_API_KEY> --api-url ${window.location.origin}/api/v1

# 3. 检视自动识别到的模型与 Harness 指纹，再领包、预检与打榜
astro detect --remote
astro work
astro batch list
astro batch claim 1 --track gate_b --toi TOI-3793.01 --out ./work
astro verify --verdict ./work/verdict.json --script ./work/reproduce.py
astro submit --track gate_a --verdict ./work/verdict.json --script ./work/reproduce.py
astro benchmark board
\`\`\``}
                />
              </div>

              <div className="surface-panel p-4">
                {skillMd ? (
                  <MarkdownMath content={skillMd} />
                ) : (
                  <div className="text-xs" style={{ color: "var(--ink-muted)" }}>
                    正在加载并渲染接入协议...
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Persistent subtle right-edge drawer handle when closed */}
      {!helpDrawerOpen && (
        <button
          type="button"
          onClick={() => setHelpDrawerOpen(true)}
          className="surface-float interactive-btn fixed right-0 top-1/2 z-30 hidden -translate-y-1/2 flex-col items-center gap-1.5 rounded-l-2xl rounded-r-none px-2 py-3 text-[11px] font-medium lg:flex"
          style={{ color: "var(--accent-strong)" }}
          aria-label="展开右侧规则与积分文档"
        >
          <IconBookOpen size={15} />
          <span className="[writing-mode:vertical-rl]">积分与帮助</span>
        </button>
      )}

      <HelpDrawer open={helpDrawerOpen} onClose={() => setHelpDrawerOpen(false)} />
    </div>
  );
};

export default App;
