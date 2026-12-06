import React, { useEffect, useState } from "react";
import { api, ApiKeyMeta, PublicUser } from "../../api/client";
import { IconCheck, IconCopy, IconShieldCheck, IconUser, IconX } from "../icons/Icons";
import { CodeCopyButton } from "./CodeCopyButton";

interface AccountModalProps {
  open: boolean;
  user: PublicUser | null;
  apiKey: string;
  demoSwitchEnabled: boolean;
  directRegisterEnabled?: boolean;
  oidcEnabled?: boolean;
  oidcLoginUrl?: string;
  onClose: () => void;
  onAuthSuccess: (user: PublicUser, apiKey: string) => void;
  onLogout: () => Promise<void> | void;
  onSwitchDemo: (role: "contestant" | "skeptic" | "expert") => Promise<void>;
}

export const AccountModal: React.FC<AccountModalProps> = ({
  open,
  user,
  apiKey,
  demoSwitchEnabled,
  directRegisterEnabled = false,
  oidcEnabled = true,
  oidcLoginUrl = "/api/v1/auth/oidc/login",
  onClose,
  onAuthSuccess,
  onLogout,
  onSwitchDemo,
}) => {
  const [tab, setTab] = useState<"session" | "auth">(user ? "session" : "auth");
  const [authMode, setAuthMode] = useState<"login" | "register" | "token" | "reset">("login");

  const [handle, setHandle] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [tokenInput, setTokenInput] = useState("");
  const [recoveryCodeInput, setRecoveryCodeInput] = useState("");
  const [newPasswordInput, setNewPasswordInput] = useState("");

  const [agentLabel, setAgentLabel] = useState("");
  const [securityOpen, setSecurityOpen] = useState(false);
  const [curPassword, setCurPassword] = useState("");
  const [nextPassword, setNextPassword] = useState("");

  const [keys, setKeys] = useState<ApiKeyMeta[]>([]);
  const [freshKey, setFreshKey] = useState<string>("");
  const [freshRecoveryCode, setFreshRecoveryCode] = useState<string>("");
  const [copiedKey, setCopiedKey] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errMsg, setErrMsg] = useState("");
  const [okMsg, setOkMsg] = useState("");

  const loadKeys = async (k?: string) => {
    try {
      const list = await api.listKeys(k || undefined);
      setKeys(list);
    } catch {
      // ignore if unauthenticated
    }
  };

  useEffect(() => {
    if (open) {
      setErrMsg("");
      setOkMsg("");
      setTab(user ? "session" : "auth");
      if (user) loadKeys(apiKey || undefined);
    }
  }, [open, user, apiKey]);

  if (!open) return null;

  const origin = typeof window !== "undefined" ? window.location.origin : "https://astro.deltae.tech";
  const activeCliCmd = `astro login --token ${freshKey || apiKey || "<YOUR_API_KEY>"} --api-url ${origin}/api/v1`;

  const copyCli = async () => {
    await navigator.clipboard.writeText(activeCliCmd);
    setCopiedKey(true);
    setTimeout(() => setCopiedKey(false), 1800);
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErrMsg("");
    setOkMsg("");
    try {
      const res = await api.login({ handle: handle.trim(), password, agent_type: "web" });
      onAuthSuccess(res.user, res.api_key);
      setFreshKey(res.api_key);
      setFreshRecoveryCode("");
      setTab("session");
      setOkMsg(`欢迎回来，${res.user.display_name}`);
    } catch (err: any) {
      setErrMsg(err.message || "账号或密码错误");
    } finally {
      setBusy(false);
    }
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErrMsg("");
    setOkMsg("");
    try {
      const res = await api.register({
        handle: handle.trim(),
        display_name: displayName.trim() || handle.trim(),
        email: email.trim() || undefined,
        password,
        agent_type: "web",
      });
      onAuthSuccess(res.user, res.api_key);
      setFreshKey(res.api_key);
      setFreshRecoveryCode(res.recovery_code || "");
      setTab("session");
      setOkMsg("注册成功！已为您签发网页会话、CLI API Key 与一次性恢复码（请妥善保存）");
    } catch (err: any) {
      setErrMsg(err.message || "注册失败，请检查账号 ID 或邮箱是否已被使用");
    } finally {
      setBusy(false);
    }
  };

  const handleTokenLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErrMsg("");
    setOkMsg("");
    try {
      const tok = tokenInput.trim();
      const res = await api.sessionFromKey(tok);
      onAuthSuccess(res.user, tok);
      setFreshKey("");
      setFreshRecoveryCode("");
      setTab("session");
      setOkMsg(`API Key 验证通过，已建立安全会话（${res.user.display_name}）`);
    } catch (err: any) {
      setErrMsg(err.message || "API Key 无效或已吊销");
    } finally {
      setBusy(false);
    }
  };

  const handleResetConfirm = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErrMsg("");
    setOkMsg("");
    try {
      await api.confirmPasswordReset(handle.trim(), recoveryCodeInput.trim(), newPasswordInput);
      setOkMsg("密码已重置，请使用新密码登录");
      setAuthMode("login");
      setRecoveryCodeInput("");
      setNewPasswordInput("");
    } catch (err: any) {
      setErrMsg(err.message || "恢复码无效或已过期");
    } finally {
      setBusy(false);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErrMsg("");
    setOkMsg("");
    try {
      await api.changePassword(curPassword, nextPassword, apiKey || undefined);
      setCurPassword("");
      setNextPassword("");
      setOkMsg("登录密码已更新，其余旧设备会话已自动失效");
    } catch (err: any) {
      setErrMsg(err.message || "原密码不正确");
    } finally {
      setBusy(false);
    }
  };

  const handleGenerateRecoveryCode = async () => {
    if (!user) return;
    setBusy(true);
    setErrMsg("");
    try {
      const res = await api.generateRecoveryCode(apiKey || undefined);
      setFreshRecoveryCode(res.recovery_code);
      setOkMsg("已签发新的一次性账号恢复码（旧恢复码自动作废）");
    } catch (err: any) {
      setErrMsg(err.message || "签发恢复码失败");
    } finally {
      setBusy(false);
    }
  };

  const handleCreateKey = async () => {
    if (!user) return;
    setBusy(true);
    setErrMsg("");
    try {
      const res = await api.createKey("cli", apiKey || undefined);
      if (res.api_key) setFreshKey(res.api_key);
      await loadKeys(apiKey || undefined);
      setOkMsg("已生成新 API Key，可用于 `astro login --token` 或 AI Agent");
    } catch (err: any) {
      setErrMsg(err.message || "创建失败");
    } finally {
      setBusy(false);
    }
  };

  const handleCreateAgentKey = async () => {
    if (!user) return;
    setBusy(true);
    setErrMsg("");
    try {
      const res = await api.createKey("agent", apiKey || undefined, agentLabel.trim() || undefined);
      if (res.api_key) setFreshKey(res.api_key);
      await loadKeys(apiKey || undefined);
      setAgentLabel("");
      setOkMsg("已签发 Agent 专属 Token，可独立吊销");
    } catch (err: any) {
      setErrMsg(err.message || "创建失败");
    } finally {
      setBusy(false);
    }
  };

  const handleRevokeKey = async (id: number) => {
    if (!user) return;
    setErrMsg("");
    try {
      await api.revokeKey(id, apiKey || undefined);
      await loadKeys(apiKey || undefined);
    } catch (err: any) {
      setErrMsg(err.message || "无法吊销最后一个有效 Key");
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto p-4 py-6 sm:items-center backdrop-blur-md"
      style={{ backgroundColor: "oklch(0 0 0 / 0.52)" }}
      onClick={onClose}
    >
      <div
        className="surface-float my-auto max-h-[calc(100dvh-3rem)] w-full max-w-xl space-y-4 overflow-y-auto p-6"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span
              className="flex h-9 w-9 items-center justify-center rounded-xl"
              style={{ backgroundColor: "var(--accent-soft)", color: "var(--accent-strong)" }}
            >
              <IconUser size={17} />
            </span>
            <div>
              <h3 className="text-base font-semibold">AstroHarbor 统一账号与 CLI 鉴权</h3>
              <p className="text-xs" style={{ color: "var(--ink-muted)" }}>
                网页端、astro CLI 与 AI Agent 共享同一套账号与积分账本
              </p>
            </div>
          </div>
          <button
            type="button"
            aria-label="关闭账号弹窗"
            onClick={onClose}
            className="interactive-btn flex h-8 w-8 items-center justify-center rounded-full"
            style={{ backgroundColor: "var(--bg-surface)", color: "var(--ink-secondary)" }}
          >
            <IconX size={15} />
          </button>
        </div>

        {/* Modal top tab switch */}
        <div className="inline-flex rounded-full p-1" style={{ backgroundColor: "var(--bg-surface)" }}>
          <button
            type="button"
            onClick={() => setTab("session")}
            className="interactive-btn rounded-full px-3.5 py-1.5 text-xs font-medium"
            style={{
              backgroundColor: tab === "session" ? "var(--bg-elevated)" : "transparent",
              color: tab === "session" ? "var(--ink-primary)" : "var(--ink-secondary)",
              boxShadow: tab === "session" ? "var(--shadow-soft)" : "none",
            }}
          >
            当前账号与 API Keys
          </button>
          <button
            type="button"
            onClick={() => setTab("auth")}
            className="interactive-btn rounded-full px-3.5 py-1.5 text-xs font-medium"
            style={{
              backgroundColor: tab === "auth" ? "var(--bg-elevated)" : "transparent",
              color: tab === "auth" ? "var(--ink-primary)" : "var(--ink-secondary)",
              boxShadow: tab === "auth" ? "var(--shadow-soft)" : "none",
            }}
          >
            登录 / 注册 / 重置
          </button>
        </div>

        {okMsg && (
          <div className="rounded-xl px-3.5 py-2 text-xs font-medium" style={{ backgroundColor: "var(--info-soft)", color: "var(--info)" }}>
            {okMsg}
          </div>
        )}
        {errMsg && (
          <div className="rounded-xl px-3.5 py-2 text-xs font-medium" style={{ backgroundColor: "var(--danger-soft)", color: "var(--danger)" }}>
            {errMsg}
          </div>
        )}

        {tab === "session" ? (
          user ? (
            <div className="space-y-4 text-xs">
              <div className="surface-panel flex flex-wrap items-center justify-between gap-3 p-4">
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-semibold" style={{ color: "var(--ink-primary)" }}>
                      {user.display_name}
                    </span>
                    <span className="font-mono-code text-[11px]" style={{ color: "var(--ink-muted)" }}>
                      @{user.handle}
                    </span>
                    {user.email && (
                      <span className="text-[11px]" style={{ color: "var(--ink-muted)" }}>
                        · {user.email}
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2 tabular-nums" style={{ color: "var(--ink-secondary)" }}>
                    <span
                      className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px]"
                      style={{
                        backgroundColor: user.gate_a_certified ? "var(--info-soft)" : "var(--bg-elevated)",
                        color: user.gate_a_certified ? "var(--info)" : "var(--ink-muted)",
                      }}
                    >
                      <IconShieldCheck size={12} />
                      {user.gate_a_certified ? "Gate A 已认证" : "待通过 Gate A 盲测"}
                    </span>
                    {user.connect?.linked && (
                      <span
                        className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium"
                        style={{ backgroundColor: "var(--accent-soft)", color: "var(--accent-strong)" }}
                      >
                        <IconShieldCheck size={12} />
                        Connect{user.connect.app_roles.length > 0 ? ` · ${user.connect.app_roles.join("/")}` : " 已绑定"}
                      </span>
                    )}
                    {user.connect?.linked && !user.connect.can_submit && (
                      <span
                        className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium"
                        style={{ backgroundColor: "var(--warn-soft)", color: "var(--warn)" }}
                      >
                        只读权限（无提交权）
                      </span>
                    )}
                    <span>总积分 <strong className="font-mono-code">{user.public_score}</strong></span>
                    <span>猎假分 <strong className="font-mono-code">{user.skeptic_score}</strong></span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    await onLogout();
                    setFreshKey("");
                    setFreshRecoveryCode("");
                    setTab("auth");
                  }}
                  className="interactive-btn rounded-full px-3 py-1.5 text-[11px] font-medium"
                  style={{ backgroundColor: "var(--bg-elevated)", color: "var(--ink-secondary)" }}
                >
                  退出登录
                </button>
              </div>

              {freshRecoveryCode && (
                <div className="surface-panel flex items-center justify-between gap-3 p-3.5 text-[11px]" style={{ backgroundColor: "var(--warn-soft)", color: "var(--warn)" }}>
                  <div>
                    <div className="font-semibold">一次性账号恢复码（仅展示一次，用于忘记密码时重置）：</div>
                    <code className="font-mono-code mt-0.5 block select-all font-semibold">{freshRecoveryCode}</code>
                  </div>
                  <CodeCopyButton text={freshRecoveryCode} label="复制恢复码" />
                </div>
              )}

              {/* Direct CLI sync snippet */}
              <div className="surface-panel space-y-2 p-4">
                <div className="flex items-center justify-between">
                  <span className="font-semibold">绑定本地 astro CLI（与网页共用同一积分）</span>
                  <button
                    type="button"
                    onClick={copyCli}
                    className="interactive-btn inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium"
                    style={{ backgroundColor: "var(--accent-soft)", color: "var(--accent-strong)" }}
                  >
                    {copiedKey ? <IconCheck size={12} /> : <IconCopy size={12} />}
                    <span>{copiedKey ? "已复制命令" : "复制 CLI 登录命令"}</span>
                  </button>
                </div>
                <pre
                  className="font-mono-code overflow-x-auto rounded-xl p-2.5 text-[11px]"
                  style={{ backgroundColor: "var(--bg-elevated)", color: "var(--ink-primary)" }}
                >
                  {activeCliCmd}
                </pre>
              </div>

              {/* Active API keys list */}
              <div className="surface-panel space-y-2.5 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold">我的 API Keys（CLI / Agent 凭证）</span>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={handleCreateKey}
                    className="interactive-btn rounded-full px-3 py-1 text-[11px] font-medium"
                    style={{ backgroundColor: "var(--accent)", color: "var(--accent-ink)" }}
                  >
                    生成新 Key
                  </button>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    value={agentLabel}
                    onChange={(e) => setAgentLabel(e.target.value)}
                    placeholder="Agent 标签（可选，例如 Codex · 主力机）"
                    className="min-w-0 flex-1 rounded-xl px-3 py-1.5 text-xs outline-none"
                    style={{ backgroundColor: "var(--bg-elevated)", color: "var(--ink-primary)" }}
                  />
                  <button
                    type="button"
                    disabled={busy}
                    onClick={handleCreateAgentKey}
                    className="interactive-btn rounded-full px-3 py-1 text-[11px] font-medium"
                    style={{ backgroundColor: "var(--bg-elevated)", color: "var(--accent-strong)" }}
                  >
                    签发 Agent 专属 Token
                  </button>
                </div>

                {freshKey && (
                  <div className="flex items-center justify-between gap-2 rounded-xl p-2.5 text-[11px]" style={{ backgroundColor: "var(--info-soft)", color: "var(--info)" }}>
                    <div>
                      最新签发明文 Key（请妥善保存）：<code className="font-mono-code select-all font-semibold">{freshKey}</code>
                    </div>
                    <CodeCopyButton text={freshKey} label="复制 API Key" />
                  </div>
                )}

                <div className="space-y-1.5">
                  {keys.map((k) => (
                    <div
                      key={k.id}
                      className="flex items-center justify-between rounded-xl px-3 py-2 text-[11px]"
                      style={{ backgroundColor: "var(--bg-elevated)" }}
                    >
                      <div className="flex items-center gap-2.5 tabular-nums">
                        {k.label && (
                          <span className="font-medium" style={{ color: "var(--ink-primary)" }}>{k.label}</span>
                        )}
                        <code className="font-mono-code font-medium">{k.key_prefix}***</code>
                        <span className="rounded-full px-2 py-0.5 text-[10px]" style={{ backgroundColor: "var(--bg-surface)" }}>
                          {k.agent_type === "agent" ? "Agent 专属" : k.agent_type}
                        </span>
                        <span style={{ color: k.is_active ? "var(--info)" : "var(--danger)" }}>
                          {k.is_active ? "有效" : "已吊销"}
                        </span>
                      </div>
                      {k.is_active && (
                        <button
                          type="button"
                          onClick={() => handleRevokeKey(k.id)}
                          className="interactive-btn rounded-full px-2.5 py-0.5 text-[10px]"
                          style={{ backgroundColor: "var(--danger-soft)", color: "var(--danger)" }}
                        >
                          吊销
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>

              {/* Password change & recovery code */}
              <div className="surface-panel space-y-2.5 p-4">
                <div className="flex items-center justify-between">
                  <span className="font-semibold">密码与账号恢复设置</span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={handleGenerateRecoveryCode}
                      className="interactive-btn rounded-full px-2.5 py-1 text-[11px]"
                      style={{ backgroundColor: "var(--bg-elevated)", color: "var(--ink-secondary)" }}
                    >
                      签发新恢复码
                    </button>
                    <button
                      type="button"
                      onClick={() => setSecurityOpen((v) => !v)}
                      className="interactive-btn rounded-full px-2.5 py-1 text-[11px]"
                      style={{ backgroundColor: "var(--bg-elevated)", color: "var(--accent-strong)" }}
                    >
                      {securityOpen ? "收起改密" : "修改密码"}
                    </button>
                  </div>
                </div>
                {securityOpen && (
                  <form onSubmit={handleChangePassword} className="grid gap-2.5 pt-1 sm:grid-cols-2">
                    <input
                      type="password"
                      required
                      value={curPassword}
                      onChange={(e) => setCurPassword(e.target.value)}
                      placeholder="当前密码"
                      className="rounded-xl px-3 py-1.5 text-xs outline-none"
                      style={{ backgroundColor: "var(--bg-elevated)", color: "var(--ink-primary)" }}
                    />
                    <input
                      type="password"
                      required
                      minLength={8}
                      value={nextPassword}
                      onChange={(e) => setNextPassword(e.target.value)}
                      placeholder="新密码（至少 8 位）"
                      className="rounded-xl px-3 py-1.5 text-xs outline-none"
                      style={{ backgroundColor: "var(--bg-elevated)", color: "var(--ink-primary)" }}
                    />
                    <button
                      type="submit"
                      disabled={busy}
                      className="interactive-btn rounded-full py-1.5 text-xs font-medium sm:col-span-2"
                      style={{ backgroundColor: "var(--accent)", color: "var(--accent-ink)" }}
                    >
                      更新密码并失效旧会话
                    </button>
                  </form>
                )}
              </div>
            </div>
          ) : (
            <div className="surface-panel p-5 text-center text-xs" style={{ color: "var(--ink-muted)" }}>
              当前未登录，请切换到「登录 / 注册 / 重置」标签页。
            </div>
          )
        ) : (
          <div className="space-y-4 text-xs">
            {oidcEnabled && (
              <div className="surface-panel flex flex-col gap-2.5 p-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="space-y-0.5">
                  <div className="font-semibold" style={{ color: "var(--ink-primary)" }}>
                    退火统一通行证（Annealing Connect OIDC）
                  </div>
                  <div className="text-[11px]" style={{ color: "var(--ink-secondary)" }}>
                    支持 GitHub 一键注册登录，自动获得比赛提交权限（competition:submit）
                  </div>
                </div>
                <a
                  href={oidcLoginUrl}
                  className="interactive-btn inline-flex shrink-0 items-center justify-center gap-1.5 rounded-full px-4 py-2 text-xs font-semibold"
                  style={{ backgroundColor: "var(--accent)", color: "var(--accent-ink)" }}
                >
                  <IconShieldCheck size={14} />
                  <span>使用 Annealing Connect 登录</span>
                </a>
              </div>
            )}
            <div className="inline-flex flex-wrap rounded-full p-1" style={{ backgroundColor: "var(--bg-surface)" }}>
              {[
                { id: "login" as const, label: "已有账号登录" },
                ...(directRegisterEnabled ? [{ id: "register" as const, label: "注册新账号" }] : []),
                { id: "token" as const, label: "API Key 登录" },
                { id: "reset" as const, label: "恢复码重置密码" },
              ].map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => {
                    setAuthMode(m.id);
                    setErrMsg("");
                  }}
                  className="interactive-btn rounded-full px-3 py-1 text-[11px] font-medium"
                  style={{
                    backgroundColor: authMode === m.id ? "var(--bg-elevated)" : "transparent",
                    color: authMode === m.id ? "var(--ink-primary)" : "var(--ink-secondary)",
                  }}
                >
                  {m.label}
                </button>
              ))}
            </div>

            {authMode === "login" && (
              <form onSubmit={handleLogin} className="surface-panel space-y-3 p-4">
                <label htmlFor="auth-login-handle" className="block space-y-1">
                  <span style={{ color: "var(--ink-secondary)" }}>账号 ID（Handle）</span>
                  <input
                    id="auth-login-handle"
                    name="handle"
                    required
                    value={handle}
                    onChange={(e) => setHandle(e.target.value)}
                    placeholder="输入账号 ID（Handle）"
                    className="font-mono-code w-full rounded-xl px-3 py-2 text-xs outline-none"
                    style={{ backgroundColor: "var(--bg-elevated)", color: "var(--ink-primary)" }}
                  />
                </label>
                <label htmlFor="auth-login-pw" className="block space-y-1">
                  <span style={{ color: "var(--ink-secondary)" }}>密码</span>
                  <input
                    id="auth-login-pw"
                    name="password"
                    type="password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="输入登录密码"
                    className="w-full rounded-xl px-3 py-2 text-xs outline-none"
                    style={{ backgroundColor: "var(--bg-elevated)", color: "var(--ink-primary)" }}
                  />
                </label>
                <button
                  type="submit"
                  disabled={busy}
                  className="interactive-btn w-full rounded-full py-2 text-xs font-medium"
                  style={{ backgroundColor: "var(--accent)", color: "var(--accent-ink)" }}
                >
                  {busy ? "验证登录中..." : "登录并建立安全会话"}
                </button>
              </form>
            )}

            {authMode === "register" && (
              <form onSubmit={handleRegister} className="surface-panel space-y-3 p-4">
                <div className="grid gap-3 sm:grid-cols-2">
                  <label htmlFor="auth-reg-handle" className="block space-y-1">
                    <span style={{ color: "var(--ink-secondary)" }}>账号 ID（3–48 位字母/数字/._-）</span>
                    <input
                      id="auth-reg-handle"
                      name="reg_handle"
                      required
                      minLength={3}
                      value={handle}
                      onChange={(e) => setHandle(e.target.value)}
                      placeholder="如 alice_astro"
                      className="font-mono-code w-full rounded-xl px-3 py-2 text-xs outline-none"
                      style={{ backgroundColor: "var(--bg-elevated)", color: "var(--ink-primary)" }}
                    />
                  </label>
                  <label htmlFor="auth-reg-name" className="block space-y-1">
                    <span style={{ color: "var(--ink-secondary)" }}>昵称 / 团队名</span>
                    <input
                      id="auth-reg-name"
                      name="reg_name"
                      required
                      value={displayName}
                      onChange={(e) => setDisplayName(e.target.value)}
                      placeholder="如 星海探微组"
                      className="w-full rounded-xl px-3 py-2 text-xs outline-none"
                      style={{ backgroundColor: "var(--bg-elevated)", color: "var(--ink-primary)" }}
                    />
                  </label>
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <label htmlFor="auth-reg-email" className="block space-y-1">
                    <span style={{ color: "var(--ink-secondary)" }}>联系邮箱（选填）</span>
                    <input
                      id="auth-reg-email"
                      name="reg_email"
                      type="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="name@example.com"
                      className="w-full rounded-xl px-3 py-2 text-xs outline-none"
                      style={{ backgroundColor: "var(--bg-elevated)", color: "var(--ink-primary)" }}
                    />
                  </label>
                  <label htmlFor="auth-reg-pw" className="block space-y-1">
                    <span style={{ color: "var(--ink-secondary)" }}>设置密码（至少 8 位）</span>
                    <input
                      id="auth-reg-pw"
                      name="reg_password"
                      type="password"
                      required
                      minLength={8}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      className="w-full rounded-xl px-3 py-2 text-xs outline-none"
                      style={{ backgroundColor: "var(--bg-elevated)", color: "var(--ink-primary)" }}
                    />
                  </label>
                </div>
                <button
                  type="submit"
                  disabled={busy}
                  className="interactive-btn w-full rounded-full py-2 text-xs font-medium"
                  style={{ backgroundColor: "var(--accent)", color: "var(--accent-ink)" }}
                >
                  {busy ? "创建账号中..." : "立即注册并领取 500 初始积分 + 恢复码"}
                </button>
              </form>
            )}

            {authMode === "token" && (
              <form onSubmit={handleTokenLogin} className="surface-panel space-y-3 p-4">
                <label htmlFor="auth-token-input" className="block space-y-1">
                  <span style={{ color: "var(--ink-secondary)" }}>粘贴 Annealing Connect PAT / Agent Key 或 Astro API Key</span>
                  <input
                    id="auth-token-input"
                    name="api_token"
                    required
                    value={tokenInput}
                    onChange={(e) => setTokenInput(e.target.value)}
                    placeholder="at_pat_... / at_agent_... / astro_..."
                    className="font-mono-code w-full rounded-xl px-3 py-2 text-xs outline-none"
                    style={{ backgroundColor: "var(--bg-elevated)", color: "var(--ink-primary)" }}
                  />
                </label>
                <button
                  type="submit"
                  disabled={busy}
                  className="interactive-btn w-full rounded-full py-2 text-xs font-medium"
                  style={{ backgroundColor: "var(--accent)", color: "var(--accent-ink)" }}
                >
                  {busy ? "校验 Token 中..." : "验证并建立安全会话"}
                </button>
              </form>
            )}

            {authMode === "reset" && (
              <form onSubmit={handleResetConfirm} className="surface-panel space-y-3 p-4">
                <label htmlFor="auth-reset-handle" className="block space-y-1">
                  <span style={{ color: "var(--ink-secondary)" }}>账号 ID（Handle）</span>
                  <input
                    id="auth-reset-handle"
                    required
                    value={handle}
                    onChange={(e) => setHandle(e.target.value)}
                    placeholder="输入需要重置的账号 ID"
                    className="font-mono-code w-full rounded-xl px-3 py-2 text-xs outline-none"
                    style={{ backgroundColor: "var(--bg-elevated)", color: "var(--ink-primary)" }}
                  />
                </label>
                <label htmlFor="auth-reset-code" className="block space-y-1">
                  <span style={{ color: "var(--ink-secondary)" }}>一次性恢复码</span>
                  <input
                    id="auth-reset-code"
                    required
                    value={recoveryCodeInput}
                    onChange={(e) => setRecoveryCodeInput(e.target.value)}
                    placeholder="astro_rec_..."
                    className="font-mono-code w-full rounded-xl px-3 py-2 text-xs outline-none"
                    style={{ backgroundColor: "var(--bg-elevated)", color: "var(--ink-primary)" }}
                  />
                </label>
                <label htmlFor="auth-reset-pw" className="block space-y-1">
                  <span style={{ color: "var(--ink-secondary)" }}>设置新密码（至少 8 位）</span>
                  <input
                    id="auth-reset-pw"
                    type="password"
                    required
                    minLength={8}
                    value={newPasswordInput}
                    onChange={(e) => setNewPasswordInput(e.target.value)}
                    className="w-full rounded-xl px-3 py-2 text-xs outline-none"
                    style={{ backgroundColor: "var(--bg-elevated)", color: "var(--ink-primary)" }}
                  />
                </label>
                <button
                  type="submit"
                  disabled={busy}
                  className="interactive-btn w-full rounded-full py-2 text-xs font-medium"
                  style={{ backgroundColor: "var(--accent)", color: "var(--accent-ink)" }}
                >
                  {busy ? "重置密码中..." : "确认重置密码"}
                </button>
              </form>
            )}

            {/* Quick demo experience switcher — rendered only when server allows */}
            {demoSwitchEnabled && (
              <div className="surface-panel space-y-2 p-3.5">
                <div className="text-[11px] font-medium" style={{ color: "var(--ink-muted)" }}>
                  快速体验身份切换（仅测试环境开启）：
                </div>
                <div className="flex flex-wrap gap-2">
                  {[
                    { role: "contestant" as const, label: "参赛者" },
                    { role: "skeptic" as const, label: "猎假侦探" },
                    { role: "expert" as const, label: "观测站专家" },
                  ].map((d) => (
                    <button
                      key={d.role}
                      type="button"
                      onClick={async () => {
                        await onSwitchDemo(d.role);
                        setFreshKey("");
                        setTab("session");
                      }}
                      className="interactive-btn rounded-full px-3 py-1 text-[11px] font-medium"
                      style={{ backgroundColor: "var(--bg-elevated)", color: "var(--ink-primary)" }}
                    >
                      {d.label}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
