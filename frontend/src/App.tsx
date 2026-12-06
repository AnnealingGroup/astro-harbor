import React, { useEffect, useMemo, useState } from "react";
import { api, FunnelOverview, PublicUser, StreamSubmissionEvent, ToiDossier } from "./api/client";
import {
  IconBolt,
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
  IconTrophy,
  IconUser,
  IconWaveform,
} from "./components/icons/Icons";
import { StarfieldCanvas } from "./components/space/StarfieldCanvas";
import { AccountModal } from "./components/ui/AccountModal";
import { Tooltip } from "./components/ui/Controls";
import { HelpDrawer } from "./components/ui/HelpDrawer";
import { SubmissionModal } from "./components/ui/SubmissionModal";
import { AttackArenaView } from "./views/AttackArenaView";
import { LeaderboardView } from "./views/LeaderboardView";
import { ModelLeaderboardView } from "./views/ModelLeaderboardView";
import { ObservatoryView } from "./views/ObservatoryView";
import { OverviewView } from "./views/OverviewView";
import { TechniquesView } from "./views/TechniquesView";
import { WorkbenchView } from "./views/WorkbenchView";

type ExtraTabId = "none" | "overview" | "workbench" | "attack" | "observatory" | "techniques" | "models";

function promptTokenStorageKey(userId: number): string {
  return `astro_prompt_token_u_${userId}`;
}

