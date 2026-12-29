import React, { useEffect, useState } from "react";
import { api, ApiKeyMeta, PublicUser } from "../../api/client";
import { IconCheck, IconCopy, IconShieldCheck, IconUser, IconX } from "../icons/Icons";
import { IconAnnealingLogo, IconGitHubLogo, IconTashanLogo } from "../icons/BrandIcons";
import { CodeCopyButton } from "./CodeCopyButton";
import { AGREEMENT_VERSION, LegalConsentBox, PoweredByCorner } from "./LegalConsentBox";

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
  const [legalAgreed, setLegalAgreed] = useState(false);
  const [legalError, setLegalError] = useState(false);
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
            {oidcEnabled ? (
              <div className="surface-panel space-y-3 p-5">
                <div className="space-y-1">
                  <div className="text-sm font-semibold" style={{ color: "var(--ink-primary)" }}>
                    选择认证方式登录 / 注册
                  </div>
                </div>
                <div className="flex flex-col gap-2.5 pt-1 sm:flex-row">
                  <a
                    href={`${oidcLoginUrl}${oidcLoginUrl.includes("?") ? "&" : "?"}provider=tashan&agree_terms=1&major_outcome_opt_in=0&agreement_version=${AGREEMENT_VERSION}`}
                    onClick={(e) => {
                      if (!legalAgreed) {
                        e.preventDefault();
                        setLegalError(true);
                      }
                    }}
                    className="interactive-btn inline-flex flex-1 items-center justify-center gap-1.5 rounded-full px-4 py-2.5 text-xs font-semibold"
                    style={{ backgroundColor: "var(--accent)", color: "var(--accent-ink)" }}
                  >
                    <IconTashanLogo size={15} />
                    <span>他山认证登录</span>
                  </a>
                  <a
                    href={`${oidcLoginUrl}${oidcLoginUrl.includes("?") ? "&" : "?"}provider=annealing&agree_terms=1&major_outcome_opt_in=0&agreement_version=${AGREEMENT_VERSION}`}
                    onClick={(e) => {
                      if (!legalAgreed) {
                        e.preventDefault();
                        setLegalError(true);
                      }
                    }}
                    className="interactive-btn inline-flex flex-1 items-center justify-center gap-1.5 rounded-full px-4 py-2.5 text-xs font-medium"
                    style={{
                      backgroundColor: "rgba(255, 255, 255, 0.04)",
                      color: "rgba(255, 255, 255, 0.56)",
                      border: "1px solid rgba(255, 255, 255, 0.08)",
                    }}
                  >
                    <IconAnnealingLogo size={15} />
                    <span>退火账号登录 / 注册</span>
                  </a>
                  <a
                    href={`${oidcLoginUrl}${oidcLoginUrl.includes("?") ? "&" : "?"}provider=github&agree_terms=1&major_outcome_opt_in=0&agreement_version=${AGREEMENT_VERSION}`}
                    onClick={(e) => {
                      if (!legalAgreed) {
                        e.preventDefault();
                        setLegalError(true);
                      }
                    }}
                    className="interactive-btn inline-flex flex-1 items-center justify-center gap-1.5 rounded-full px-4 py-2.5 text-xs font-medium"
                    style={{
                      backgroundColor: "rgba(255, 255, 255, 0.04)",
                      color: "rgba(255, 255, 255, 0.56)",
                      border: "1px solid rgba(255, 255, 255, 0.08)",
                    }}
                  >
                    <IconGitHubLogo size={14} />
                    <span>GitHub 认证登录</span>
                  </a>
                </div>
                <LegalConsentBox
                  agreed={legalAgreed}
                  onAgreedChange={(next) => {
                    setLegalAgreed(next);
                    if (next) setLegalError(false);
                  }}
                  showError={legalError}
                />
                <PoweredByCorner />
              </div>
            ) : (
              <div className="surface-panel p-5 text-center text-xs" style={{ color: "var(--ink-muted)" }}>
                认证服务暂未配置，请联系管理员。
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
