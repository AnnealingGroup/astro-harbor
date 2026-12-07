import React, { useEffect, useRef, useState } from "react";
import { api, FunnelOverview, PublicUser, StreamSubmissionEvent, ToiDossier } from "./api/client";
import {
  IconBookOpen,
  IconBrandOrbit,
  IconCompass,
  IconCpu,
  IconMoon,
  IconShieldCheck,
  IconSun,
  IconTelescope,
  IconUser,
  IconWaveform,
} from "./components/icons/Icons";
import { StarfieldCanvas } from "./components/space/StarfieldCanvas";
import { AccountModal } from "./components/ui/AccountModal";
import { Tooltip } from "./components/ui/Controls";
import { HelpDrawer } from "./components/ui/HelpDrawer";
import { StarterPromptCard } from "./components/ui/StarterPromptCard";
import { SubmissionModal } from "./components/ui/SubmissionModal";
import { CompetitionTrackId, getUserSubmitAccess } from "./lib/competitionSpec";
import { AttackArenaView } from "./views/AttackArenaView";
import { LeaderboardView } from "./views/LeaderboardView";
import { ModelLeaderboardView } from "./views/ModelLeaderboardView";
import { ObservatoryView } from "./views/ObservatoryView";
import { OverviewView } from "./views/OverviewView";
import { RulesView } from "./views/RulesView";
import { TechniquesView } from "./views/TechniquesView";
import { WorkbenchView } from "./views/WorkbenchView";

type ExtraTabId = "none" | "rules" | "overview" | "workbench" | "attack" | "observatory" | "techniques" | "models";

function promptTokenStorageKey(userId: number): string {
  return `astro_prompt_token_u_${userId}`;
}