function buildStarterPrompt(origin: string, user: PublicUser | null, token: string): string {
  const apiBase = `${origin}/api/v1`;
  const cliTgzUrl = `${origin}/cli/astro-harbor-cli.tgz`;
  const effectiveToken = user && token ? token : "<YOUR_PERSONAL_TOKEN__请先登录_astro.deltae.tech_自动填入>";
  const accountHint = user ? `账号：@${user.handle}` : "未登录占位符（请先登录获取个人 Token）";

  return `我正在参加退火科技 AstroHarbor 天文科学验证赛（astro-triage-bench v2.0）。
请帮我端到端完成开发、本地调试，并通过官方 Node.js CLI 提交 predict.py 盲测登榜（${accountHint}）：

1. 安装官方轻量 Node.js CLI（内置 COI 模块，提交时自动只读采集 Agent Harness、Model 与 Session Trace 轨迹）：
   npm install -g ${cliTgzUrl}

2. 绑定个人 Token 并验证 COI 遥测（Harness / Model / Trace）：
   astro login --token "${effectiveToken}" --api-url "${apiBase}"
   astro detect --remote

3. 拉取公开开发集与题目说明：
   astro pull --out starter_kit.json

4. 编写纯 Python 单文件预测脚本 \`predict.py\`（体积 <= 512 KB，断网沙箱运行，禁止外网请求与硬编码查表），在公开开发集上迭代优化五分类 F1、假阳性陷阱拦截率与 RV 振幅误差。

5. 使用官方 CLI 提交盲测并等待自动评分登榜（自动附带 COI Harness & Trace 存证）：
   astro submit predict.py --track xinglong-exoplanet-triage --wait`;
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
  const [promptCopied, setPromptCopied] = useState(false);

  const [submitModalOpen, setSubmitModalOpen] = useState(false);
  const [submitTrack, setSubmitTrack] = useState<"gate_a" | "gate_b">("gate_a");
  const [submitDossier, setSubmitDossier] = useState<ToiDossier | null>(null);
  const [lastSubmitEvt] = useState<StreamSubmissionEvent | null>(null);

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
  const starterPrompt = useMemo(
    () => buildStarterPrompt(origin, user, promptToken),
    [origin, user, promptToken]
  );

  const handleCopyStarterPrompt = async () => {
    try {
      await navigator.clipboard.writeText(starterPrompt);
      setPromptCopied(true);
      setTimeout(() => setPromptCopied(false), 2200);
    } catch {
      // ignore clipboard fallback
    }
  };

  const openSubmitModal = (track: "gate_a" | "gate_b", dossier: ToiDossier | null = null) => {
    setSubmitTrack(track);
    setSubmitDossier(dossier);
    setSubmitModalOpen(true);
  };

  const extraNavItems: { id: Exclude<ExtraTabId, "none">; label: string; icon: React.ReactNode }[] = [
    { id: "workbench", label: "证据工作台", icon: <IconWaveform size={14} /> },
    { id: "overview", label: "赛题星图与示范", icon: <IconCompass size={14} /> },
    { id: "models", label: "模型评测", icon: <IconCpu size={14} /> },
    { id: "attack", label: "猎假擂台", icon: <IconShieldCheck size={14} /> },
    { id: "observatory", label: "兴隆实拍", icon: <IconTelescope size={14} /> },
    { id: "techniques", label: "规则库", icon: <IconBookOpen size={14} /> },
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
              {user ? (
                <button
                  type="button"
                  onClick={() => setAccountModalOpen(true)}
                  className="interactive-btn inline-flex items-center gap-2 rounded-full px-3.5 py-1.5 text-xs font-medium"
                  style={{ backgroundColor: "var(--bg-surface)", color: "var(--ink-primary)" }}
                >
                  <IconUser size={13} />
                  <span>{user.display_name.split("（")[0]}</span>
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

          {/* Pillar 1: One-Click Starter Prompt with Auto-Embedded Personal Token */}
          <section className="surface-card p-5 sm:p-6">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-semibold"
                    style={{
                      backgroundColor: user && promptToken ? "var(--info-soft)" : "var(--warn-soft)",
                      color: user && promptToken ? "var(--info)" : "var(--warn)",
                    }}
                  >
                    <IconBolt size={12} />
                    {user
                      ? tokenLoading
                        ? "正在签发个人 Token..."
                        : `已登录 @${user.handle} · 个人 Token 已自动内嵌`
                      : "未登录 · 登录后自动内嵌个人 Token"}
                  </span>
                </div>
                <h2 className="text-sm font-semibold sm:text-base" style={{ color: "var(--ink-primary)" }}>
                  {user
                    ? "一键复制参赛 Prompt（含个人 Token，Agent 复制即用）"
                    : "请先登录获取个人 Token，或先复制模板 Prompt 本地调试"}
                </h2>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {user ? (
                  <>
                    <button
                      type="button"
                      onClick={handleCopyStarterPrompt}
                      className="interactive-btn inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-semibold"
                      style={{ backgroundColor: "var(--accent)", color: "var(--accent-ink)" }}
                    >
                      {promptCopied ? <IconCheck size={14} /> : <IconCopy size={14} />}
                      <span>{promptCopied ? "已复制（含个人 Token）" : "一键复制参赛 Prompt"}</span>
                    </button>
                    <button
                      type="button"
                      disabled={tokenLoading}
                      onClick={() => void ensurePersonalToken(user, apiKey, true)}
                      className="interactive-btn rounded-full px-3 py-2 text-xs font-medium"
                      style={{ backgroundColor: "var(--bg-surface)", color: "var(--ink-secondary)" }}
                    >
                      刷新 Token
                    </button>
                    <button
                      type="button"
                      onClick={() => openSubmitModal("gate_a", null)}
                      className="interactive-btn inline-flex items-center gap-1.5 rounded-full px-3.5 py-2 text-xs font-medium"
                      style={{ backgroundColor: "var(--bg-surface)", color: "var(--ink-primary)" }}
                    >
                      <IconTrophy size={13} />
                      <span>提交 predict.py</span>
                    </button>
                  </>
                ) : (
                  <>
                    {oidcEnabled ? (
                      <a
                        href={oidcLoginUrl}
                        className="interactive-btn inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-semibold"
                        style={{ backgroundColor: "var(--accent)", color: "var(--accent-ink)" }}
                      >
                        <IconShieldCheck size={14} />
                        <span>使用 Annealing Connect 登录</span>
                      </a>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setAccountModalOpen(true)}
                        className="interactive-btn inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-semibold"
                        style={{ backgroundColor: "var(--accent)", color: "var(--accent-ink)" }}
                      >
                        <IconUser size={14} />
                        <span>登录获取个人 Token</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={handleCopyStarterPrompt}
                      className="interactive-btn inline-flex items-center gap-1.5 rounded-full px-3.5 py-2 text-xs font-medium"
                      style={{ backgroundColor: "var(--bg-surface)", color: "var(--ink-primary)" }}
                    >
                      {promptCopied ? <IconCheck size={14} /> : <IconCopy size={14} />}
                      <span>{promptCopied ? "已复制模板" : "复制模板 Prompt"}</span>
                    </button>
                  </>
                )}
              </div>
            </div>

            <pre
              className="surface-panel font-mono-code mt-3.5 whitespace-pre-wrap break-all p-4 text-[11.5px] leading-relaxed"
              style={{ color: "var(--ink-secondary)" }}
            >
              {starterPrompt}
            </pre>
          </section>

          {/* Pillar 2: Clean Live Leaderboard */}
          <LeaderboardView compact onOpenGateASubmit={() => openSubmitModal("gate_a", null)} />

          {/* Collapsed Secondary Views & Docs */}
          <section className="surface-card p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => {
                  const next = !extraOpen;
                  setExtraOpen(next);
                  if (next && extraTab === "none") setExtraTab("workbench");
                }}
                className="interactive-btn inline-flex items-center gap-2 text-xs font-medium"
                style={{ color: "var(--ink-secondary)" }}
              >
                <IconCompass size={14} />
                <span>{extraOpen ? "收起更多工具与赛题详情" : "展开更多工具（证据工作台 · 赛题星图 · 模型评测 · 规则说明）"}</span>
              </button>
              <button
                type="button"
                onClick={() => setHelpDrawerOpen(true)}
                className="interactive-btn inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium"
                style={{ backgroundColor: "var(--bg-surface)", color: "var(--ink-secondary)" }}
              >
                <IconBookOpen size={13} />
                <span>规则百科</span>
              </button>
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

                {extraTab === "overview" && (
                  <OverviewView
                    funnel={funnel}
                    user={user}
                    dark={dark}
                    oidcEnabled={oidcEnabled}
                    oidcLoginUrl={oidcLoginUrl}
                    onOpenWorkbench={(toiId) => {
                      if (toiId) setWorkbenchToi(toiId);
                      setExtraTab("workbench");
                    }}
                    onOpenSkillModal={() => setHelpDrawerOpen(true)}
                    onOpenGateASubmit={() => openSubmitModal("gate_a", null)}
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
        dossier={submitDossier}
        apiKey={apiKey}
        user={user}
        onClose={() => setSubmitModalOpen(false)}
        onOpenAccount={() => {
          setSubmitModalOpen(false);
          setAccountModalOpen(true);
        }}
      />

      <HelpDrawer open={helpDrawerOpen} onClose={() => setHelpDrawerOpen(false)} />
    </div>
  );
};

export default App;
