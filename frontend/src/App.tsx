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
  IconLayers,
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
import { AdminConsoleView } from "./views/AdminConsoleView";
import { AttackArenaView } from "./views/AttackArenaView";
import { LeaderboardView } from "./views/LeaderboardView";
import { ModelLeaderboardView } from "./views/ModelLeaderboardView";
import { ObservatoryView } from "./views/ObservatoryView";
import { OverviewView } from "./views/OverviewView";
import { TaskAuthoringView } from "./views/TaskAuthoringView";
import { TechniquesView } from "./views/TechniquesView";
import { WorkbenchView } from "./views/WorkbenchView";

type ExtraTabId = "none" | "author" | "overview" | "workbench" | "attack" | "observatory" | "techniques" | "models";

function promptTokenStorageKey(userId: number): string {
  return `astro_prompt_token_u_${userId}`;
}

function buildStarterPrompt(origin: string, user: PublicUser | null, token: string): string {
  const cleanOrigin = origin.replace(/\/+$/, "");
  const apiBase = `${cleanOrigin}/api/v1`;
  const wheelUrl = `${cleanOrigin}/cli/gaia_cli-0.1.0-py3-none-any.whl`;
  const effectiveToken = user && token ? token : "<YOUR_API_KEY>";
  const accountHint = user ? `（账号：@${user.handle}）` : "";
  const apiUrlFlag = cleanOrigin === "https://astro.deltae.tech" ? "" : ` --api-url ${cleanOrigin}`;

  return `我要参加盖亚大赛（Gaia AI4S）${accountHint}，请你帮我安装 CLI 并完成参赛提交：

1. 安装 gaia-cli（Python 3.9+，零第三方依赖）：
   pip install ${wheelUrl}

2. 登录并查看开放赛道：
   gaia${apiUrlFlag} auth login --api-key ${effectiveToken}
   gaia tracks

3. 开发与参赛提交：
   - 解题赛道（exoplanet-triage / compact-object-triage）：阅读 ${apiBase}/skill.md 与 ${apiBase}/protocol，编写两阶段确定性脚本 predict.py（--stage scout / --stage final），提交盲测：
     gaia submit --track exoplanet-triage ./predict.py --wait
     gaia submit --track compact-object-triage ./predict.py --wait
   - 出题赛道（author）：阅读 ${apiBase}/task-authoring/spec 与样例 ${apiBase}/task-authoring/minimal.zip，构建 Harbor 1.0 题目包（含 paper.md）并提交审核：
     gaia submit --track author ./my-task.zip --title "<题目名>" --wait

4. 查看评测进度与榜单：
   gaia status <id>              # 出题提交加 --type author
   gaia submissions
   榜单：${apiBase}/leaderboard 、${apiBase}/task-authoring/leaderboard`;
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
  const [adminBreakGlassEnabled, setAdminBreakGlassEnabled] = useState<boolean>(false);
  const [oidcError, setOidcError] = useState<string>("");
  const [funnel, setFunnel] = useState<FunnelOverview | null>(null);

  const [extraOpen, setExtraOpen] = useState<boolean>(false);
  const [extraTab, setExtraTab] = useState<ExtraTabId>("none");
  const [adminViewOpen, setAdminViewOpen] = useState<boolean>(() => {
    if (typeof window === "undefined") return false;
    const params = new URLSearchParams(window.location.search);
    return window.location.pathname === "/admin" || params.get("tab") === "admin";
  });
  const [workbenchToi, setWorkbenchToi] = useState<string>("TOI-3793.01");

  const openAdminConsole = () => {
    setAdminViewOpen(true);
    if (typeof window !== "undefined" && window.location.pathname !== "/admin") {
      window.history.pushState({}, document.title, "/admin");
    }
  };

  const closeAdminConsole = () => {
    if (typeof window !== "undefined" && window.location.pathname === "/admin") {
      window.location.href = "/";
      return;
    }
    setAdminViewOpen(false);
  };

  useEffect(() => {
    if (typeof document === "undefined") return;
    document.body.classList.toggle("sw-admin-mode", adminViewOpen);
    document.title = adminViewOpen
      ? "星语 · 后台管理控制台"
      : "星语 · 盖亚太空望远镜科学发现 AI 挑战赛";
    return () => {
      document.body.classList.remove("sw-admin-mode");
    };
  }, [adminViewOpen]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const onPopState = () => {
      const params = new URLSearchParams(window.location.search);
      setAdminViewOpen(window.location.pathname === "/admin" || params.get("tab") === "admin");
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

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
        setAdminBreakGlassEnabled(Boolean(cfg.admin_break_glass_enabled));
      } catch {
        setDemoSwitchEnabled(false);
        setDirectRegisterEnabled(false);
      }
      if (typeof window !== "undefined") {
        const params = new URLSearchParams(window.location.search);
        if (window.location.pathname === "/author" || params.get("tab") === "author") {
          setExtraOpen(true);
          setExtraTab("author");
        }
        const errCode = params.get("oidc_error");
        if (errCode) {
          const map: Record<string, string> = {
            access_restricted: "当前账号暂未获得 AstroHarbor 平台访问权限，请联系管理员授予权限。",
            missing_required_permission: "当前账号缺少 AstroHarbor 平台访问权限（platform:access）。",
            platform_authz_disabled: "AstroHarbor 平台权限校验已暂停，请联系管理员。",
            user_disabled: "当前账号已被停用。",
            invalid_pkce: "登录安全校验（PKCE）已过期或失效，请重新点击「使用统一账号登录」。",
            invalid_state: "登录会话状态已过期，请重新点击「使用统一账号登录」。",
            access_denied: "已取消统一账号授权登录。",
          };
          setOidcError(map[errCode] || `统一账号登录失败（${errCode}），请重试。`);
        }
        if (params.has("oidc") || params.has("oidc_error")) {
          const clean = new URL(window.location.href);
          clean.searchParams.delete("oidc");
          clean.searchParams.delete("oidc_error");
          const qs = clean.searchParams.toString();
          window.history.replaceState(
            {},
            document.title,
            window.location.pathname + (qs ? `?${qs}` : "")
          );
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

  const [authorPrompt, setAuthorPrompt] = useState("");
  const [authorPromptCopied, setAuthorPromptCopied] = useState(false);

  useEffect(() => {
    api
      .getTaskAuthoringSpec()
      .then((spec) => setAuthorPrompt((spec as any)?.agent_prompt || ""))
      .catch(() => {});
  }, []);

  const handleCopyAuthorPrompt = async () => {
    if (!authorPrompt) return;
    try {
      await navigator.clipboard.writeText(authorPrompt);
      setAuthorPromptCopied(true);
      setTimeout(() => setAuthorPromptCopied(false), 2200);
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
    { id: "author", label: "出题赛道（Agent）", icon: <IconLayers size={14} /> },
    { id: "workbench", label: "证据工作台", icon: <IconWaveform size={14} /> },
    { id: "overview", label: "赛题星图与示范", icon: <IconCompass size={14} /> },
    { id: "models", label: "模型评测", icon: <IconCpu size={14} /> },
    { id: "attack", label: "猎假擂台", icon: <IconShieldCheck size={14} /> },
    { id: "observatory", label: "兴隆实拍", icon: <IconTelescope size={14} /> },
    { id: "techniques", label: "规则库", icon: <IconBookOpen size={14} /> },
  ];

  return (
    <div className="relative min-h-screen pb-14">
      {!adminViewOpen && <StarfieldCanvas dark={dark} />}

      <div className="relative z-10">
        {adminViewOpen ? (
          <>
            {/* 56px Seamless Frosted-Glass StarWhisper Topbar */}
            <header className="sw-topbar">
              <div className="mx-auto flex h-full max-w-[1440px] items-center justify-between gap-4 px-5 sm:px-9">
                <div className="flex items-center gap-3 min-w-0">
                  <a
                    href="/"
                    className="inline-flex items-baseline gap-2.5 no-underline"
                    style={{ color: "var(--sw-ink)" }}
                  >
                    <span className="sw-serif text-[19px] font-medium tracking-[0.08em]">星语</span>
                    <span
                      className="hidden text-[11px] tracking-[0.02em] whitespace-nowrap sm:inline"
                      style={{ color: "var(--sw-dim)" }}
                    >
                      盖亚太空望远镜科学发现 AI 挑战赛
                    </span>
                  </a>
                </div>

                <nav className="hidden items-center gap-1.5 md:flex" aria-label="主导航">
                  <a
                    href="/"
                    className="rounded-full px-3.5 py-1.5 text-[13px] no-underline transition-colors"
                    style={{ color: "var(--sw-muted)" }}
                  >
                    首页
                  </a>
                  <span
                    className="rounded-full px-3.5 py-1.5 text-[13px] font-medium"
                    style={{ backgroundColor: "var(--sw-glass-bg)", color: "var(--sw-ink)" }}
                  >
                    后台管理
                  </span>
                </nav>

                <div className="flex items-center gap-2">
                  {user ? (
                    <button
                      type="button"
                      onClick={() => setAccountModalOpen(true)}
                      className="sw-btn-glass !py-1.5 !px-3.5 text-xs"
                    >
                      <IconUser size={13} />
                      <span>{user.display_name.split("（")[0]}</span>
                    </button>
                  ) : oidcEnabled ? (
                    <a
                      href={`${oidcLoginUrl}${oidcLoginUrl.includes("?") ? "&" : "?"}next=/admin`}
                      className="sw-btn-primary !py-1.5 !px-4 text-xs"
                    >
                      <IconShieldCheck size={13} />
                      <span>Connect 登录</span>
                    </a>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setAccountModalOpen(true)}
                      className="sw-btn-glass !py-1.5 !px-3.5 text-xs"
                    >
                      <IconUser size={13} />
                      <span>登录</span>
                    </button>
                  )}

                  <Tooltip label={dark ? "切换浅色模式" : "切换深色模式"}>
                    <button
                      type="button"
                      aria-label="切换色彩模式"
                      onClick={() => setDark((d) => !d)}
                      className="sw-btn-sm !h-8 !w-8 !p-0"
                    >
                      {dark ? <IconSun size={14} /> : <IconMoon size={14} />}
                    </button>
                  </Tooltip>

                  <a href="/" className="sw-btn-glass !py-1.5 !px-3.5 text-xs">
                    返回主站
                  </a>
                </div>
              </div>
            </header>

            <main className="mx-auto max-w-[1280px] px-5 pt-8 sm:px-8">
              <AdminConsoleView
                user={user}
                oidcEnabled={oidcEnabled}
                oidcLoginUrl={oidcLoginUrl}
                breakGlassEnabled={adminBreakGlassEnabled}
                onOpenAccount={() => setAccountModalOpen(true)}
                onBack={closeAdminConsole}
              />
              <footer
                className="mt-10 flex flex-wrap items-center justify-between gap-2 border-t pt-5 text-[11.5px]"
                style={{ borderColor: "var(--sw-divider)", color: "var(--sw-dim)" }}
              >
                <span>星语 · 盖亚太空望远镜科学发现 AI 挑战赛 · 受控后台管理控制台</span>
                <a
                  href="/"
                  className="no-underline transition-opacity hover:opacity-80"
                  style={{ color: "var(--sw-muted)" }}
                >
                  返回星语主站 ›
                </a>
              </footer>
            </main>
          </>
        ) : (
          <>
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
                  closeAdminConsole();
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

              {(user?.connect?.can_access_admin || adminViewOpen) && (
                <button
                  type="button"
                  onClick={() => (adminViewOpen ? closeAdminConsole() : openAdminConsole())}
                  className="interactive-btn inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium"
                  style={{
                    backgroundColor: adminViewOpen ? "var(--accent-soft)" : "var(--bg-surface)",
                    color: adminViewOpen ? "var(--accent-strong)" : "var(--ink-secondary)",
                  }}
                >
                  <IconShieldCheck size={13} />
                  <span>后台管理</span>
                </button>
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
              复制下方参赛提示词交给你的 AI Agent（Claude Code / Cursor / Codex / Antigravity），提交两阶段单文件 <code className="font-mono-code">predict.py</code> 至 astro-triage-bench v3 双赛道断网盲测登榜。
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
                        <span>使用统一账号登录</span>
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

          {/* Task authoring track entry (Agent-only, prompt-first) */}
          <section className="surface-card p-4 sm:p-5">
            <div className="flex flex-col gap-3">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-semibold"
                    style={{ backgroundColor: "var(--accent-soft)", color: "var(--accent-strong)" }}
                  >
                    <IconLayers size={12} />
                    出题赛道 · Task Authoring
                  </span>
                  <span
                    className="inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-semibold"
                    style={{ backgroundColor: "var(--bg-elevated)", color: "var(--ink-secondary)" }}
                  >
                    Agent-only · 无网页表单
                  </span>
                  <span className="font-mono-code text-[10px]" style={{ color: "var(--ink-muted)" }}>
                    Harbor 1.0 · L0–L3 自动审核 · 0–100 分
                  </span>
                </div>
                <p className="text-xs leading-relaxed" style={{ color: "var(--ink-secondary)" }}>
                  本赛道不提供点击参与、登录或上传表单入口；复制下方 Prompt 给 Agent，即可通过 API 了解规范并完成出题、提交与审核得分。
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={!authorPrompt}
                  onClick={handleCopyAuthorPrompt}
                  className="interactive-btn inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-semibold disabled:opacity-60"
                  style={{ backgroundColor: "var(--accent)", color: "var(--accent-ink)" }}
                >
                  {authorPromptCopied ? <IconCheck size={14} /> : <IconCopy size={14} />}
                  <span>{authorPromptCopied ? "已复制出题 Prompt" : "复制出题 Prompt"}</span>
                </button>
                <a
                  href="/author"
                  className="text-xs underline"
                  style={{ color: "var(--ink-secondary)" }}
                >
                  查看完整 Prompt 与参考
                </a>
              </div>
              {authorPrompt && (
                <pre
                  className="surface-panel font-mono-code max-h-56 overflow-auto whitespace-pre-wrap break-words p-4 text-[11px] leading-relaxed"
                  style={{ color: "var(--ink-secondary)" }}
                >
                  {authorPrompt}
                </pre>
              )}
            </div>
          </section>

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
                <span>{extraOpen ? "收起更多工具与赛题详情" : "展开更多工具（出题赛道 · 证据工作台 · 赛题星图 · 模型评测 · 规则说明）"}</span>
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

                {extraTab === "author" && <TaskAuthoringView apiKey={apiKey} />}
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

          <footer className="flex flex-wrap items-center justify-between gap-2 px-1 pt-2 text-[11px]" style={{ color: "var(--ink-muted)" }}>
            <span>AstroHarbor · 天文科学验证赛</span>
            <button
              type="button"
              onClick={openAdminConsole}
              className="interactive-btn inline-flex items-center gap-1 underline-offset-4 hover:underline"
              style={{ color: "var(--ink-secondary)" }}
            >
              <IconShieldCheck size={12} />
              <span>后台管理（受控 /admin）</span>
            </button>
          </footer>
        </main>
          </>
        )}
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