export const App: React.FC = () => {
  const [dark, setDark] = useState<boolean>(true);
  const [user, setUser] = useState<PublicUser | null>(null);
  const [apiKey, setApiKey] = useState<string>("");
  const [promptToken, setPromptToken] = useState<string>("");
  const [tokenLoading, setTokenLoading] = useState<boolean>(false);
  const [demoSwitchEnabled, setDemoSwitchEnabled] = useState<boolean>(false);
  const [directRegisterEnabled, setDirectRegisterEnabled] = useState<boolean>(false);
  const [oidcEnabled, setOidcEnabled] = useState<boolean>(true);
  const [oidcLoginUrl, setOidcLoginUrl] = useState<string>("/api/v1/auth/oidc/login");
  const [oidcError, setOidcError] = useState<string>("");
  const [funnel, setFunnel] = useState<FunnelOverview | null>(null);

  const [extraOpen, setExtraOpen] = useState<boolean>(false);
  const [extraTab, setExtraTab] = useState<ExtraTabId>("none");
  const [workbenchToi, setWorkbenchToi] = useState<string>("TOI-3793.01");

  const [helpDrawerOpen, setHelpDrawerOpen] = useState(false);
  const [accountModalOpen, setAccountModalOpen] = useState(false);
  const [selectedTrack, setSelectedTrack] = useState<CompetitionTrackId>("xinglong-exoplanet-triage");

  const [submitModalOpen, setSubmitModalOpen] = useState(false);
  const [submitTrack, setSubmitTrack] = useState<"gate_a" | "gate_b">("gate_a");
  const [submitPlanCTrack, setSubmitPlanCTrack] = useState<CompetitionTrackId>("xinglong-exoplanet-triage");
  const [submitDossier, setSubmitDossier] = useState<ToiDossier | null>(null);
  const [lastSubmitEvt] = useState<StreamSubmissionEvent | null>(null);

  const promptSectionRef = useRef<HTMLDivElement | null>(null);
  const extraSectionRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
  }, [dark]);

  const ensurePersonalToken = async (u: PublicUser, existingKey = "", forceRotate = false) => {
    if (existingKey && !forceRotate) {
      setPromptToken(existingKey);
      setApiKey(existingKey);
      try {
        localStorage.setItem(promptTokenStorageKey(u.id), existingKey);
      } catch {
        // ignore storage errors
      }
      return;
    }
    if (!forceRotate) {
      try {
        const cached = localStorage.getItem(promptTokenStorageKey(u.id));
        if (cached) {
          setPromptToken(cached);
          setApiKey(cached);
          return;
        }
      } catch {
        // ignore storage errors
      }
    }
    setTokenLoading(true);
    try {
      const res = await api.mintPromptToken(forceRotate, existingKey || undefined);
      setPromptToken(res.api_key);
      setApiKey(res.api_key);
      try {
        localStorage.setItem(promptTokenStorageKey(u.id), res.api_key);
      } catch {
        // ignore storage errors
      }
    } catch {
      // keep existing state if token mint fails transiently
    } finally {
      setTokenLoading(false);
    }
  };

  const applySession = (u: PublicUser, key = "") => {
    setUser(u);
    void ensurePersonalToken(u, key, false);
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
    const prevUid = user?.id;
    try {
      await api.logout();
    } catch {
      // ignore transient logout errors
    }
    if (prevUid) {
      try {
        localStorage.removeItem(promptTokenStorageKey(prevUid));
      } catch {
        // ignore storage errors
      }
    }
    setUser(null);
    setApiKey("");
    setPromptToken("");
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
        setDirectRegisterEnabled(Boolean(cfg.direct_register_enabled));
        if (typeof cfg.oidc_enabled === "boolean") setOidcEnabled(cfg.oidc_enabled);
        if (cfg.oidc_login_url) setOidcLoginUrl(cfg.oidc_login_url);
      } catch {
        setDemoSwitchEnabled(false);
        setDirectRegisterEnabled(false);
      }
      if (typeof window !== "undefined") {
        const params = new URLSearchParams(window.location.search);
        const errCode = params.get("oidc_error");
        if (errCode) {
          const map: Record<string, string> = {
            access_restricted: "当前账号暂未获得 AstroHarbor 平台访问权限，请联系管理员在 Annealing Connect 中授予权限。",
            missing_required_permission: "当前账号缺少 AstroHarbor 平台访问权限（platform:access）。",
            platform_authz_disabled: "AstroHarbor 在 Annealing Connect 中的权限校验已暂停，请联系管理员。",
            user_disabled: "当前 Annealing Connect 账号已被停用。",
            invalid_pkce: "登录安全校验（PKCE）已过期或失效，请重新点击「使用 Annealing Connect 登录」。",
            invalid_state: "登录会话状态已过期，请重新点击「使用 Annealing Connect 登录」。",
            access_denied: "已取消 Annealing Connect 授权登录。",
          };
          setOidcError(map[errCode] || `Annealing Connect 登录失败（${errCode}），请重试。`);
        }
        if (params.has("oidc") || params.has("oidc_error")) {
          window.history.replaceState({}, document.title, window.location.pathname);
        }
      }
      try {
        const me = await api.getMe();
        setUser(me);
        await ensurePersonalToken(me, "", false);
        return;
      } catch {
        // unauthenticated guest session
      }
      if (allowDemo) {
        await switchRole("contestant");
      }
    };
    void bootAuth();
    api.getFunnel().then(setFunnel).catch(() => {});
  }, []);

  const origin = typeof window !== "undefined" ? window.location.origin : "https://astro.deltae.tech";
  const submitAccess = getUserSubmitAccess(user);

  const openSubmitModal = (
    track: "gate_a" | "gate_b",
    dossier: ToiDossier | null = null,
    planCTrack?: CompetitionTrackId
  ) => {
    setSubmitTrack(track);
    setSubmitDossier(dossier);
    setSubmitPlanCTrack(planCTrack ?? selectedTrack);
    setSubmitModalOpen(true);
  };

  const openRulesPage = () => {
    setExtraOpen(true);
    setExtraTab("rules");
    requestAnimationFrame(() => {
      extraSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  };

  const jumpToPromptCard = () => {
    promptSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const extraNavItems: { id: Exclude<ExtraTabId, "none">; label: string; icon: React.ReactNode }[] = [
    { id: "rules", label: "赛题规则", icon: <IconBookOpen size={14} /> },
    { id: "workbench", label: "证据工作台", icon: <IconWaveform size={14} /> },
    { id: "overview", label: "赛题星图与示范", icon: <IconCompass size={14} /> },
    { id: "models", label: "模型评测", icon: <IconCpu size={14} /> },
    { id: "attack", label: "猎假擂台", icon: <IconShieldCheck size={14} /> },
    { id: "observatory", label: "兴隆实拍", icon: <IconTelescope size={14} /> },
    { id: "techniques", label: "排假规则库", icon: <IconBookOpen size={14} /> },
  ];

  return (
    <div className="relative min-h-screen pb-14">
      <StarfieldCanvas dark={dark} />

      <div className="relative z-10">
        {/* Slim riemann-style sticky topbar */}
        <header
          className="sticky top-0 z-40 border-b backdrop-blur-xl"
          style={{
            backgroundColor: dark ? "oklch(0.115 0.018 258 / 0.82)" : "oklch(0.975 0.008 245 / 0.88)",
            borderColor: dark ? "oklch(1 0 0 / 0.07)" : "oklch(0 0 0 / 0.07)",
          }}
        >
          <div className="mx-auto flex max-w-5xl items-center justify-between gap-3 px-4 py-2.5 sm:px-6">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => {
                  setExtraOpen(false);
                  setExtraTab("none");
                }}
                className="interactive-btn flex items-center gap-2.5 text-left"
              >
                <span
                  className="flex h-7 w-7 items-center justify-center rounded-lg"
                  style={{ backgroundColor: "var(--accent-soft)", color: "var(--accent-strong)" }}
                >
                  <IconBrandOrbit size={16} />
                </span>
                <span className="text-sm font-semibold tracking-tight">AstroHarbor</span>
              </button>

              <span
                className="hidden items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-medium sm:inline-flex"
                style={{ backgroundColor: "var(--bg-surface)", color: "var(--ink-secondary)" }}
              >
                <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: "var(--info)" }} />
                <span>LIVE · astro-triage-bench v2.0</span>
              </span>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={openRulesPage}
                className="interactive-btn hidden items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium sm:inline-flex"
                style={{
                  backgroundColor: extraOpen && extraTab === "rules" ? "var(--accent-soft)" : "var(--bg-surface)",
                  color: extraOpen && extraTab === "rules" ? "var(--accent-strong)" : "var(--ink-secondary)",
                }}
              >
                <IconBookOpen size={13} />
                <span>赛题规则</span>
              </button>

              {user ? (
                <button
                  type="button"
                  onClick={() => setAccountModalOpen(true)}
                  className="interactive-btn inline-flex items-center gap-2 rounded-full px-3.5 py-1.5 text-xs font-medium"
                  style={{ backgroundColor: "var(--bg-surface)", color: "var(--ink-primary)" }}
                >
                  <IconUser size={13} />
                  <span>{user.display_name.split("（")[0]}</span>
                  {submitAccess.state === "readonly" && (
                    <span
                      className="rounded-full px-1.5 py-0.5 text-[10px] font-semibold"
                      style={{ backgroundColor: "var(--warn-soft)", color: "var(--warn)" }}
                    >
                      只读
                    </span>
                  )}
                  <span className="font-mono-code text-[11px]" style={{ color: "var(--accent-strong)" }}>
                    {user.public_score}
                  </span>
                </button>
              ) : (
                <>
                  {oidcEnabled && (
                    <a
                      href={oidcLoginUrl}
                      className="interactive-btn inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold"
                      style={{ backgroundColor: "var(--accent)", color: "var(--accent-ink)" }}
                    >
                      <IconShieldCheck size={13} />
                      <span>Connect 登录</span>
                    </a>
                  )}
                  <button
                    type="button"
                    onClick={() => setAccountModalOpen(true)}
                    className="interactive-btn inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium"
                    style={{ backgroundColor: "var(--bg-surface)", color: "var(--ink-secondary)" }}
                  >
                    <IconUser size={13} />
                    <span>已有账号</span>
                  </button>
                </>
              )}

              <Tooltip label={dark ? "切换浅色模式" : "切换深空夜览"}>
                <button
                  type="button"
                  aria-label="切换色彩模式"
                  onClick={() => setDark((d) => !d)}
                  className="interactive-btn flex h-8 w-8 items-center justify-center rounded-full"
                  style={{ backgroundColor: "var(--bg-surface)", color: "var(--ink-primary)" }}
                >
                  {dark ? <IconSun size={14} /> : <IconMoon size={14} />}
                </button>
              </Tooltip>
            </div>
          </div>
        </header>

        {/* Clean Single-Focus Main Content */}
        <main className="mx-auto max-w-5xl space-y-6 px-4 pt-6 sm:px-6">
          {oidcError && (
            <div
              className="surface-panel flex items-center justify-between gap-3 px-4 py-3 text-xs"
              style={{ backgroundColor: "var(--danger-soft)", color: "var(--danger)" }}
            >
              <span>{oidcError}</span>
              <button
                type="button"
                onClick={() => setOidcError("")}
                className="interactive-btn shrink-0 rounded-full px-2.5 py-1 text-[11px] font-medium"
                style={{ backgroundColor: "var(--bg-elevated)", color: "var(--ink-primary)" }}
              >
                关闭
              </button>
            </div>
          )}
          {/* Concise Mission Header */}
          <section className="space-y-1.5">
            <h1 className="text-xl font-semibold tracking-tight sm:text-2xl" style={{ color: "var(--ink-primary)" }}>
              Gaia.AI 寻找新行星 · 天文科学验证赛
            </h1>
            <p className="text-xs leading-relaxed sm:text-sm" style={{ color: "var(--ink-secondary)" }}>
              复制下方参赛提示词交给你的 AI Agent（Claude Code / Cursor / Codex / Antigravity），通过官方 Node.js CLI（含 COI Harness &amp; Trace 采集）提交单文件 <code className="font-mono-code">predict.py</code> 断网盲测登榜。
            </p>
          </section>

          {/* Pillar 1: Unified One-Click Starter Prompt Card */}
          <div ref={promptSectionRef}>
            <StarterPromptCard
              origin={origin}
              user={user}
              promptToken={promptToken}
              tokenLoading={tokenLoading}
              oidcEnabled={oidcEnabled}
              oidcLoginUrl={oidcLoginUrl}
              selectedTrack={selectedTrack}
              onSelectTrack={setSelectedTrack}
              onRotateToken={user ? () => void ensurePersonalToken(user, apiKey, true) : undefined}
              onOpenSubmit={(track) => openSubmitModal("gate_a", null, track)}
              onOpenRules={openRulesPage}
              onOpenAccount={() => setAccountModalOpen(true)}
            />
          </div>

          {/* Pillar 2: Clean Live Leaderboard */}
          <LeaderboardView compact onOpenGateASubmit={() => openSubmitModal("gate_a", null, selectedTrack)} />

          {/* Collapsed Secondary Views & Aligned Competition Rules */}
          <section ref={extraSectionRef} className="surface-card p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => {
                  const next = !extraOpen;
                  setExtraOpen(next);
                  if (next && extraTab === "none") setExtraTab("rules");
                }}
                className="interactive-btn inline-flex items-center gap-2 text-xs font-medium"
                style={{ color: "var(--ink-secondary)" }}
              >
                <IconCompass size={14} />
                <span>{extraOpen ? "收起更多工具与赛题规则" : "展开赛题规则与更多工具（赛题规则 · 证据工作台 · 赛题星图 · 模型评测）"}</span>
              </button>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={openRulesPage}
                  className="interactive-btn inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium"
                  style={{ backgroundColor: "var(--accent-soft)", color: "var(--accent-strong)" }}
                >
                  <IconBookOpen size={13} />
                  <span>赛题规则页</span>
                </button>
                <button
                  type="button"
                  onClick={() => setHelpDrawerOpen(true)}
                  className="interactive-btn inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium"
                  style={{ backgroundColor: "var(--bg-surface)", color: "var(--ink-secondary)" }}
                >
                  <span>快捷侧栏</span>
                </button>
              </div>
            </div>

            {extraOpen && (
              <div className="mt-4 space-y-4 border-t pt-4" style={{ borderColor: "var(--bg-elevated)" }}>
                <nav className="flex flex-wrap items-center gap-1.5">
                  {extraNavItems.map((n) => {
                    const active = extraTab === n.id;
                    return (
                      <button
                        key={n.id}
                        type="button"
                        onClick={() => setExtraTab(n.id)}
                        className="interactive-btn inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium"
                        style={{
                          backgroundColor: active ? "var(--accent-soft)" : "var(--bg-surface)",
                          color: active ? "var(--accent-strong)" : "var(--ink-secondary)",
                        }}
                      >
                        {n.icon}
                        <span>{n.label}</span>
                      </button>
                    );
                  })}
                </nav>

                {extraTab === "rules" && (
                  <RulesView
                    origin={origin}
                    user={user}
                    selectedTrack={selectedTrack}
                    onSelectTrack={setSelectedTrack}
                    onOpenSubmit={(track) => openSubmitModal("gate_a", null, track)}
                    onJumpToPrompt={jumpToPromptCard}
                  />
                )}
                {extraTab === "overview" && (
                  <OverviewView
                    funnel={funnel}
                    user={user}
                    dark={dark}
                    origin={origin}
                    promptToken={promptToken}
                    tokenLoading={tokenLoading}
                    selectedTrack={selectedTrack}
                    onSelectTrack={setSelectedTrack}
                    oidcEnabled={oidcEnabled}
                    oidcLoginUrl={oidcLoginUrl}
                    onOpenWorkbench={(toiId) => {
                      if (toiId) setWorkbenchToi(toiId);
                      setExtraTab("workbench");
                    }}
                    onOpenSkillModal={openRulesPage}
                    onOpenGateASubmit={(track) => openSubmitModal("gate_a", null, track ?? selectedTrack)}
                    onOpenAccount={() => setAccountModalOpen(true)}
                  />
                )}
                {extraTab === "workbench" && (
                  <WorkbenchView
                    initialToiId={workbenchToi}
                    user={user}
                    dark={dark}
                    lastSubmitEvt={lastSubmitEvt}
                    onOpenSubmitModal={openSubmitModal}
                  />
                )}
                {extraTab === "attack" && (
                  <AttackArenaView apiKey={apiKey} user={user} onRefreshUser={refreshCurrentUser} />
                )}
                {extraTab === "observatory" && (
                  <ObservatoryView apiKey={apiKey} user={user} dark={dark} onRefreshUser={refreshCurrentUser} />
                )}
                {extraTab === "techniques" && (
                  <TechniquesView
                    onOpenWorkbench={(toiId) => {
                      setWorkbenchToi(toiId);
                      setExtraTab("workbench");
                    }}
                  />
                )}
                {extraTab === "models" && (
                  <ModelLeaderboardView
                    apiKey={apiKey}
                    user={user}
                    onOpenAccount={() => setAccountModalOpen(true)}
                  />
                )}
              </div>
            )}
          </section>
        </main>
      </div>

      {/* Unified Account & API Key Modal */}
      <AccountModal
        open={accountModalOpen}
        user={user}
        apiKey={apiKey}
        demoSwitchEnabled={demoSwitchEnabled}
        directRegisterEnabled={directRegisterEnabled}
        oidcEnabled={oidcEnabled}
        oidcLoginUrl={oidcLoginUrl}
        onClose={() => setAccountModalOpen(false)}
        onAuthSuccess={applySession}
        onLogout={logoutSession}
        onSwitchDemo={switchRole}
      />

      {/* Direct Script Submission Modal */}
      <SubmissionModal
        open={submitModalOpen}
        initialTrack={submitTrack}
        initialPlanCTrack={submitPlanCTrack}
        dossier={submitDossier}
        apiKey={apiKey}
        user={user}
        onClose={() => setSubmitModalOpen(false)}
        onOpenAccount={() => {
          setSubmitModalOpen(false);
          setAccountModalOpen(true);
        }}
      />

      <HelpDrawer
        open={helpDrawerOpen}
        onClose={() => setHelpDrawerOpen(false)}
        onOpenFullRules={openRulesPage}
      />
    </div>
  );
};

export default App;
